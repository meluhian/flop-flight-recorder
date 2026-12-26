# Zero-Cost Deployment Instructions (Target: ₹0/month)

> **No cloud infrastructure has been provisioned or deployed.** Use these instructions only if you later approve hosting.

## Option 1 — Local Only (₹0, Recommended)
```sh
npm ci
npm run build
npm run preview
```
Or on Windows: `scripts\launch-windows.cmd`. Full live lookup (via local read-only proxy), offline replay, and report export work on `http://127.0.0.1:4173`.

## Option 2 — Static Hosting (GitHub Pages / Cloudflare Pages static)
Upload the built contents of `dist/` (includes locally bundled fonts, `_headers`, zero secrets).
- Works out of the box for: **synthetic demos**, **sanitized local log import**, **evidence bundle export & offline replay**, **Markdown reports**, and official CORS-enabled **mailbox** queries.
- Does **not** include the `/api/rpc-official` or `/api/flopscan` relays (so live RPC/FLOPScan lookups display `rpc_unavailable` / `unsupported_lookup` honestly rather than falling back to unendorsed third-party RPCs or synthetic data).

## Option 3 — Optional Cloudflare Pages Free Tier + Read-Only Relay
Only if you confirm your Cloudflare account is strictly on the **Free** plan (no paid Workers/R2/D1 enabled; verify current request quotas before deploying):
- Build static output: `npm run build` (`dist/`).
- Include `functions/api/[[path]].ts` (strictly allowlisted GET routes to `testnet.flopscan.io` and allowlisted read-only POST RPC methods to `testnet.flop.network`).
- Never bind R2 buckets, KV, D1, secrets, or paid add-ons.
- Remember: local counters do not enforce an absolute billing cap; rely on platform Free-plan limits and verify account plan before deploying.
