# Data Sources & Limitations Matrix

Verified on **2026-12-26 (UTC)**. **Policy:** Official FLOP endpoints only in default configuration.

| Data Source | Endpoint | Official Endorsement | Browser CORS | Retention / Freshness | Known Limitations |
| --- | --- | --- | --- | --- | --- |
| Official FLOP Testnet RPC | `https://testnet.flop.network/` (`wss://testnet.flop.network/`) | **YES** (`docs.flop.network/docs/official-links`) | No (`ACAO: None`) | Full archive tested (`#100000`–`#2013685`) | Browser needs local proxy or optional CF relay; raw SCALE bytes not decoded in-browser; RPC-reported finality only |
| FLOPScan Explorer API | `https://testnet.flopscan.io/api/...` | **YES** (`docs.flop.network/docs/official-links`) | No (`ACAO: None`) | Historical indexed channels, events, txs, blocks | Intermittent **HTTP 503** under load (observed 2026-12-26); mixed plain/comma-formatted integer strings; `observationHead` can be `best` (unfinalized); tx detail omits `observationHead` |
| Official Session Offer Mailbox | `https://mailbox.testnet.flop.network/api/session-offers` | **YES** (`docs.flop.network/docs/send-to-specific-miner`) | Yes (`ACAO: *`) | Live ephemeral active offers only | Expired/consumed offers vanish; cannot reconstruct historical race ordering |
| PublicNode Archive RPC | `https://flop-testnet-rpc.publicnode.com/` | **NO** (not listed on `official-links`) | Yes (`ACAO: *`) | Archive-capable (tested once) | **Excluded from default allowlist & CSP** to honor official-endpoints-only policy |
| Local Imported Logs / JSON | Browser `File` API | N/A (local) | Local (no network) | Session-only in memory | Untrusted input; sanitized & capped; off-chain logs cannot verify chain state |
| Offline Evidence Bundle | `.evidence-bundle.json` | N/A (local) | Local (no network) | Portable | SHA-256 checks byte consistency, not origin authenticity |

## Verified Runtime Spec Registry (Fingerprints ≠ Full SCALE Decode)
- `1014035` (`#100,000`): observed runtime version only
- `1014042` (`#456,258`): Metadata V14 SHA-256 `ad65bef0eccea8e848ef69ae5ab99700e13156788728cb4a2a784c9044294cd0`
- `1014047` (`#745,004`): Metadata V14 SHA-256 `a796db3dac165c1096650c2f8f50021196eb46260febe00596123f15dc05ba33`
- `1014049` (`#1,225,130`): Metadata V14 SHA-256 `b3cb09f811e244396085f184a266a31293b4d63c43d798ce5b90efe4b289b128`
- `1014057` (release notes): inference voucher tariff cap activation (`0.00000002 FLOP × verified G_n` + `10⁻¹⁸ FLOP/turn` on spot)
- `1014058` (`#2,013,216`–`#2,013,685`): Metadata V14 SHA-256 `55a6acd2ef7620dac32a8757fbf3184dc1cb5cb9ffffc4c3261171e3e54785cf`

## Testing & Live Verification Policy (v1.0.3)

- **Offline unit suite (`npm test`):** `55` deterministic Vitest tests across 5 files (`protocol-accounting`, `diagnostics-replay`, `remediation-regressions`, `v102-remediation`, `v103-accounting`) with zero network calls.
- **E2E suite (`npm run test:e2e`):** `2` Playwright tests (desktop `1440px` and iPhone `390px`) verifying all 7 synthetic views, overflow/error checks, and offline replay with networking disabled (`context.setOffline(true)`).
- **Live read-only suite (`npm run test:live`):** `4` bounded checks invoking the real `runLiveInvestigation` adapter against official endpoints (`testnet.flop.network` and `testnet.flopscan.io`) — verifying anchor/runtime history, `block:extrinsicIndex` lookup, missing-channel handling, and live settled-channel investigation with `open_tx_sla` duration extraction (`sla.maxDuration`), voucher preservation, and offline bundle replay. Transient upstream failures (e.g., HTTP 503) or missing SLA fields trigger explicit `ctx.skip()` rather than synthetic fallbacks.
- **Known FLOPScan field gaps:** `openChannelWithProfiledOffer` exposes `params[0].sla.maxDuration` (verified live on sampled channels), but `last_attested_at` is not exposed by FLOPScan and not yet SCALE-decoded from storage. Campaign voucher eligibility cannot be proven from channel opening timestamp alone (`timestamp_only_unverified`).
