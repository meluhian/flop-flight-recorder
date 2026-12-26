import {
  ALLOWLISTED_ENDPOINTS,
  ALLOWLISTED_RPC_METHODS,
  FLOP_TESTNET,
  LIMITS,
} from '../protocol/constants.ts';

export type RpcEndpointKey = 'official_proxy' | 'official_direct';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export interface RpcHeader {
  number: string;
  parentHash: string;
  stateRoot: string;
  extrinsicsRoot: string;
}

export interface RpcRuntimeVersion {
  specName: string;
  implName: string;
  specVersion: number;
  transactionVersion: number;
}

export interface RpcBlockResponse {
  block: {
    header: RpcHeader;
    extrinsics: string[];
  };
}

export interface LiveAnchorInfo {
  chainName: string;
  genesisHash: string;
  genesisMatches: boolean;
  finalizedBlockNumber: number;
  finalizedBlockHash: string;
  runtimeVersion: RpcRuntimeVersion;
  systemVersion: string | null;
  endpointUsed: string;
  observedAtIso: string;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
let lastRequestAt = 0;

function resolveEndpointUrl(key: RpcEndpointKey): string {
  if (key === 'official_proxy') return ALLOWLISTED_ENDPOINTS.officialRpcProxyPath;
  if (key === 'official_direct') return ALLOWLISTED_ENDPOINTS.officialRpcDirect;
  throw new Error('RPC endpoint not in official allowlist.');
}

async function paceRequest(): Promise<void> {
  const now = Date.now();
  const wait = LIMITS.minRequestSpacingMs - (now - lastRequestAt);
  if (wait > 0) {
    await new Promise((r) => setTimeout(r, wait));
  }
  lastRequestAt = Date.now();
}

export function clearRpcCache(): void {
  cache.clear();
  inflight.clear();
}

/**
 * Issues a strictly allowlisted, read-only JSON-RPC call with:
 * - bounded timeout,
 * - response size limit,
 * - request deduplication,
 * - conservative TTL cache, and
 * - gentle request spacing.
 */
export async function callAllowlistedRpc<T = unknown>(
  method: string,
  params: unknown[] = [],
  endpoint: RpcEndpointKey = 'official_proxy',
  options: { skipCache?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<T> {
  if (!ALLOWLISTED_RPC_METHODS.has(method)) {
    throw new Error(`RPC method "${method}" is not allowlisted for read-only access.`);
  }

  const url = resolveEndpointUrl(endpoint);
  const cacheKey = `${endpoint}:${method}:${JSON.stringify(params)}`;

  if (!options.skipCache) {
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value as T;
    }
  }

  const existing = inflight.get(cacheKey);
  if (existing) {
    return existing as Promise<T>;
  }

  const task = (async (): Promise<T> => {
    await paceRequest();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LIMITS.rpcTimeoutMs);
    const fetcher = options.fetchImpl ?? fetch;

    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
        credentials: 'omit',
      });

      if (!response.ok) {
        throw new Error(`RPC HTTP ${response.status} from ${endpoint}`);
      }

      const ct = response.headers.get('content-type') ?? '';
      if (ct && !ct.includes('application/json')) {
        throw new Error(
          'Official RPC proxy unavailable on this host (pure static hosting cannot bypass upstream ACAO: None). Run locally with npm run dev/preview or replay offline.',
        );
      }

      const rawText = await response.text();
      if (rawText.length > LIMITS.maxResponseBytes) {
        throw new Error(`RPC response exceeded ${LIMITS.maxResponseBytes} byte limit.`);
      }

      const parsed = JSON.parse(rawText) as { result?: T; error?: { code?: number; message?: string } };
      if (parsed.error) {
        throw new Error(`RPC error ${parsed.error.code ?? ''}: ${parsed.error.message ?? 'unknown'}`);
      }
      if (!('result' in parsed)) {
        throw new Error('Malformed JSON-RPC response (missing result).');
      }

      cache.set(cacheKey, { value: parsed.result, expiresAt: Date.now() + LIMITS.cacheTtlMs });
      return parsed.result as T;
    } finally {
      clearTimeout(timer);
      inflight.delete(cacheKey);
    }
  })();

  inflight.set(cacheKey, task);
  return task;
}

/**
 * Fetches and verifies the live FLOP Testnet anchor (chain name, genesis hash,
 * finalized block header, and runtime version) strictly from the official RPC.
 */
export async function fetchVerifiedLiveAnchor(
  endpoint: RpcEndpointKey = 'official_proxy',
  fetchImpl?: typeof fetch,
): Promise<LiveAnchorInfo> {
  const [chainName, genesisHash, finalizedBlockHash, systemVersion] = await Promise.all([
    callAllowlistedRpc<string>('system_chain', [], endpoint, { fetchImpl }),
    callAllowlistedRpc<string>('chain_getBlockHash', [0], endpoint, { fetchImpl }),
    callAllowlistedRpc<string>('chain_getFinalizedHead', [], endpoint, { skipCache: true, fetchImpl }),
    callAllowlistedRpc<string>('system_version', [], endpoint, { fetchImpl }).catch(() => null),
  ]);

  const [header, runtimeVersion] = await Promise.all([
    callAllowlistedRpc<RpcHeader>('chain_getHeader', [finalizedBlockHash], endpoint, { fetchImpl }),
    callAllowlistedRpc<RpcRuntimeVersion>('state_getRuntimeVersion', [finalizedBlockHash], endpoint, {
      fetchImpl,
    }),
  ]);

  const finalizedBlockNumber = Number.parseInt(header.number, 16);
  return {
    chainName,
    genesisHash,
    genesisMatches: genesisHash.toLowerCase() === FLOP_TESTNET.genesisHash.toLowerCase(),
    finalizedBlockNumber,
    finalizedBlockHash,
    runtimeVersion,
    systemVersion,
    endpointUsed: ALLOWLISTED_ENDPOINTS.officialRpcDirect,
    observedAtIso: new Date().toISOString(),
  };
}
