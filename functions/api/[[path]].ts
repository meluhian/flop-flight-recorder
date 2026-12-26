/**
 * OPTIONAL read-only Cloudflare Pages Function relay.
 * NOT deployed unless explicitly approved by the user after verifying free-tier limits.
 *
 * Security invariants:
 * - Strict allowlist of official FLOP Testnet endpoints ONLY (no arbitrary URL proxy).
 * - GET only for FLOPScan routes; POST only for allowlisted read-only RPC methods.
 * - No cookie, auth, or credential forwarding.
 * - Bounded timeouts (10s) and response size cap (2 MB).
 * - Conservative Cache-Control headers.
 */

const FLOPSCAN_ORIGIN = 'https://testnet.flopscan.io';
const OFFICIAL_RPC = 'https://testnet.flop.network/';
const MAX_BYTES = 2 * 1024 * 1024;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const ALLOWED_RPC = new Set([
  'system_chain',
  'system_name',
  'system_version',
  'system_properties',
  'system_health',
  'chain_getBlockHash',
  'chain_getFinalizedHead',
  'chain_getHeader',
  'chain_getBlock',
  'state_getRuntimeVersion',
  'state_getMetadata',
]);

interface EnvContext {
  request: Request;
  params: { path?: string[] };
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function onRequest(context: EnvContext): Promise<Response> {
  const { request, params } = context;
  const parts = params.path ?? [];
  const head = parts[0];

  // Route 1: /api/rpc-official (POST JSON-RPC allowlist)
  if (head === 'rpc-official' && parts.length === 1) {
    if (request.method !== 'POST') return jsonError(405, 'Method not allowed');
    let body: { method?: unknown; params?: unknown; id?: unknown };
    try {
      const text = await request.text();
      if (text.length > 16_384) return jsonError(413, 'Request body too large');
      body = JSON.parse(text) as { method?: unknown; params?: unknown; id?: unknown };
    } catch {
      return jsonError(400, 'Invalid JSON body');
    }
    if (typeof body.method !== 'string' || !ALLOWED_RPC.has(body.method)) {
      return jsonError(403, 'RPC method not allowlisted');
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const up = await fetch(OFFICIAL_RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: body.method, params: Array.isArray(body.params) ? body.params : [] }),
        signal: ctrl.signal,
        redirect: 'error',
      });
      const data = await up.text();
      if (data.length > MAX_BYTES) return jsonError(502, 'Upstream response exceeded limit');
      return new Response(data, {
        status: up.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': body.method === 'chain_getFinalizedHead' ? 'public, max-age=3' : 'public, max-age=30',
        },
      });
    } catch {
      return jsonError(502, 'Upstream RPC unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  // Route 2: /api/flopscan/* (strict GET route allowlist)
  if (head === 'flopscan') {
    if (request.method !== 'GET') return jsonError(405, 'Method not allowed');
    const url = new URL(request.url);
    let upstreamPath: string | null = null;

    if (parts[1] === 'compute-channels' && parts.length === 3 && HEX32.test(parts[2] ?? '')) {
      upstreamPath = `/api/compute-channels/${(parts[2] ?? '').toLowerCase()}`;
    } else if (
      parts[1] === 'compute-channels' &&
      parts.length === 4 &&
      HEX32.test(parts[2] ?? '') &&
      parts[3] === 'events'
    ) {
      const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get('limit') ?? '50', 10) || 50));
      upstreamPath = `/api/compute-channels/${(parts[2] ?? '').toLowerCase()}/events?limit=${limit}&offset=0`;
    } else if (parts[1] === 'transactions' && parts.length === 3 && HEX32.test(parts[2] ?? '')) {
      upstreamPath = `/api/transactions/${(parts[2] ?? '').toLowerCase()}`;
    } else if (parts[1] === 'blocks' && parts.length === 3 && /^\d{1,12}$/.test(parts[2] ?? '')) {
      upstreamPath = `/api/blocks/${parts[2]}`;
    }

    if (!upstreamPath) return jsonError(403, 'Route not allowlisted');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const up = await fetch(`${FLOPSCAN_ORIGIN}${upstreamPath}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: ctrl.signal,
        redirect: 'error',
      });
      const data = await up.text();
      if (data.length > MAX_BYTES) return jsonError(502, 'Upstream response exceeded limit');
      return new Response(data, {
        status: up.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=20',
        },
      });
    } catch {
      return jsonError(502, 'Upstream FLOPScan unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  return jsonError(404, 'Not found');
}
