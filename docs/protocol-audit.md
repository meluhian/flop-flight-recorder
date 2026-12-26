# FLOP Protocol Feasibility & Capability Audit

**Audit Date:** 2026-12-26 (UTC)
**Target Network:** FLOP Testnet (`flop_testnet`)
**Verified Genesis Hash:** `0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800`
**Live Finalized Anchor Observed:** Block `#2,013,216` (`0x1fab6f862ea162161dfaae873215404d9c46cce0dd550923a4ba33f4a106e333`)
**Live Runtime Spec:** `flop-testnet` / `specVersion: 1014058` / `transactionVersion: 2` / `implName: flop-node` / `system_version: 1.1.0-8bdf0985a5a`
**Metadata V14 SHA-256 (spec 1014058):** `55a6acd2ef7620dac32a8757fbf3184dc1cb5cb9ffffc4c3261171e3e54785cf` (524,440 bytes)
**Note:** The live runtime is **`1014058`**. Earlier historical blocks run older runtimes (verified on archive RPC: `#100,000 → 1014035`, `#456,258 → 1014042`, `#500,000 → 1014042`, `#745,004 → 1014047`, `#1,000,000 → 1014047`, `#1,225,130 → 1014049`, `#1,900,000 → 1014058`).

---

## 1. Repository & Authoritative Source Reality

`flop-labs/network` (Apache-2.0) is **primarily a public issue, feedback, and release-notes repository** — it does **not** contain the Rust runtime implementation or full pallet source code.

Authoritative public sources verified on 2026-12-26:

| Source | URL | Role / Authority | Verification Status |
| --- | --- | --- | --- |
| FLOP Network Docs (Testnet) | https://docs.flop.network/networks/testnet | Network identity, genesis hash, bootnodes, chain spec SHA-256, Polkadot Vault verifier | VERIFIED |
| Official Links & Verification | https://docs.flop.network/docs/official-links | Canonical domains, RPCs, faucets, security contact | VERIFIED |
| Send to Specific Miner | https://docs.flop.network/docs/send-to-specific-miner | Offer mailbox API, D-0545 85/15 split, direct session model | VERIFIED |
| Testnet Vouchers | https://docs.flop.network/docs/testnet-vouchers | 90-day campaign (activated 2026-11-30), voucher instruments, tariff cap from runtime `1014057` | VERIFIED |
| FLOP Yellowpaper Repo | https://github.com/flop-labs/yellowpaper | Normative economic/protocol spec and `params/flop-protocol-params.yaml` (`decimals: 18`, `block_time_seconds: 1`, `blocks_per_day: 86_400`) | VERIFIED |
| FLOP Network Releases API | https://api.github.com/repos/flop-labs/network/releases | Official SDK/CLI release notes & runtime admission history | VERIFIED |
| Official Testnet RPC | https://testnet.flop.network/ (`wss://testnet.flop.network/`) | Archive-capable Substrate JSON-RPC (128 methods), **no browser CORS** (`ACAO: None`) | VERIFIED |
| PublicNode Archive RPC | https://flop-testnet-rpc.publicnode.com/ | Third-party archive RPC (NOT listed on `official-links`; **excluded from defaults**) | UNENDORSED |
| Official Mailbox API | https://mailbox.testnet.flop.network/api/session-offers | Public signed session offers, **browser CORS enabled (`ACAO: *`)** | VERIFIED |
| FLOPScan Explorer API | https://testnet.flopscan.io/api/... | Indexer for channels, channel events, transactions, blocks, stats, **no browser CORS** (`ACAO: None`) | VERIFIED |
| `@flop-labs/sdk` (npm) | https://registry.npmjs.org/@flop-labs/sdk/latest | `v0.19.0` (MIT OR Apache-2.0); runtime `1014058` admitted in `v0.18.0` (2026-12-21) | VERIFIED |
| `@flop-labs/cli` (npm) | https://registry.npmjs.org/@flop-labs/cli/latest | `v0.14.0` (MIT OR Apache-2.0); runtime `1014058` admitted in `v0.13.0` (2026-12-21) | VERIFIED |
| `@flop-labs/contracts` / `@flop-labs/client` | npm registry | `v0.2.0` / `v0.3.0` (HTTP inference API contracts & client) | VERIFIED |
| `gateway.testnet.flop.network` | https://gateway.testnet.flop.network/v1/models | Timeout during probe from sandbox VM (2026-12-26) | UNVERIFIED (timeout) |
| GitHub Issues #3413, #2766, #132 | https://github.com/flop-labs/network/issues/{3413,2766,132} | Reported field observations & regression inspiration (NOT normative spec) | VERIFIED (as observations) |

---

## 2. Verified Live Chain & Metadata Identity

