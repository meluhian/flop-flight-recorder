import {
  APP_VERSION,
  BUNDLE_SCHEMA_VERSION,
  DIAGNOSTIC_ENGINE_VERSION,
} from '../protocol/constants.ts';
import {
  computeFinancialLedger,
  serializeLedger,
  type FinancialLedger,
  type SerializableFinancialLedger,
} from '../accounting/ledger.ts';
import { runDiagnosticEngine } from '../diagnostics/engine.ts';
import type { DiagnosticReport } from '../diagnostics/types.ts';
import { normalizeInvestigation } from '../evidence/normalizer.ts';
import { assertJsonWithinLimits, sanitizeJsonValue } from '../evidence/sanitizer.ts';
import type { NormalizedInvestigation, RedactionEntry } from '../evidence/types.ts';

export interface EvidenceBundlePayload {
  schemaVersion: string;
  applicationVersion: string;
  diagnosticEngineVersion: string;
  exportedAtIso: string;
  networkIdentity: {
    networkId: string;
    chainName: string;
    expectedGenesisHash: string;
    observedGenesisHash: string | null;
    genesisMatches: boolean | null;
  };
  finalizedAnchor: NormalizedInvestigation['anchor'];
  runtimeRefs: NormalizedInvestigation['runtimeRefs'];
  sanitizedObservations: NormalizedInvestigation['rawObservations'];
  normalizedEvidence: NormalizedInvestigation['evidence'];
  evidenceIds: string[];
  channel: NormalizedInvestigation['channel'];
  targetTxHash: string | null;
  lookup: NormalizedInvestigation['lookup'];
  conflicts: NormalizedInvestigation['conflicts'];
  missingData: NormalizedInvestigation['missingData'];
  redactionManifest: RedactionEntry[];
  duplicateCount: number;
  outOfOrderDetected: boolean;
  flags: NormalizedInvestigation['flags'];
  isSynthetic: boolean;
  syntheticScenarioId?: string;
  syntheticLabel?: string;
  title: string;
  investigationId: string;
  /** Exported snapshot for readability — ALWAYS recomputed on replay, never blindly trusted. */
  diagnostics: DiagnosticReport;
  financialReconciliation: SerializableFinancialLedger;
}

export interface EvidenceBundle {
  bundle: EvidenceBundlePayload;
  integrity: {
    algorithm: 'SHA-256';
    canonicalization: 'recursive-sorted-keys-v1';
    sha256: string;
    note: string;
  };
}

/**
 * Recursively sorts object keys for deterministic canonical JSON serialization.
 * Preserves array ordering and serializes BigInt as decimal string.
 */
