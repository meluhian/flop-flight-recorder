import { ALLOWLISTED_ENDPOINTS, LIMITS } from '../protocol/constants.ts';
import { HEX32_REGEX } from '../protocol/identifiers.ts';

export interface FlopscanChannelResponse {
  channelId: string;
  agent?: string | null;
  miner?: string | null;
  escrow?: string | null;
  status?: string | null;
  paymentStatus?: string | null;
  evidenceStatus?: string | null;
  timeoutPath?: string | null;
  timeoutReason?: unknown;
  observationHead?: string | null;
  marketKind?: string | null;
  assuranceTier?: string | null;
  calibrationVersion?: number | null;
  capGflopsPerSec?: number | null;
  modelHash?: string | null;
  measuredRoot?: string | null;
  finalRoot?: string | null;
  verifierRef?: string | null;
  openedBlock?: number | null;
  statusBlockNumber?: number | null;
  challengeEnd?: number | null;
  openedAt?: number | null;
  updatedAt?: number | null;
  minerPaid?: string | null;
  burned?: string | null;
  refunded?: string | null;
  aggregateGn?: string | null;
  cooperative?: boolean | null;
  settlement?: {
    kind?: string;
    event?: string;
    blockNumber?: number;
    blockHash?: string;
    timestamp?: number;
    extrinsicHash?: string;
    extrinsicIndex?: number;
    eventIndex?: number;
    callSection?: string;
    callMethod?: string;
  } | null;
}

export interface FlopscanChannelEvent {
  event: string;
  blockNumber: number;
  blockHash: string;
  extrinsicIndex: number | null;
  eventIndex: number | null;
  extrinsicHash: string | null;
  signer: string | null;
  callSection: string | null;
  callMethod: string | null;
  data: Record<string, unknown> | null;
  timestamp: number | null;
  observationHead: string | null;
}

export interface FlopscanTransactionResponse {
  hash: string;
  blockHash: string;
  blockNumber: number;
  method: string;
  section: string;
  sender: string | null;
  params: unknown;
  success: boolean;
  timestamp: number | null;
  events: Array<{
    id?: string;
    section: string;
    method: string;
    data: Record<string, unknown> | null;
  }>;
}

export interface FlopscanBlockResponse {
  hash: string;
  number: number;
  timestamp: number | null;
  isSynced?: boolean;
  extrinsics?: Array<Record<string, unknown>>;
  transactions?: Array<Record<string, unknown>>;
}

export type IndexerResult<T> =
  | { ok: true; data: T; sourceUrl: string }
  | { ok: false; kind: 'not_found' | 'rate_limited_or_503' | 'cors_or_unavailable' | 'invalid'; message: string };

const cache = new Map<string, { value: unknown; expiresAt: number }>();

async function safeGetJson<T>(
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IndexerResult<T>> {
  // Strictly allowlisted relative proxy paths only (zero arbitrary URLs)
  if (!path.startsWith('/api/flopscan/')) {
    return { ok: false, kind: 'invalid', message: 'Blocked non-allowlisted indexer path.' };
  }

  const cached = cache.get(path);
  if (cached && cached.expiresAt > Date.now()) {
    return {
      ok: true,
      data: cached.value as T,
      sourceUrl: `${ALLOWLISTED_ENDPOINTS.flopscanOrigin}${path.replace('/api/flopscan', '/api')}`,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.indexerTimeoutMs);
  try {
    const res = await fetchImpl(path, {
      method: 'GET',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (res.status === 404) {
      return { ok: false, kind: 'not_found', message: 'No matching indexed record found.' };
    }
    if (res.status === 429 || res.status === 503 || res.status === 502 || res.status === 504) {
      return {
        ok: false,
        kind: 'rate_limited_or_503',
        message: `FLOPScan indexer temporarily unavailable (HTTP ${res.status}). Retry shortly or replay offline bundle.`,
      };
    }
    if (!res.ok) {
      return { ok: false, kind: 'cors_or_unavailable', message: `Unexpected HTTP ${res.status} from FLOPScan proxy.` };
    }

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      return {
        ok: false,
        kind: 'cors_or_unavailable',
        message:
          'FLOPScan proxy not active on this host (pure static hosting cannot bypass upstream ACAO: None). Run locally with npm run dev/preview or import an offline evidence bundle.',
      };
    }

    const text = await res.text();
    if (text.length > LIMITS.maxResponseBytes) {
      return { ok: false, kind: 'invalid', message: 'FLOPScan response exceeded size limit.' };
    }

    const data = JSON.parse(text) as T;
    cache.set(path, { value: data, expiresAt: Date.now() + LIMITS.cacheTtlMs });
    return {
      ok: true,
      data,
      sourceUrl: `${ALLOWLISTED_ENDPOINTS.flopscanOrigin}${path.replace('/api/flopscan', '/api')}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return {
      ok: false,
      kind: 'cors_or_unavailable',
      message: `FLOPScan unavailable (${msg}). Official RPC lookups require the local proxy (npm run dev/preview); offline bundle replay remains available.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchChannelById(channelId: string, fetchImpl?: typeof fetch) {
  if (!HEX32_REGEX.test(channelId)) {
    return { ok: false as const, kind: 'invalid' as const, message: 'Invalid 32-byte channel ID.' };
  }
  return safeGetJson<FlopscanChannelResponse>(`/api/flopscan/compute-channels/${channelId.toLowerCase()}`, fetchImpl);
}

export async function fetchChannelEvents(channelId: string, limit = 50, fetchImpl?: typeof fetch) {
  if (!HEX32_REGEX.test(channelId)) {
    return { ok: false as const, kind: 'invalid' as const, message: 'Invalid 32-byte channel ID.' };
  }
  const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
  return safeGetJson<{ data: FlopscanChannelEvent[]; pagination?: { total?: number; hasMore?: boolean } }>(
    `/api/flopscan/compute-channels/${channelId.toLowerCase()}/events?limit=${bounded}&offset=0`,
    fetchImpl,
  );
}

export async function fetchTransactionByHash(txHash: string, fetchImpl?: typeof fetch) {
  if (!HEX32_REGEX.test(txHash)) {
    return { ok: false as const, kind: 'invalid' as const, message: 'Invalid 32-byte transaction hash.' };
  }
  return safeGetJson<FlopscanTransactionResponse>(`/api/flopscan/transactions/${txHash.toLowerCase()}`, fetchImpl);
}

export async function fetchBlockByNumber(blockNumber: number, fetchImpl?: typeof fetch) {
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
    return { ok: false as const, kind: 'invalid' as const, message: 'Invalid block number.' };
  }
  return safeGetJson<FlopscanBlockResponse>(`/api/flopscan/blocks/${blockNumber}`, fetchImpl);
}

export async function fetchRecentChannels(status: 'settled' | 'timedout' | 'open', limit = 3, fetchImpl?: typeof fetch) {
  const bounded = Math.max(1, Math.min(10, Math.floor(limit)));
  return safeGetJson<{ data: FlopscanChannelResponse[] }>(
    `/api/flopscan/compute-channels?status=${status}&limit=${bounded}&offset=0`,
    fetchImpl,
  );
}