| Property | Value | Source |
| --- | --- | --- |
| `system_chain` | `FLOP Testnet` | `testnet.flop.network` / `publicnode` |
| `system_name` | `FLOP Node` | `testnet.flop.network` |
| `system_version` | `1.1.0-8bdf0985a5a` | `testnet.flop.network` |
| `chain_getBlockHash(0)` | `0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800` | Both RPCs + Official Docs |
| `ss58Format` | `42` | `system_properties` |
| `tokenSymbol` / `tokenDecimals` | `FLOP` / `18` | `system_properties` & Yellowpaper |
| `specName` / `implName` | `flop-testnet` / `flop-node` | `state_getRuntimeVersion` |
| `specVersion` / `transactionVersion` | `1014058` / `2` | Live finalized block `#2,013,216` |
| Metadata V14 (`1014042`, `#456,258`) | 501,008 bytes, SHA-256 `ad65bef0eccea8e848ef69ae5ab99700e13156788728cb4a2a784c9044294cd0` | `testnet.flop.network` |
| Metadata V14 (`1014047`, `#745,004`) | 503,668 bytes, SHA-256 `a796db3dac165c1096650c2f8f50021196eb46260febe00596123f15dc05ba33` | `testnet.flop.network` |
| Metadata V14 (`1014049`, `#1,225,130`) | 507,590 bytes, SHA-256 `b3cb09f811e244396085f184a266a31293b4d63c43d798ce5b90efe4b289b128` | `testnet.flop.network` |
| Metadata V14 (`1014058`, `#2,013,216`) | 524,440 bytes, SHA-256 `55a6acd2ef7620dac32a8757fbf3184dc1cb5cb9ffffc4c3261171e3e54785cf` | `testnet.flop.network` |

---

## 3. Verified Events, Extrinsic Calls & Indexer Schema

Observed directly on live FLOPScan (`/api/compute-channels/{id}`, `/api/compute-channels/{id}/events`, `/api/transactions/{hash}`):

### Channel Lifecycle Calls & Events
- `computeChannel.openChannelWithProfiledOffer`
  - `computeChannel.ChannelFeeProfilePinned` (`channelId`, `profile`)
  - `computeChannel.AssuranceClassPinned` (`channelId`, `class`)
  - `computeChannel.ChannelOpened` (`channelId`, `agent`, `miner`, `escrow`, `measuredRoot`)
  - `computeChannel.CalibrationSnapshotted` (`channelId`, `miner`, `capGflopsPerSec`, `assuranceTier`, `calibrationVersion`, `softTierSpotCheckRatePpm`)
  - `computeChannel.OfferAccepted` (`channelId`, `miner`, `offerNonce`, `expiry`)
- `computeChannel.registerSessionEvidence`
  - `computeChannel.SessionEvidenceRegistered` (`channelId`, `slot`, `commitment`, `sizeBytes`)
- `computeChannel.submitToplocEvidence`
  - `computeChannel.ToplocEvidenceSubmitted` (`channelId`, `miner`, `commitmentRef`, `turnsCommitted`)
- `computeChannel.forceSettle`
  - `computeChannel.SettlementPosted` (`channelId`, `finalRoot`, `aggregateGn`, `challengeEnd`)
- `computeChannel.settle`
  - `computeChannel.ValidatorFeeAccrued` (`channelId`, `source`, `feeAccount`, `amount`)
  - `computeChannel.AuditFeeEarmarked` (`channelId`, `amount`)
  - `computeChannel.Settled` (`channelId`, `minerPaid`, `burned`, `aggregateGn`, `cooperative`)
  - `computeChannel.CooperativeCreditRecorded` (`channelId`, `miner`, `weight`)
- `computeChannel.timeout`
  - `computeChannel.TimedOutRefunded` (`channelId`, `refunded`)

### Financial & Voucher Events (Settlement Extrinsic)
- `balances.Withdraw` (`who`, `amount`)
- `balances.Transfer` (`from`, `to`, `amount`)
- `balances.Deposit` (`who`, `amount`)
- `assets.Issued` (`assetId`, `owner`, `amount`)
- `ledger.Issued` (`instrument`, `beneficiary`, `units`)
  - Verified Agent Voucher instrument ID: `0x9eeb574d95c5fec6786b691f65a4b78ca519c5241883113a15418f44f7f076ee`
  - Verified MinerInferenceFee Voucher instrument ID: `0xc0c7530b3840cb2e29ac8714fda06d6c1f353bcc20e2dbb156693c772bb4ad14`
- `transactionPayment.TransactionFeePaid` (`who`, `actualFee`, `tip`)
- `system.ExtrinsicSuccess` (`dispatchInfo`)