export function canonicalJsonStringify(value: unknown): string {
  function normalize(v: unknown): unknown {
    if (typeof v === 'bigint') return v.toString();
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(normalize);
    const out: Record<string, unknown> = {};
    const keys = Object.keys(v as Record<string, unknown>).sort();
    for (const k of keys) {
      const val = (v as Record<string, unknown>)[k];
      if (val !== undefined) {
        out[k] = normalize(val);
      }
    }
    return out;
  }
  return JSON.stringify(normalize(value));
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function createEvidenceBundle(
  investigation: NormalizedInvestigation,
  ledger: FinancialLedger,
  diagnostics: DiagnosticReport,
  exportedAtIso = new Date().toISOString(),
): Promise<EvidenceBundle> {
  const normalized = normalizeInvestigation(investigation);
  const redactionMap = new Map<RedactionEntry['kind'], RedactionEntry>();
  for (const r of normalized.redactions) {
    redactionMap.set(r.kind, { ...r });
  }

  // Sanitize raw observations defensively before embedding
  const sanitizedObservations = normalized.rawObservations.map((obs) => ({
    ...obs,
    payload: sanitizeJsonValue(obs.payload, redactionMap) as Record<string, unknown>,
  }));

  const payload: EvidenceBundlePayload = {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    applicationVersion: APP_VERSION,
    diagnosticEngineVersion: DIAGNOSTIC_ENGINE_VERSION,
    exportedAtIso,
    networkIdentity: {
      networkId: normalized.anchor.networkId,
      chainName: normalized.anchor.chainName,
      expectedGenesisHash: normalized.anchor.expectedGenesisHash,
      observedGenesisHash: normalized.anchor.observedGenesisHash,
      genesisMatches: normalized.anchor.genesisMatches,
    },
    finalizedAnchor: normalized.anchor,
    runtimeRefs: normalized.runtimeRefs,
    sanitizedObservations,
    normalizedEvidence: normalized.evidence,
    evidenceIds: normalized.evidence.map((e) => e.id),
    channel: normalized.channel,
    targetTxHash: normalized.targetTxHash,
    lookup: normalized.lookup,
    conflicts: normalized.conflicts,
    missingData: normalized.missingData,
    redactionManifest: Array.from(redactionMap.values()),
    duplicateCount: normalized.duplicateCount,
    outOfOrderDetected: normalized.outOfOrderDetected,
    flags: normalized.flags,
    isSynthetic: normalized.isSynthetic,
    syntheticScenarioId: normalized.syntheticScenarioId,
    syntheticLabel: normalized.syntheticLabel,
    title: normalized.title,
    investigationId: normalized.id,
    diagnostics,
    financialReconciliation: serializeLedger(ledger),
  };

  const canonical = canonicalJsonStringify(payload);
  const sha256 = await sha256Hex(canonical);

  return {
    bundle: payload,
    integrity: {
      algorithm: 'SHA-256',
      canonicalization: 'recursive-sorted-keys-v1',
      sha256,
      note: 'SHA-256 checksum establishes byte-level consistency of the exported bundle, NOT cryptographic authenticity of its origin.',
    },
  };
}

export interface ReplayImportResult {
  ok: true;
  investigation: NormalizedInvestigation;
  ledger: FinancialLedger;
  diagnostics: DiagnosticReport;
  checksumVerified: boolean;
  expectedChecksum: string;
  computedChecksum: string;
  exportedEngineVersion: string;
  conclusionMismatch: boolean;
  warnings: string[];
}

export interface ReplayImportError {
  ok: false;
  error: string;
}

/**
 * Safely imports and replays a JSON evidence bundle entirely offline.
 * - Treats file as untrusted: enforces byte size, nesting depth, and record limits.
 * - Verifies SHA-256 integrity checksum and flags tampered bundles.
 * - ALWAYS recomputes financial reconciliation and diagnostic conclusions from evidence
 *   instead of blindly trusting previously exported findings.
 */
export async function importAndReplayBundle(
  rawJsonText: string,
): Promise<ReplayImportResult | ReplayImportError> {
  const limitCheck = assertJsonWithinLimits(rawJsonText);
  if (!limitCheck.ok) {
    return { ok: false, error: limitCheck.error };
  }

  const parsed = limitCheck.value as Partial<EvidenceBundle>;
  if (!parsed || typeof parsed !== 'object' || !parsed.bundle || !parsed.integrity) {
    return {
      ok: false,
      error: 'Not a valid FLOP Flight Recorder evidence bundle (missing bundle or integrity envelope).',
    };
  }

  const bundle = parsed.bundle;
  const integrity = parsed.integrity;
  if (
    typeof bundle.schemaVersion !== 'string' ||
    !Array.isArray(bundle.normalizedEvidence) ||
    !bundle.finalizedAnchor ||
    typeof integrity.sha256 !== 'string'
  ) {
    return {
      ok: false,
      error: 'Bundle is missing required schemaVersion, finalizedAnchor, normalizedEvidence, or sha256.',
    };
  }

  if (bundle.schemaVersion !== BUNDLE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported bundle schema version "${bundle.schemaVersion}" (expected "${BUNDLE_SCHEMA_VERSION}").`,
    };
  }

  const canonical = canonicalJsonStringify(bundle);
  const computedChecksum = await sha256Hex(canonical);
  const checksumVerified = computedChecksum.toLowerCase() === integrity.sha256.toLowerCase();

  const warnings: string[] = [];
  if (!checksumVerified) {
    warnings.push(
      `Integrity checksum mismatch! Expected ${integrity.sha256.slice(0, 12)}…, computed ${computedChecksum.slice(0, 12)}…. The bundle may have been altered.`,
    );
  }

  if (bundle.diagnosticEngineVersion !== DIAGNOSTIC_ENGINE_VERSION) {
    warnings.push(
      `Bundle was exported with engine v${bundle.diagnosticEngineVersion}; replaying with current engine v${DIAGNOSTIC_ENGINE_VERSION}.`,
    );
  }

  const redactionMap = new Map<RedactionEntry['kind'], RedactionEntry>();
  for (const r of Array.isArray(bundle.redactionManifest) ? bundle.redactionManifest : []) {
    if (r && typeof r.kind === 'string' && typeof r.count === 'number') {
      redactionMap.set(r.kind, { ...r });
    }
  }

  // Reconstruct normalized investigation from sanitized evidence only
  const reconstructed: NormalizedInvestigation = normalizeInvestigation({
    id: typeof bundle.investigationId === 'string' ? bundle.investigationId : 'replayed-bundle',
    isSynthetic: Boolean(bundle.isSynthetic),
    syntheticScenarioId: bundle.syntheticScenarioId,
    syntheticLabel: bundle.syntheticLabel,
    title: typeof bundle.title === 'string' ? bundle.title : 'Replayed Incident Bundle',
    anchor: {
      ...bundle.finalizedAnchor,
      finalityTrustModel: bundle.isSynthetic ? 'synthetic' : 'offline_bundle',
    },
    lookup: bundle.lookup ?? {
      outcome: 'found',
      queryDisplay: 'offline-bundle',
      checkedSources: ['offline_bundle'],
      message: 'Loaded from local evidence bundle.',
    },
    channel: bundle.channel ?? null,
    targetTxHash: bundle.targetTxHash ?? null,
    runtimeRefs: Array.isArray(bundle.runtimeRefs) ? bundle.runtimeRefs : [],
    rawObservations: Array.isArray(bundle.sanitizedObservations)
      ? bundle.sanitizedObservations.map((o) => ({
          ...o,
          payload: sanitizeJsonValue(o.payload, redactionMap) as Record<string, unknown>,
        }))
      : [],
    evidence: bundle.normalizedEvidence.map((ev) => ({
      ...ev,
      fields: (sanitizeJsonValue(ev.fields ?? {}, redactionMap) ?? {}) as Record<
        string,
        string | number | boolean | null
      >,
    })),
    conflicts: Array.isArray(bundle.conflicts) ? bundle.conflicts : [],
    missingData: Array.isArray(bundle.missingData) ? bundle.missingData : [],
    redactions: Array.from(redactionMap.values()),
    duplicateCount: typeof bundle.duplicateCount === 'number' ? bundle.duplicateCount : 0,
    outOfOrderDetected: Boolean(bundle.outOfOrderDetected),
    flags: (bundle.flags && typeof bundle.flags === 'object' ? bundle.flags : {}) as NormalizedInvestigation['flags'],
  });

  // ALWAYS recompute ledger and diagnostics from normalized evidence
  const recomputedLedger = computeFinancialLedger(reconstructed);
  const recomputedDiagnostics = runDiagnosticEngine(reconstructed, recomputedLedger);

  const exportedPrimary = bundle.diagnostics?.primaryFindingRuleId ?? null;
  const conclusionMismatch =
    exportedPrimary !== null && exportedPrimary !== recomputedDiagnostics.primaryFindingRuleId;
  if (conclusionMismatch) {
    warnings.push(
      `Exported primary finding (${exportedPrimary}) differs from recomputed finding (${recomputedDiagnostics.primaryFindingRuleId}). Showing recomputed result.`,
    );
  }

  return {
    ok: true,
    investigation: reconstructed,
    ledger: recomputedLedger,
    diagnostics: recomputedDiagnostics,
    checksumVerified,
    expectedChecksum: integrity.sha256,
    computedChecksum,
    exportedEngineVersion: bundle.diagnosticEngineVersion ?? 'unknown',
    conclusionMismatch,
    warnings,
  };
}
