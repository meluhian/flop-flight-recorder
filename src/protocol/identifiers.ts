import { FLOP_TESTNET } from './constants.ts';

export const HEX32_REGEX = /^0x[0-9a-fA-F]{64}$/;
export const SS58_REGEX = /^[1-9A-HJ-NP-Za-km-z]{45,50}$/;

export type ParsedLookup =
  | { kind: 'channel_id'; channelId: string; raw: string }
  | { kind: 'tx_hash'; txHash: string; raw: string }
  | { kind: 'hex32_ambiguous'; hex32: string; raw: string }
  | { kind: 'block_extrinsic'; blockNumber: number; extrinsicIndex: number; raw: string }
  | { kind: 'block_hash_extrinsic'; blockHash: string; extrinsicIndex: number; raw: string }
  | { kind: 'invalid'; reason: string; raw: string };

/**
 * Classifies a user investigation query strictly without guessing or performing
 * any chain-wide scan. Raw 32-byte hex values are tagged ambiguous unless the
 * user explicitly chooses Channel ID or Transaction Hash mode.
 */
export function parseLookupQuery(
  input: string,
  hint: 'auto' | 'channel_id' | 'tx_hash' = 'auto',
): ParsedLookup {
  const raw = input.trim();
  if (!raw) {
    return { kind: 'invalid', reason: 'Enter a channel ID, transaction hash, or block:extrinsic reference.', raw };
  }
  if (raw.length > 200) {
    return { kind: 'invalid', reason: 'Identifier exceeds maximum length (200 characters).', raw };
  }

  // Block hash + extrinsic index: 0x<64hex>:<idx> or 0x<64hex>/<idx>
  const bhMatch = /^(0x[0-9a-fA-F]{64})\s*[:/]\s*(\d{1,6})$/.exec(raw);
  if (bhMatch && bhMatch[1] && bhMatch[2]) {
    const idx = Number.parseInt(bhMatch[2], 10);
    if (!Number.isSafeInteger(idx) || idx < 0) {
      return { kind: 'invalid', reason: 'Extrinsic index must be a non-negative integer.', raw };
    }
    return { kind: 'block_hash_extrinsic', blockHash: bhMatch[1].toLowerCase(), extrinsicIndex: idx, raw };
  }

  // Block number + extrinsic index: 2013231:176 or #2013231/176 or 2,013,231:176
  const bnMatch = /^#?(\d[\d,]{0,12})\s*[:/]\s*(\d{1,6})$/.exec(raw);
  if (bnMatch && bnMatch[1] && bnMatch[2]) {
    const blockNumber = Number.parseInt(bnMatch[1].replaceAll(',', ''), 10);
    const extrinsicIndex = Number.parseInt(bnMatch[2], 10);
    if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
      return { kind: 'invalid', reason: 'Block number must be a valid non-negative integer.', raw };
    }
    if (!Number.isSafeInteger(extrinsicIndex) || extrinsicIndex < 0) {
      return { kind: 'invalid', reason: 'Extrinsic index must be a non-negative integer.', raw };
    }
    return { kind: 'block_extrinsic', blockNumber, extrinsicIndex, raw };
  }

  // 32-byte hex: channel ID or transaction hash
  if (HEX32_REGEX.test(raw)) {
    const normalized = raw.toLowerCase();
    if (hint === 'channel_id') {
      return { kind: 'channel_id', channelId: normalized, raw };
    }
    if (hint === 'tx_hash') {
      return { kind: 'tx_hash', txHash: normalized, raw };
    }
    return { kind: 'hex32_ambiguous', hex32: normalized, raw };
  }

  // Detect common malformed hex errors for helpful guidance
  if (raw.startsWith('0x')) {
    return {
      kind: 'invalid',
      reason: `Expected 32-byte hex (0x + 64 hex chars), got ${raw.length - 2} chars after 0x.`,
      raw,
    };
  }

  return {
    kind: 'invalid',
    reason:
      'Unrecognized identifier format. Use a 0x… (64 hex) channel ID or tx hash, or <block>:<extrinsicIndex>.',
    raw,
  };
}