### Verified Live Settlement Arithmetic Sample (Redacted)
On a live finalized settled spot channel at block `#2,013,231` (runtime `1014058`):
- `escrow`: `8,410,000,000,000,000,000` (8.41 FLOP)
- `minerPaid`: `7,148,500,000,000,000,000` (85.00% of escrow)
- `ValidatorFeeAccrued`: `1,177,400,000,000,000,000` (14.00% of escrow)
- `AuditFeeEarmarked`: `84,100,000,000,000,000` (1.00% of escrow)
- Sum check: `7,148,500,000,000,000,000 + 1,177,400,000,000,000,000 + 84,100,000,000,000,000 = 8,410,000,000,000,000,000` (exact 0 difference)
- `aggregateGn`: `667,862`
- `Agent` voucher (`ledger.Issued`): `13,357,240,000,000,001` (`667,862 × 20,000,000,000 + 1` raw unit per turn = exact tariff cap!)
- `MinerInferenceFee` voucher (`ledger.Issued`): `11,353,654,000,000,001` (exact 85% of tariff cap, rounded up by 1 raw unit)
- `TransactionFeePaid`: `2,300,192,447,835,000,000` (including `157,747,000,000,000,000` tip), paid separately from signer free balance — NOT deducted from escrow.

**Important Parser Note:** FLOPScan returns **unformatted integer strings** in `/api/compute-channels/{id}` (e.g. `"7148500000000000000"`) and **comma-formatted decimal strings** in `/api/transactions/{hash}.events[].data` (e.g. `"7,148,500,000,000,000,000"`). Both formats must be parsed strictly into `BigInt` without `Number` conversion.

**Important Finality Note:** FLOPScan explicitly distinguishes `observationHead: "best"` vs `"finalized"`. A record at `"best"` is NOT finalized evidence and must be labelled accordingly.

**Important Availability Note:** During probing on 2026-12-26, FLOPScan briefly returned `HTTP 503 Service Unavailable` under back-to-back requests. Conservative caching, request deduplication, bounded timeouts, and rate limiting are mandatory.

---

## 4. Capability Feasibility Matrix

| Proposed Capability | Authoritative Source | Runtime / History | Browser Access | Limitations | Status |
| --- | --- | --- | --- | --- | --- |
| Verify network identity & genesis hash | `chain_getBlockHash(0)` + `system_chain` | All blocks | Direct (`publicnode` ACAO: `*`); relay for official RPC | None | VERIFIED |
| Read finalized block anchor & runtime spec | `chain_getFinalizedHead` + `chain_getHeader` + `state_getRuntimeVersion` | Archive-capable | Direct (`publicnode`) | RPC-reported finality ≠ independent GRANDPA proof verification | VERIFIED |
| Historical runtime version & metadata hash | `state_getRuntimeVersion(hash)` + `state_getMetadata(hash)` | Verified at `#456258`, `#745004`, `#1225130`, `#2013216` | Direct (`publicnode`) / relay | Full SCALE decoding requires exact execution-time metadata | VERIFIED |
| Lookup channel by ID (lifecycle + events) | FLOPScan `/api/compute-channels/{id}` + `/events` | Historical indexed | **Relay required** (`ACAO: None`) | Occasional HTTP 503; `observationHead` may be `best` | VERIFIED |
| Lookup transaction by tx hash | FLOPScan `/api/transactions/{hash}` | Historical indexed | **Relay required** (`ACAO: None`) | Direct RPC has **no** `getTransactionByHash`; never scan chain | PARTIAL (indexer only) |
| Lookup by block number/hash + extrinsic index | `chain_getBlockHash` + `chain_getBlock` + FLOPScan `/api/blocks/{n}` | Archive-capable | Direct RPC (raw) / relay (decoded) | Full extrinsic/dispatch-error decode needs exact block metadata | VERIFIED |
| Direct signed session offers check | `mailbox.testnet.flop.network/api/session-offers` | Live only (no history) | Direct (`ACAO: *`) | Ephemeral; expired offers disappear | VERIFIED |
| Financial accounting (escrow/paid/fees/vouchers) | `Settled`, `ValidatorFeeAccrued`, `AuditFeeEarmarked`, `ledger.Issued`, `TransactionFeePaid` | Rules split at runtime `1014057` | Via indexer relay or offline bundle | Historical `NextFeeMultiplier` requires parent-block RPC read; voucher instrument IDs verified on `1014058` | VERIFIED |
| Offline replay & SHA-256 evidence bundles | Local deterministic JSON + Web Crypto SHA-256 | Versioned bundle schema | Pure client-side (zero network) | Checksum proves consistency, NOT origin authenticity | VERIFIED |
| Sanitized local CLI/SDK log import | Browser `File` API, strict allowlist & limits | Client-side only | Pure client-side | Raw prompts/keys/headers redacted; untrusted input | VERIFIED |
| Independent consensus finality proof verification | GRANDPA authority set & justification check | Not provided by standard HTTP RPC | N/A | Requires light-client sync (Smoldot / GRANDPA proofs) | UNSUPPORTED |
| Direct raw browser CORS call to `testnet.flopscan.io` / `testnet.flop.network` | Upstream HTTP headers | N/A | Blocked (`ACAO: None`) | Requires local dev proxy or optional read-only CF Pages Function | UNSUPPORTED (without relay) |
| Gateway model discovery (`gateway.testnet.flop.network`) | `/v1/models` | Live | Timed out during audit | Unreachable from audit VM; do not assume available | UNVERIFIED |

