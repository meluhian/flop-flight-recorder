import { LIMITS } from '../protocol/constants.ts';
import type { EvidenceRecord, LifecycleStage, RedactionEntry } from './types.ts';

export interface SanitizeTextResult {
  sanitizedLines: string[];
  extractedEvidence: EvidenceRecord[];
  redactions: RedactionEntry[];
  truncated: boolean;
  detectedFlags: {
    daReconstructTimeouts: number;
    transportDisconnect: boolean;
    signerFenced: boolean;
    offerNonceUsed: boolean;
    offerExpired: boolean;
    runtimeIncompatible: boolean;
    sdkMaxSupportedSpec?: number;
    workerVersion?: string;
    cliVersion?: string;
    sdkVersion?: string;
    nextFeeMultiplier?: string;
    channelIds: string[];
    txHashes: string[];
  };
}

const SENSITIVE_KEY_REGEX =
  /^(api[-_]?key|authorization|auth|token|access[-_]?token|refresh[-_]?token|bearer|secret|password|passwd|private[-_]?key|seed|mnemonic|keystore|cookie|set-cookie|prompt|messages|completion|content|input|output|system_prompt|response_text|x-api-key)$/i;

const SECRET_PATTERNS: Array<{
  kind: RedactionEntry['kind'];
  regex: RegExp;
  replacement: string;
  note: string;
}> = [
  {
    kind: 'auth_header',
    regex: /\b(Authorization\s*:\s*)(?:Bearer|Basic|Token)\s+[^\s"',;]+/gi,
    replacement: '$1[REDACTED_AUTH_HEADER]',
    note: 'HTTP Authorization header value stripped.',
  },
  {
    kind: 'auth_header',
    regex: /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi,
    replacement: '$1[REDACTED_BEARER]',
    note: 'Bearer token stripped.',
  },
  {
    kind: 'api_key',
    regex: /\b(sk-[A-Za-z0-9_-]{12,}|pk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{20,})/g,
    replacement: '[REDACTED_API_KEY]',
    note: 'API key pattern stripped.',
  },
  {
    kind: 'password',
    regex: /\b((?:password|passwd|FLOP_KEY_PASSWORD|secret|api_key|apiKey|token)\s*[:=]\s*)["']?[^\s"',;}]+["']?/gi,
    replacement: '$1[REDACTED]',
    note: 'Credential assignment stripped.',
  },
  {
    kind: 'private_key_or_seed',
    regex: /\b((?:mnemonic|seed|seedPhrase|seed_phrase|privateKey|private_key|privkey|secretKey|secret_key|suri)\s*[:=]\s*)(?:"[^"]{8,}"|'[^']{8,}'|0x[0-9a-fA-F]{32,}|[^\n\r]{12,120})/gi,
    replacement: '$1[REDACTED_KEY_MATERIAL]',
    note: 'Private key, SURI, or seed material stripped.',
  },
  {
    kind: 'prompt_or_content',
    regex: /("(?:prompt|completion|messages|system_prompt|response_text|user_prompt)"\s*:\s*)(?:"(?:\\.|[^"\\])*"|\[[^\]]*\])/gi,
    replacement: '$1"[REDACTED_CONTENT]"',
    note: 'Prompt/completion text stripped.',
  },
  {
    kind: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
    note: 'Email address stripped.',
  },
  {
    kind: 'url_token',
    regex: /([?&](?:api_key|apikey|token|key|sig|signature|auth)=)[^&\s"'<>]+/gi,
    replacement: '$1[REDACTED]',
    note: 'URL query secret stripped.',
  },
  {
    kind: 'cookie',
    regex: /\b((?:Cookie|Set-Cookie)\s*:\s*)[^\r\n]+/gi,
    replacement: '$1[REDACTED_COOKIE]',
    note: 'HTTP cookie header stripped.',
  },
];

function recordRedaction(map: Map<RedactionEntry['kind'], RedactionEntry>, kind: RedactionEntry['kind'], count: number, note: string): void {
  if (count <= 0) return;
  const existing = map.get(kind);
  if (existing) {
    existing.count += count;
  } else {
    map.set(kind, { kind, count, note });
  }
}

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 9 || code === 10 || (code >= 32 && code !== 127)) {
      out += input[i];
    }
  }
  return out;
}

export function sanitizeString(
  input: string,
  redactionMap: Map<RedactionEntry['kind'], RedactionEntry>,
): string {
  // Strip control characters except tab/newline
  let value = stripControlChars(input);
  if (value.length > LIMITS.maxStringLength) {
    value = `${value.slice(0, LIMITS.maxStringLength)}…[truncated]`;
  }
  for (const rule of SECRET_PATTERNS) {
    const matches = value.match(rule.regex);
    if (matches && matches.length > 0) {
      recordRedaction(redactionMap, rule.kind, matches.length, rule.note);
      value = value.replace(rule.regex, rule.replacement);
    }
  }
  return value;
}

/**
 * Recursively sanitizes an untrusted JSON value while enforcing strict nesting depth,
 * record counts, and string length limits. Drops sensitive keys and never mutates input.
 */
