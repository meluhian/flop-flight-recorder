# Architecture — FLOP Flight Recorder (v1.0.3)

FLOP Flight Recorder keeps blockchain access, evidence normalization, deterministic diagnostics, financial reconciliation, offline replay, report generation, and UI strictly decoupled:

```text
src/
  protocol/       Verified constants, runtime registry, identifier parser, exact BigInt utils
  adapters/       Allowlisted read-only RPC client, FLOPScan proxy client, lookup orchestrator (single bounded re-anchor)
  evidence/       Canonical types, untrusted log/JSON sanitizer, semantic deduplicator, anchor eligibility & conflict detector
  accounting/     Exact BigInt ledger, strict refundState, historical voucher eligibility & tariff bounds (no floats)
  diagnostics/    Standalone pure deterministic rule engine (v1.3.0) & 7 classification axes
  replay/         Canonical sorted-key JSON, SHA-256 checksums, offline replay & recomputation
  reports/        Sanitized Markdown incident report generator (address masking on by default)
  fixtures/       100% synthetic demo & regression scenarios
  components/     Header, SearchBar, DiagnosticsPanel, Timeline, FinancialPanel, ReportModal
  styles/         Aerospace dark design tokens & responsive desktop/iPhone CSS
functions/
  api/[[path]].ts Optional read-only Cloudflare Pages Function relay (strict allowlist)
```

## Core Design Invariants

1. **Zero UI/RPC coupling in analysis modules:** `protocol/`, `evidence/`, `accounting/`, `diagnostics/`, `replay/`, and `reports/` contain zero React, DOM, or `fetch` dependencies. They execute identically in Node (Vitest), browser, and offline replay.
2. **Finalized investigation anchor consistency:** Shared pure helpers (`isRecordFinalizedAtAnchor`, `isChannelFinalizedAtAnchor` in `src/evidence/normalizer.ts`) gate both `computeFinancialLedger` and `runDiagnosticEngine`. Records beyond `anchor.finalizedBlockNumber`, non-finalized `observationHead` values, or conflicting `blockHash` references are preserved for inspection (`BEYOND ANCHOR`) and trigger `DIAG-ANCHOR-001`, but never drive definitive lifecycle, settlement, escrow, or voucher conclusions. Channel-level finality is never inherited by individual unfinalized events. When the live adapter detects a newer indexed observation, it performs at most one bounded re-anchor before falling back to explicit exclusion.
3. **Strict event deduplication identity:** Distinct events sharing a timestamp (such as agent and miner `ledger.Issued` rows) are never collapsed by timestamp + event name. Identity incorporates block/transaction scope, index, and semantic payload; insufficient identity preserves ambiguous records and excludes them from sums.
4. **Never silently substitute metadata or demo data:** Execution-time runtime versions are resolved from the parent block hash (`metadataRole: 'execution_parent_block'`) without claiming full metadata retrieval or SCALE decoding (`metadataRetrieved: false`, `historicalDecodeSucceeded: false`). Failed live lookups display explicit outcome states (`invalid_identifier`, `unsupported_lookup`, `rpc_unavailable`, `no_match_in_range`, `historical_unavailable`, `confirmed_absence_at_block`) and never load synthetic fixtures automatically.
5. **Never force accounting to balance or infer refunds from zero:** Every monetary line item is `bigint | null`. `null` renders as `UNKNOWN`. Refund completion requires an authoritative finalized `TimedOutRefunded` event (`confirmed_positive` or `confirmed_zero_event`); bare `refundedRaw = "0"` never confirms a refund or zeroes `remainingLockedEscrowRaw`. Campaign eligibility is never assumed from channel opening timestamp alone (`timestamp_only_unverified`), and missing spot turn counts mark tariff calculations as `partial_lower_bound_missing_turns`.
6. **Always recompute on replay:** Re-importing an `.evidence-bundle.json` re-runs `normalizeInvestigation → computeFinancialLedger → runDiagnosticEngine`. Exported conclusions are compared only to flag `conclusionMismatch`.
7. **On-demand queries only:** No continuous background polling, no blockchain scanning, no wallet signing, no persistent browser storage (`localStorage` / `IndexedDB` unused).
