import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';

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
  'state_getStorageAt',
  'rpc_methods',
]);

function sendJson(res: ServerResponse, status: number, message: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ error: message }));
}

function enforceReadOnlyRelay(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const rawUrl = req.url ?? '';
  if (!rawUrl.startsWith('/api/')) {
    next();
    return;
  }

  // Strip inbound auth/cookie headers on every proxied route
  delete req.headers.cookie;
  delete req.headers.authorization;

  const url = new URL(rawUrl, 'http://127.0.0.1');
  const path = url.pathname;

  if (path.startsWith('/api/flopscan')) {
    if (req.method !== 'GET') {
      sendJson(res, 405, 'Only GET is permitted on /api/flopscan.');
      return;
    }
    const sub = path.slice('/api/flopscan'.length);
    const parts = sub.split('/').filter(Boolean);
    const okChannel = parts.length === 2 && parts[0] === 'compute-channels' && HEX32.test(parts[1] ?? '');
    const okChannelEvents =
      parts.length === 3 &&
      parts[0] === 'compute-channels' &&
      HEX32.test(parts[1] ?? '') &&
      parts[2] === 'events';
    const okTx = parts.length === 2 && parts[0] === 'transactions' && HEX32.test(parts[1] ?? '');
    const okBlock = parts.length === 2 && parts[0] === 'blocks' && /^\d{1,12}$/.test(parts[1] ?? '');

    if (!okChannel && !okChannelEvents && !okTx && !okBlock) {
      sendJson(res, 403, 'FLOPScan route not in read-only allowlist.');
      return;
    }
    next();
    return;
  }

  if (path === '/api/rpc-official' || path === '/api/rpc-official/') {
    if (req.method !== 'POST') {
      sendJson(res, 405, 'Only POST is permitted on /api/rpc-official.');
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total <= 16_384) chunks.push(chunk);
    });
    req.on('end', () => {
      if (total > 16_384) {
        sendJson(res, 413, 'RPC request payload too large.');
        return;
      }
      let parsed: { method?: unknown };
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as { method?: unknown };
      } catch {
        sendJson(res, 400, 'Invalid JSON-RPC request body.');
        return;
      }
      if (typeof parsed.method !== 'string' || !ALLOWED_RPC.has(parsed.method)) {
        sendJson(res, 403, 'RPC method not in read-only allowlist.');
        return;
      }
      // Forward validated body cleanly via direct official fetch (no raw req stream consumed issue)
      const bodyStr = Buffer.concat(chunks).toString('utf-8');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12_000);
      void fetch('https://testnet.flop.network/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        signal: ctrl.signal,
        redirect: 'error',
      })
        .then(async (up) => {
          const text = await up.text();
          if (text.length > 2 * 1024 * 1024) {
            sendJson(res, 502, 'Upstream RPC response exceeded 2 MB limit.');
            return;
          }
          res.statusCode = up.status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader(
            'Cache-Control',
            parsed.method === 'chain_getFinalizedHead' ? 'public, max-age=3' : 'public, max-age=30',
          );
          res.end(text);
        })
        .catch(() => {
          sendJson(res, 502, 'Official RPC temporarily unavailable.');
        })
        .finally(() => {
          clearTimeout(timer);
        });
    });
    return;
  }

  sendJson(res, 404, 'API route not found.');
}

function readOnlyRelayPlugin(): Plugin {
  return {
    name: 'flop-readonly-relay',
    configureServer(server) {
      server.middlewares.use(enforceReadOnlyRelay);
    },
    configurePreviewServer(server) {
      server.middlewares.use(enforceReadOnlyRelay);
    },
  };
}

const stripAuthHeaders: ProxyOptions['configure'] = (proxy) => {
  proxy.on('proxyReq', (proxyReq) => {
    proxyReq.removeHeader('cookie');
    proxyReq.removeHeader('authorization');
  });
};

const readOnlyProxy: Record<string, ProxyOptions> = {
  '/api/flopscan': {
    target: 'https://testnet.flopscan.io',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/flopscan/, '/api'),
    timeout: 12000,
    configure: stripAuthHeaders,
  },
};

export default defineConfig({
  plugins: [react(), readOnlyRelayPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    proxy: readOnlyProxy,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
    proxy: readOnlyProxy,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
  },
});