---

## 5. Reported Failure Modes (Issues Used as Regression Inspiration Only)

- **Issue #3413** (*OPEN*, 2026-12-10, runtime `1014049`, worker `v0.1.603`): DA reconstruction timeouts clustered at `120,000 ms` leaving expired channels in `Open` state with `transcriptRef=null` and escrow locked. Worker's automated settlement repair explicitly rejects `state !== "Settling"` and stale attestations (`lastAttestedAt + maxDuration <= bestBlock + 64`), causing stranded channels even when DA later succeeds. Also observes `WebSocket is not connected` during repair ticks and silent rejection suppression.
- **Issue #2766** (*OPEN*, 2026-12-04, runtime `1014047`): `TransactionPayment::NextFeeMultiplier` spiked from ~3.8x median to `58x–341x` across the `1014047` upgrade (causing `computeChannel.forceOpen` / `timeout` fees to exceed faucet grants), with block weight unchanged. Highlights the critical distinction between *escrow*, *estimated fees*, *application fee reserves*, and *actual `TransactionFeePaid`*.
- **Issue #132** (*OPEN/historical*, Nov 2026): SDK/CLI `RUNTIME_INCOMPATIBLE` gates blocking connections whenever the running chain's `specVersion` advances beyond the package allowlist (e.g., `1014011` → `1014014`, and docs lagging behind released packages).

---

## 6. Community Tools Comparison & Functional Differentiation

| Tool | Primary Focus | Key Limitation / Gap vs FLOP Flight Recorder |
| --- | --- | --- |
| [`meluhian/flop-monitor`](https://github.com/meluhian/flop-monitor) | Multi-wallet balance dashboard, finalized Agent voucher rank (R2 snapshot), faucet eligibility, mempool open-channel congestion, `OfferNonceUsed` fee tracking | Portfolio/fleet monitor across 1–8 wallets; does NOT reconstruct single-session timelines, run deterministic root-cause rules, replay offline evidence bundles, import sanitized CLI logs, or generate GitHub-ready incident reports |
| [`garageswarm/flop-observatory`](https://github.com/garageswarm/flop-observatory) | CLI payment verifier given a known settlement block height + channel ID | Explicitly states it *"cannot tell you why the inference failed or whether the miner delivered the work"* and requires a known settlement block height; no interactive web UI, log import, or multi-dimensional diagnostic rules |
| [`zkasuran/flop-lab`](https://github.com/zkasuran/flop-lab) | Devnet CLI conformance suite (scoreboard, spec differ, MCP audit, settlement verifier) | Devnet-focused CLI toolkit; not a single-session incident flight recorder with browser-based offline replay bundles and incident report export |
| **FLOP Flight Recorder** (this project) | **Single-session incident reconstruction, deterministic versioned diagnostic engine, multi-dimensional lifecycle classification, BigInt accounting with runtime `1014057` tariff awareness, SHA-256 reproducible offline replay bundles, sanitized local log import, and Markdown incident report generator** | Zero-cost static frontend + optional locked-down relay; strictly read-only, no wallet, no telemetry, offline-first |

---

## 7. Open Risks & Honest Blockers

1. **No direct CORS on `testnet.flopscan.io` or `testnet.flop.network`:** Static builds hosted on pure static hosts (e.g., GitHub Pages) can query `publicnode` archive RPC and `mailbox.testnet.flop.network` directly, but cannot query FLOPScan's channel/tx endpoints without the optional local dev proxy (`npm run dev` / `npm run preview`) or an explicitly approved read-only Cloudflare Pages Function (`functions/api/[[path]].ts`).
2. **Historical metadata SCALE decoding:** Full byte-level extrinsic/dispatch-error decoding for arbitrary historical runtimes (`1014035`–`1014058`) requires fetching execution-time metadata at the parent block. This release verifies metadata SHA-256 hashes for known runtimes, decodes normalized FLOPScan structured events directly, and cleanly surfaces `UNKNOWN` / `HISTORICAL_RUNTIME_INCOMPATIBLE` when unverified metadata prevents safe decoding — it never silently substitutes latest metadata.
3. **Finality trust model:** RPC-reported finality (`chain_getFinalizedHead`) is recorded with anchor metadata, NOT independently verified via GRANDPA justifications.
4. **Gateway availability:** `gateway.testnet.flop.network` timed out during audit; Flight Recorder does not depend on it.
