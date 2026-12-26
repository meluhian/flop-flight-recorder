# FLOP Flight Recorder

> **Experimental community-built, read-only, offline-first FLOP Testnet inference session diagnostics.**  
> Reconstructs one compute-channel session at a time, evaluates deterministic versioned diagnostic rules, reconciles exact BigInt ledgers, and exports reproducible SHA-256 evidence bundles alongside sanitized Markdown incident reports.

[![Release: v1.0.3 (Experimental)](https://img.shields.io/badge/Release-v1.0.3--experimental-amber.svg)](https://github.com/meluhian/flop-flight-recorder/releases/tag/v1.0.3)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Independent Community Project Disclaimer:** FLOP Flight Recorder is an independent, experimental, community-built open-source tool. It is **not** affiliated with, endorsed by, sponsored by, or partnered with FLOP Labs. It performs strictly read-only analysis, connects no wallet, submits no transactions, and is not claimed to be production-ready.

![FLOP Flight Recorder desktop dashboard showing a synthetic cooperative settlement investigation](docs/screenshots/desktop-settled.png)
*Desktop dashboard rendering a 100% synthetic cooperative settlement scenario (`settled_normal`, runtime `1014058`). No real user addresses, private logs, or live incidents are displayed.*

---

## Overview & Engineering Purpose

FLOP Flight Recorder helps developers and operators investigate and reproduce **single inference session incidents** on FLOP Testnet without trusting guesswork, partial explorer summaries, or hand-edited logs.

Unlike [`meluhian/flop-monitor`](https://github.com/meluhian/flop-monitor) (which tracks multi-wallet balances, voucher rankings, and mempool state), Flight Recorder reconstructs causal timelines for an individual channel or extrinsic and keeps confirmed observations strictly separated from inferred calculations and hypotheses.

---

## Live Investigation Capabilities

Read-only lookups use **official FLOP endpoints only** (`testnet.flop.network` and `testnet.flopscan.io`) — never third-party RPC defaults, never full-chain scans, and never continuous background polling:

1. **Channel ID** (`0x` + 64 hex) via FLOPScan indexer relay + official RPC finalized anchor check
2. **Transaction / extrinsic hash** (`0x` + 64 hex) via FLOPScan indexer relay
3. **Block number + extrinsic index** (`2013231:176`) via official `testnet.flop.network` RPC relay
4. **Block hash + extrinsic index** (`0x…:176`) via official `testnet.flop.network` RPC relay
5. **Offline evidence bundle** (`.evidence-bundle.json`, drag-and-drop replay with zero network requests)

Failed live lookups return explicit outcome states (`invalid_identifier`, `unsupported_lookup`, `rpc_unavailable`, `no_match_in_range`, `historical_unavailable`, `confirmed_absence_at_block`) and **never** silently substitute synthetic demo data.

> **Privacy note:** Live lookups send queried channel IDs, hashes, or block numbers to official public RPC/indexer providers, which can observe those lookup identifiers. Imported logs and offline replays remain strictly in browser memory with zero outbound requests.

---

## Diagnostic Engine (`src/diagnostics/engine.ts`, v1.3.0)

- Pure TypeScript, zero LLM/AI API required.
- Evaluates **7 independent classification axes**:
  - *Channel Lifecycle*
  - *Inference Execution Outcome*
  - *Evidence Publication State*
  - *Settlement State*
  - *Escrow State*
  - *Voucher Issuance State*
  - *Root-Cause Assessment*
- Uses discrete evidence-backed confidence labels (`CONFIRMED`, `SUPPORTED`, `INCONCLUSIVE`, `CONFLICTING`, `UNKNOWN`) — never invented percentages.
- Every finding cites a stable `ruleId`, `ruleVersion`, supporting/contradictory evidence IDs, missing evidence, attribution, and a recommended read-only verification check.
- **Finalized anchor consistency (`DIAG-ANCHOR-001`):** Events or channel snapshots newer than `anchor.finalizedBlockNumber` (including `openedBlock` or `statusBlockNumber`), non-finalized `best`-head records, and conflicting block hashes are preserved for inspection (`BEYOND ANCHOR`) and excluded from definitive lifecycle, escrow, payment, refund, voucher, and compute conclusions. Channel-level finality is never inherited by individual unfinalized events.
- **Strict timeout & refund separation:** Bare `refundedRaw = "0"` never confirms a refund or zeroes remaining escrow (`DIAG-TIME-002`). Partial refunds emit `DIAG-TIME-003` (`TIMED_OUT_PARTIAL_REFUND` / `PARTIALLY_REFUNDED_REMAINDER_UNKNOWN`) and prevent `DIAG-TIME-001` from claiming full escrow return.

---

## Financial Reconciliation (`src/accounting/ledger.ts`)

Uses exact `BigInt` arithmetic internally and decimal strings in JSON exports (never floating-point, never forced to balance):

- Separates **initial escrow**, **remaining locked escrow**, **miner payment**, **validator fee accrued**, **audit fee earmarked**, **eligible settled spend**, **burned**, **confirmed refund**, **unreconciled difference**, **actual `TransactionFeePaid`** (paid from signer free balance, not escrow), **verified `G_n`**, and attributed **`ledger.Issued` vouchers**.
- Explicit `refundState` values: `confirmed_positive`, `confirmed_partial`, `confirmed_zero_event`, `pending`, `conflicting`, `unknown`, `not_applicable`.
- For **partial refunds**, `unreconciledDifferenceRaw` is shown explicitly while `remainingLockedEscrowRaw` remains `UNKNOWN` (`null`) — an unreconciled difference is never assumed to stay locked without authoritative evidence.
- Distinguishes **protocol rule** (D-0545 85/15 split; tariff cap `0.00000002 FLOP × verified G_n` + `10⁻¹⁸ FLOP/turn` on spot from runtime `1014057`), **observed transaction distribution** (85/14/1 in sampled runtime `1014058` tx), and **inferred calculations**.
- Channel opening timestamp alone never implies voucher campaign eligibility (`timestamp_only_unverified`), and missing spot turn counts label tariff calculations as `partial_lower_bound_missing_turns` rather than exact upper bounds.
- Missing or unfinalized snapshot values render as `UNKNOWN`, never `0`.

---

## Offline Evidence Replay & Privacy

- **Reproducible bundles (`src/replay/bundle.ts`):** Canonical recursive sorted-key JSON with a Web Crypto SHA-256 checksum. Re-importing recomputes `normalizeInvestigation → computeFinancialLedger → runDiagnosticEngine` and flags `conclusionMismatch` or tampered checksums instead of blindly trusting exported conclusions.
- **Sanitized local log import (`src/evidence/sanitizer.ts`):** Processes `.log`, `.txt`, and `.json` files entirely in browser memory with size, nesting-depth, record-count, and string-length limits. Redacts API keys, Bearer/Basic auth headers, passwords, SURI/seed/private-key hints, prompts/completions, emails, cookies, and URL tokens.
- **Incident report generator (`src/reports/markdown.ts`):** Exports engineer-friendly Markdown reports with an in-app preview modal, masked public addresses by default, `[BEYOND ANCHOR — excluded]` markers, and zero raw imported logs by default. Never files issues or posts externally.
- **Zero telemetry / zero-cost architecture:** No analytics, no external font CDNs (IBM Plex Sans/Mono bundled locally), no `localStorage`/`IndexedDB` persistence, no wallet signing, and no paid APIs or databases.

---

## Architecture Overview

```text
src/
  protocol/       Verified FLOP Testnet constants, runtime registry, identifier parser, BigInt utils
  adapters/       Allowlisted read-only RPC client, FLOPScan proxy client, lookup orchestrator
  evidence/       Canonical types, untrusted log/JSON sanitizer, semantic deduplicator, anchor checks
  accounting/     Exact BigInt ledger, strict refundState, historical voucher rules (no floats)
  diagnostics/    Standalone pure deterministic rule engine (v1.3.0) & 7 classification axes
  replay/         Canonical sorted-key JSON, SHA-256 integrity checks, offline recomputation
  reports/        Sanitized Markdown incident report generator
  fixtures/       100% synthetic demo & regression scenarios
  components/     Header, SearchBar, DiagnosticsPanel, Timeline, FinancialPanel, ReportModal
  styles/         Aerospace dark design tokens & responsive desktop/mobile CSS
functions/
  api/[[path]].ts Optional read-only Cloudflare Pages Function relay (strict allowlist)
```

Analysis modules (`protocol/`, `evidence/`, `accounting/`, `diagnostics/`, `replay/`, `reports/`) have zero React, DOM, or `fetch` dependencies and execute identically in Node (Vitest), browser, and offline replay.

Additional docs:
- [`docs/protocol-audit.md`](docs/protocol-audit.md) — Verified protocol audit, genesis hash, runtime metadata SHA-256 fingerprints, and event schemas
- [`docs/architecture.md`](docs/architecture.md) — Module boundaries and core design invariants
- [`docs/threat-model.md`](docs/threat-model.md) — Security invariants, untrusted-input defenses, and privacy guarantees
- [`docs/data-sources.md`](docs/data-sources.md) — Official endpoint/CORS/retention matrix and testing policy
- [`docs/deployment.md`](docs/deployment.md) — Static hosting and optional read-only relay reference

---

## Installation & Windows Launch

Requires **Node.js 22+**.

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`. Both `npm run dev` and `npm run preview` include local-only read-only proxies (`/api/flopscan` and `/api/rpc-official`) that strip cookies/auth headers and enforce strict allowlisting.

### Windows Launch Script

Inside `flop-flight-recorder\`, double-click or run from Command Prompt:

```cmd
scripts\launch-windows.cmd
```

This does not modify global system settings, `PATH`, wallets, or any other project.

---

## Testing Instructions

```sh
npm run typecheck   # Strict TypeScript check (tsc --noEmit)
npm run lint        # ESLint across src, tests, functions, configs
npm test            # Offline deterministic unit suite (55 tests across 5 files)
npm run build       # Typecheck + production bundle into dist/
npm run preview     # Serve dist/ with local read-only proxy on :4173
npm run test:e2e    # Playwright desktop (1440px) & mobile iPhone (390px) + offline replay (2 tests)
npm run test:live   # Bounded read-only live checks against official endpoints (4 tests)
```

### Verification Summary (v1.0.3)

| Suite | Result | Notes |
| --- | --- | --- |
| `npm run typecheck` | Pass | Zero errors |
| `npm run lint` | Pass | Zero errors |
| `npm test` | **55 / 55 passed** (5 files) | Deterministic, offline, zero network calls |
| `npm run build` | Pass | Clean Vite production build |
| `npm run test:e2e` | **2 / 2 passed** | Desktop Chrome (1440px) & mobile iPhone (390px), offline replay with networking disabled |
| `npm run test:live` | **3 passed, 1 failed** | `runLiveInvestigation` passed for `block:extrinsicIndex`, missing channel, and live settled channel with `open_tx_sla` + offline replay. Block `#456,258` returned `RPC error 4003: State already discarded` from `testnet.flop.network` (upstream pruning); `#745,004` (`1014047`) and `#1,225,130` (`1014049`) remained readable. |

---

## Synthetic Demonstration Scenarios

All built-in scenarios use 100% synthetic identifiers (`5Synth…001A` / `5Synth…002M`) and are permanently labeled `SYNTHETIC DEMO`:

| Scenario | ID | What It Demonstrates |
| --- | --- | --- |
| Settled Spot Channel | `settled_normal` | Cooperative settlement on runtime `1014058` with observed 85/14/1 split and tariff-capped vouchers |
| Failed Open (Fee Charged) | `failed_open_fee_charged` | `OfferNonceUsed` under elevated 182.4× fee multiplier; fee charged with no escrow locked |
| Stranded Open Channel | `stranded_expired_open` | Issue #3413 pattern: completed inference, DA 120s timeouts, WS drop, expired `Open` & locked escrow |
| Timeout & Refund | `timeout_refund_verified` | Verified terminal `TimedOutRefunded` returning 100% escrow with zero vouchers minted |
| Evidence / Settling | `evidence_no_settlement` | Evidence registered and `forceSettle` posted; escrow locked during challenge window |

### Additional Screenshots (Synthetic Demo Data)

| View | Screenshot |
| --- | --- |
| Homepage & Replay Dropzone | ![Homepage](docs/screenshots/desktop-home.png) |
| Failed Opening | ![Failed opening](docs/screenshots/desktop-failed-open.png) |
| Stranded Open Channel | ![Stranded open channel](docs/screenshots/desktop-unresolved.png) |
| Financial Reconciliation Ledger | ![Financial reconciliation](docs/screenshots/desktop-financial.png) |
| Sanitized Markdown Report Preview | ![Markdown report preview](docs/screenshots/desktop-report-preview.png) |
| Mobile Investigation View (390×844) | ![Mobile investigation view](docs/screenshots/mobile-investigation.png) |

---

## Known Limitations

- **Historical RPC state availability:** Public official `testnet.flop.network` nodes may prune older historical state. For example, on 2026-12-26 block `#456,258` returned `RPC error 4003: State already discarded` while `#745,004` (`1014047`) and `#1,225,130` (`1014049`) remained accessible.
- **Incomplete / partial refund evidence:** A bare `refundedRaw = "0"` snapshot never confirms a refund. Partial refunds report `confirmed_partial`, surface the unreconciled difference explicitly, and leave remaining locked escrow `UNKNOWN` until authoritative finalized events or storage reads explain the remainder.
- **FLOPScan availability & CORS:** Both `testnet.flopscan.io` and `testnet.flop.network` omit `Access-Control-Allow-Origin`, and FLOPScan exhibits intermittent HTTP 503 responses. Browser-only pure static deployments without a relay support offline replay, log import, and synthetic demos; live official lookups require the local dev/preview proxy or a separately configured read-only relay.
- **Channel liveness gaps:** `sla.maxDuration` is extracted from `openChannelWithProfiledOffer` tx params via FLOPScan when available, but `last_attested_at` is not exposed by FLOPScan or SCALE-decoded in-browser yet.
- **Finality trust model:** RPC-reported finality (`chain_getFinalizedHead`) is not independently verified with GRANDPA consensus proofs.
- **Metadata fingerprints ≠ full SCALE decoding:** Recorded Metadata V14 SHA-256 fingerprints do not implement full in-browser archive SCALE decoding; unknown dispatch errors remain `UNKNOWN` (`DIAG-ERR-001`), and parent-block runtime refs record `metadataRetrieved: false` and `historicalDecodeSucceeded: false`.
- **Bundle checksums:** SHA-256 detects corruption or tampering (consistency), not cryptographic origin authenticity.
- **Testnet volatility:** FLOP Testnet tokens carry no monetary value and the chain may reset.

---

## License

Licensed under the [MIT License](LICENSE).