/**
 * Parses an exact raw integer into BigInt, supporting both unformatted strings
 * (`"7148500000000000000"` from `/api/compute-channels`) and comma-formatted strings
 * (`"7,148,500,000,000,000,000"` from `/api/transactions/{hash}.events[].data`).
 * Returns null for invalid, negative (unless allowed), floating-point, or non-numeric inputs.
 */
export function parseRawBigInt(value: unknown, allowNegative = false): bigint | null {
  if (typeof value === 'bigint') {
    if (!allowNegative && value < 0n) return null;
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null;
    if (!allowNegative && value < 0) return null;
    return BigInt(value);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const plainPattern = allowNegative ? /^-?\d{1,78}$/ : /^\d{1,78}$/;
  const commaPattern = allowNegative ? /^-?\d{1,3}(?:,\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
  if (plainPattern.test(trimmed)) {
    return BigInt(trimmed);
  }
  if (commaPattern.test(trimmed)) {
    return BigInt(trimmed.replaceAll(',', ''));
  }
  return null;
}

/**
 * Formats an exact BigInt raw value (18 decimals) into human-readable FLOP display string
 * without losing precision in accounting. Truncates displayed fraction to `maxDecimals`
 * while preserving `<0.000001` for tiny positive balances.
 */
export function formatFlop(raw: bigint | null, maxDecimals = 6): string {
  if (raw === null) return 'UNKNOWN';
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const whole = abs / FLOP_TESTNET.rawUnitFactor;
  const fracFull = (abs % FLOP_TESTNET.rawUnitFactor)
    .toString()
    .padStart(FLOP_TESTNET.tokenDecimals, '0');
  const sliced = fracFull.slice(0, maxDecimals).replace(/0+$/, '');
  const prefix = negative ? '-' : '';
  if (abs > 0n && whole === 0n && !sliced) {
    return `${prefix}<0.${'0'.repeat(Math.max(0, maxDecimals - 1))}1`;
  }
  return `${prefix}${whole.toLocaleString('en-US')}${sliced ? `.${sliced}` : ''}`;
}

export function formatRawExact(raw: bigint | null): string {
  return raw === null ? 'UNKNOWN' : raw.toString();
}

export function formatGn(gn: bigint | null): string {
  return gn === null ? 'UNKNOWN' : `${gn.toLocaleString('en-US')} G_n`;
}

/** Masks an SS58 public address for shareable reports while retaining prefix/suffix. */
export function maskAddress(address: string | null | undefined): string {
  if (!address || typeof address !== 'string') return 'UNKNOWN';
  if (address.length < 12) return '****';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Shortens a 32-byte hex string for compact UI display. */
export function shortHex(hex: string | null | undefined, start = 10, end = 6): string {
  if (!hex || typeof hex !== 'string') return 'UNKNOWN';
  if (hex.length <= start + end + 2) return hex;
  return `${hex.slice(0, start)}…${hex.slice(-end)}`;
}

/** Builds an explorer link strictly for verified FLOPScan paths. */
export function flopscanLink(
  kind: 'channel' | 'tx' | 'block' | 'account',
  value: string | number,
): string | null {
  const base = 'https://testnet.flopscan.io';
  if (kind === 'block' && typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return `${base}/blocks/${value}`;
  }
  if (typeof value !== 'string') return null;
  if (kind === 'channel' && HEX32_REGEX.test(value)) return `${base}/channels/${value.toLowerCase()}`;
  if (kind === 'tx' && HEX32_REGEX.test(value)) return `${base}/transactions/${value.toLowerCase()}`;
  if (kind === 'account' && SS58_REGEX.test(value)) return `${base}/account/${value}`;
  return null;
}