export function sanitizeJsonValue(
  input: unknown,
  redactionMap: Map<RedactionEntry['kind'], RedactionEntry>,
  depth = 0,
): unknown {
  if (depth > LIMITS.maxImportDepth) {
    return '[DEPTH_LIMIT_EXCEEDED]';
  }
  if (input === null || typeof input === 'boolean') return input;
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  if (typeof input === 'bigint') {
    return input.toString();
  }
  if (typeof input === 'string') {
    return sanitizeString(input, redactionMap);
  }
  if (Array.isArray(input)) {
    const capped = input.slice(0, LIMITS.maxImportRecords);
    return capped.map((item) => sanitizeJsonValue(item, redactionMap, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(input as Record<string, unknown>).slice(0, LIMITS.maxImportRecords);
    for (const [key, val] of entries) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (SENSITIVE_KEY_REGEX.test(key)) {
        const lower = key.toLowerCase();
        const kind: RedactionEntry['kind'] =
          lower.includes('prompt') || lower.includes('message') || lower.includes('content') || lower.includes('completion')
            ? 'prompt_or_content'
            : lower.includes('key') || lower.includes('seed') || lower.includes('mnemonic')
              ? 'private_key_or_seed'
              : lower.includes('pass')
                ? 'password'
                : lower.includes('cookie')
                  ? 'cookie'
                  : 'auth_header';
        recordRedaction(redactionMap, kind, 1, `Sensitive JSON field "${key}" redacted.`);
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeJsonValue(val, redactionMap, depth + 1);
      }
    }
    return out;
  }
  return null;
}

/**
 * Checks depth of parsed JSON without executing anything.
 */
export function assertJsonWithinLimits(rawText: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const bytes = new TextEncoder().encode(rawText).byteLength;
  if (bytes > LIMITS.maxImportFileBytes) {
    return { ok: false, error: `File exceeds ${LIMITS.maxImportFileBytes.toLocaleString('en-US')} byte limit.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }
  let nodes = 0;
  function check(val: unknown, depth: number): boolean {
    if (depth > LIMITS.maxImportDepth) return false;
    nodes++;
    if (nodes > 20_000) return false;
    if (Array.isArray(val)) {
      if (val.length > LIMITS.maxImportRecords) return false;
      for (const item of val) {
        if (!check(item, depth + 1)) return false;
      }
    } else if (val && typeof val === 'object') {
      const vals = Object.values(val as Record<string, unknown>);
      if (vals.length > LIMITS.maxImportRecords) return false;
      for (const v of vals) {
        if (!check(v, depth + 1)) return false;
      }
    }
    return true;
  }
  if (!check(parsed, 0)) {
    return { ok: false, error: `JSON exceeds nesting depth (${LIMITS.maxImportDepth}) or record limits.` };
  }
  return { ok: true, value: parsed };
}

function classifyLogStage(line: string): LifecycleStage {
  const l = line.toLowerCase();
  if (l.includes('da.reconstruct') || l.includes('da.register') || l.includes('retirement.publish') || l.includes('sessionevidence')) {
    return 'evidence_registration';
  }
  if (l.includes('settlement_repair') || l.includes('attestation is stale') || l.includes('not settling')) {
    return 'repair_or_recovery';
  }
  if (l.includes('close.flush') || l.includes('close.seal') || l.includes('close.persist') || l.includes('close.transcript')) {
    return 'inference';
  }
  if (l.includes('runtime_incompatible') || l.includes('websocket is not connected') || l.includes('signer is fenced')) {
    return 'transport_or_runtime';
  }
  if (l.includes('offernonceused') || l.includes('offer expired') || l.includes('no matching signed offer')) {
    return 'offer';
  }
  if (l.includes('forcesettle') || l.includes('settle')) {
    return 'settlement_attempt';
  }
  if (l.includes('timeout')) {
    return 'timeout_refund';
  }
  if (l.includes('open')) {
    return 'open';
  }
  return 'transport_or_runtime';
}

/**
 * Parses and sanitizes plain-text CLI/SDK/miner diagnostic logs entirely in-memory.
 * Extracts only allowlisted structured signals; never executes or renders raw HTML.
 */
export function parseAndSanitizeDiagnosticLog(rawText: string, sourceName = 'local-log'): SanitizeTextResult {
  const redactionMap = new Map<RedactionEntry['kind'], RedactionEntry>();
  const rawLines = rawText.split(/\r?\n/);
  const truncated = rawLines.length > LIMITS.maxImportRecords;
  const boundedLines = rawLines.slice(0, LIMITS.maxImportRecords);

  const sanitizedLines: string[] = [];
  const extractedEvidence: EvidenceRecord[] = [];
  const channelIds = new Set<string>();
  const txHashes = new Set<string>();

  let daReconstructTimeouts = 0;
  let transportDisconnect = false;
  let signerFenced = false;
  let offerNonceUsed = false;
  let offerExpired = false;
  let runtimeIncompatible = false;
  let sdkMaxSupportedSpec: number | undefined;
  let workerVersion: string | undefined;
  let cliVersion: string | undefined;
  let sdkVersion: string | undefined;
  let nextFeeMultiplier: string | undefined;

  for (let i = 0; i < boundedLines.length; i++) {
    const rawLine = boundedLines[i] ?? '';
    if (!rawLine.trim()) continue;
    const clean = sanitizeString(rawLine.trim(), redactionMap);
    sanitizedLines.push(clean);

    // Extract ISO timestamp if present
    const tsMatch = /\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\b/.exec(clean);
    const tsMs = tsMatch && tsMatch[1] ? Date.parse(tsMatch[1]) : null;
    const validTs = tsMs !== null && Number.isFinite(tsMs) ? tsMs : null;

    // Extract version hints
    const wv = /worker\s+v?(\d+\.\d+\.\d+)/i.exec(clean);
    if (wv?.[1]) workerVersion = wv[1];
    const cv = /cli[@\s]+v?(\d+\.\d+\.\d+)/i.exec(clean);
    if (cv?.[1]) cliVersion = cv[1];
    const sv = /sdk[@\s]+v?(\d+\.\d+\.\d+)/i.exec(clean);
    if (sv?.[1]) sdkVersion = sv[1];

    // Detect failure patterns
    const lower = clean.toLowerCase();
    const isDaFail = lower.includes('da.reconstruct') && (lower.includes('fail') || lower.includes('timeout'));
    if (isDaFail) daReconstructTimeouts++;
    if (lower.includes('websocket is not connected') || lower.includes('econnreset') || lower.includes('etimedout')) {
      transportDisconnect = true;
    }
    if (lower.includes('signer is fenced')) {
      signerFenced = true;
    }
    if (lower.includes('offernonceused')) {
      offerNonceUsed = true;
    }
    if (lower.includes('offer expired')) {
      offerExpired = true;
    }
    if (lower.includes('runtime_incompatible') || lower.includes('unsupported runtime spec version')) {
      runtimeIncompatible = true;
      const specHint = /(?:max|up to|limit|range[^0-9]+)\s*(101\d{4})/i.exec(clean);
      if (specHint?.[1]) {
        sdkMaxSupportedSpec = Number.parseInt(specHint[1], 10);
      }
    }
    const feeMult = /NextFeeMultiplier[^\d]*(\d+(?:\.\d+)?)/i.exec(clean);
    if (feeMult?.[1]) {
      nextFeeMultiplier = feeMult[1];
    }

    // Collect hex32 identifiers (categorize loosely by nearby keyword)
    const hexes = clean.match(/\b0x[0-9a-fA-F]{64}\b/g) ?? [];
    for (const h of hexes) {
      const normalized = h.toLowerCase();
      if (lower.includes('channel')) {
        channelIds.add(normalized);
      } else if (lower.includes('tx') || lower.includes('extrinsic') || lower.includes('hash')) {
        txHashes.add(normalized);
      }
    }

    // Create structured evidence records for diagnostic-relevant lines only
    const interesting =
      isDaFail ||
      lower.includes('close.') ||
      lower.includes('retirement.') ||
      lower.includes('settlement_repair') ||
      lower.includes('runtime_incompatible') ||
      lower.includes('websocket is not connected') ||
      lower.includes('signer is fenced') ||
      lower.includes('offernonceused') ||
      lower.includes('attestation is stale') ||
      lower.includes('not settling') ||
      lower.includes('timeout') ||
      lower.includes('nextfeemultiplier');

    if (interesting && extractedEvidence.length < 100) {
      const elapsedMatch = /\b(\d+(?:\.\d+)?)\s*(?:ms)?$/.exec(clean);
      const isFailure =
        lower.includes('fail') ||
        lower.includes('error') ||
        lower.includes('timeout') ||
        lower.includes('not connected') ||
        lower.includes('fenced') ||
        lower.includes('incompatible') ||
        lower.includes('stale');

      extractedEvidence.push({
        id: `log-${String(extractedEvidence.length + 1).padStart(3, '0')}`,
        stage: classifyLogStage(clean),
        title: clean.slice(0, 88),
        summary: clean,
        provenance: 'imported_log',
        source: `Imported log (${sourceName}, line ${i + 1})`,
        blockNumber: null,
        blockHash: null,
        timestampMs: validTs,
        extrinsicIndex: null,
        eventIndex: null,
        extrinsicHash: null,
        runtimeSpecVersion: null,
        executionMetadataVerified: null,
        observationHead: 'local',
        section: null,
        method: null,
        eventName: null,
        success: isFailure ? false : lower.includes('completed') ? true : null,
        fields: {
          lineNumber: i + 1,
          elapsedMsHint: elapsedMatch?.[1] ?? null,
          sanitized: true,
        },
      });
    }
  }

  return {
    sanitizedLines,
    extractedEvidence,
    redactions: Array.from(redactionMap.values()),
    truncated,
    detectedFlags: {
      daReconstructTimeouts,
      transportDisconnect,
      signerFenced,
      offerNonceUsed,
      offerExpired,
      runtimeIncompatible,
      sdkMaxSupportedSpec,
      workerVersion,
      cliVersion,
      sdkVersion,
      nextFeeMultiplier,
      channelIds: Array.from(channelIds),
      txHashes: Array.from(txHashes),
    },
  };
}
