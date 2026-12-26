import { describe, expect, it } from 'vitest';
import { computeFinancialLedger } from '../../src/accounting/ledger.ts';
import { runDiagnosticEngine } from '../../src/diagnostics/engine.ts';
import { normalizeInvestigation } from '../../src/evidence/normalizer.ts';
import type { EvidenceRecord } from '../../src/evidence/types.ts';
import { SYNTHETIC_SCENARIOS } from '../../src/fixtures/scenarios.ts';
import { FLOP_TESTNET } from '../../src/protocol/constants.ts';

function makeVoucherEvent(overrides: Partial<EvidenceRecord>): EvidenceRecord {
  return {
    id: overrides.id ?? 'v-1',
    stage: 'settlement_finalized',
    title: 'ledger.Issued',
    summary: 'Voucher minted',
    provenance: 'indexer_api',
    source: 'FLOPScan Transaction Events API',
    blockNumber: 2_010_460,
    blockHash: '0xd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4',
    timestampMs: 1_798_283_130_000,
    extrinsicIndex: null,
    eventIndex: null,
    eventIndexScope: 'unknown',
    extrinsicHash: '0x4444444444444444444444444444444444444444444444444444444444444444',
    runtimeSpecVersion: 1014058,
    observationHead: 'finalized',
    section: 'ledger',
    method: 'Issued',
    eventName: 'ledger.Issued',
    success: true,
    attributionVerified: true,
    fields: {
      instrument: FLOP_TESTNET.voucherInstruments.agent,
      beneficiary: '5SynthAgent',
      units: '13357240000000001',
    },
    ...overrides,
  };
}

describe('Remediation 2: Evidence deduplication & ambiguity', () => {
  it('preserves distinct agent and miner ledger.Issued events sharing the same timestamp with null extrinsicIndex', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const agentEv = makeVoucherEvent({
      id: 'v-agent',
      eventIndex: 5,
      eventIndexScope: 'transaction',
      fields: {
        instrument: FLOP_TESTNET.voucherInstruments.agent,
        beneficiary: '5SynthAgent',
        units: '13357240000000001',
      },
    });
    const minerEv = makeVoucherEvent({
      id: 'v-miner',
      eventIndex: 7,
      eventIndexScope: 'transaction',
      fields: {
        instrument: FLOP_TESTNET.voucherInstruments.minerInferenceFee,
        beneficiary: '5SynthMiner',
        units: '11353654000000001',
      },
    });
    const inv = normalizeInvestigation({
      ...base,
      evidence: [agentEv, minerEv],
    });
    expect(inv.evidence).toHaveLength(2);
    expect(inv.duplicateCount).toBe(0);
    const ledger = computeFinancialLedger(inv);
    expect(ledger.agentVouchersRaw).toBe(13357240000000001n);
    expect(ledger.minerInferenceVouchersRaw).toBe(11353654000000001n);
  });

  it('preserves multiple identical event names without indices and excludes ambiguous records from sums', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const a = makeVoucherEvent({ id: 'amb-1', extrinsicHash: null, eventIndex: null });
    const b = makeVoucherEvent({ id: 'amb-2', extrinsicHash: null, eventIndex: null });
    const inv = normalizeInvestigation({
      ...base,
      evidence: [a, b],
    });
    expect(inv.evidence).toHaveLength(2);
    expect(inv.ambiguousCount).toBe(2);
    expect(inv.evidence.every((e) => e.identityAmbiguous)).toBe(true);
    const ledger = computeFinancialLedger(inv);
    expect(ledger.agentVouchersRaw).toBeNull();
    expect(ledger.ambiguousExcludedCount).toBe(2);
    const diag = runDiagnosticEngine(inv, ledger);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-DATA-004')).toBe(true);
  });

  it('folds genuine duplicates across different sources and excludes unattributed vouchers', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const srcA = makeVoucherEvent({
      id: 'dup-a',
      source: 'Source A',
      extrinsicHash: null,
      eventIndex: null,
    });
    const srcB = makeVoucherEvent({
      id: 'dup-b',
      source: 'Source B',
      extrinsicHash: null,
      eventIndex: null,
    });
    const unattr = makeVoucherEvent({
      id: 'unattr-1',
      eventIndex: 9,
      eventIndexScope: 'transaction',
      attributionVerified: false,
      fields: {
        instrument: FLOP_TESTNET.voucherInstruments.agent,
        beneficiary: '5OtherUser',
        units: '999000000000000000',
      },
    });
    const inv = normalizeInvestigation({
      ...base,
      evidence: [srcA, srcB, unattr],
    });
    expect(inv.duplicateCount).toBe(1);
    const ledger = computeFinancialLedger(inv);
    expect(ledger.unattributedVouchersRaw).toBe(999000000000000000n);
    expect(ledger.agentVouchersRaw).toBeNull();
  });

  it('detects conflicting duplicate evidence at the exact same canonical block position', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const ev1 = makeVoucherEvent({
      id: 'pos-a',
      eventIndex: 6,
      eventIndexScope: 'block',
      extrinsicIndex: 44,
      fields: {
        instrument: FLOP_TESTNET.voucherInstruments.agent,
        beneficiary: '5SynthAgent',
        units: '100',
      },
    });
    const ev2 = makeVoucherEvent({
      id: 'pos-b',
      source: 'Second RPC',
      eventIndex: 6,
      eventIndexScope: 'block',
      extrinsicIndex: 44,
      fields: {
        instrument: FLOP_TESTNET.voucherInstruments.agent,
        beneficiary: '5SynthAgent',
        units: '200',
      },
    });
    const inv = normalizeInvestigation({ ...base, evidence: [ev1, ev2] });
    expect(inv.conflicts.some((c) => c.id.startsWith('conflict-dup-'))).toBe(true);
    const diag = runDiagnosticEngine(inv, computeFinancialLedger(inv));
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-DATA-001')).toBe(true);
  });
});

describe('Remediation 3: Finality-aware classification (reproduced bug)', () => {
  it('downgrades unfinalized/unanchored settled snapshot with null cooperative and positive aggregateGn', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const repro = normalizeInvestigation({
      ...base,
      anchor: {
        ...base.anchor,
        genesisMatches: null,
        observedGenesisHash: null,
        finalizedBlockNumber: null,
        finalizedBlockHash: null,
      },
      channel: {
        ...base.channel!,
        observationHead: 'best',
        status: 'settled',
        cooperative: null,
        aggregateGnRaw: '667862',
      },
      evidence: [],
      flags: {},
    });
    const ledger = computeFinancialLedger(repro);
    const diag = runDiagnosticEngine(repro, ledger);

    expect(diag.classifications.channelLifecycleState).toBe('SETTLED_UNFINALIZED');
    expect(diag.classifications.settlementState).toBe('SETTLED_UNFINALIZED');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(diag.classifications.inferenceExecutionOutcome).toBe('UNKNOWN');
    expect(ledger.verifiedGnRaw).toBeNull();
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-DATA-002')).toBe(true);
  });

  it('classifies finalized settlement with cooperative=null as SETTLED_MODE_UNKNOWN (not FORCED)', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const modeUnk = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, cooperative: null },
      flags: {},
    });
    const diag = runDiagnosticEngine(modeUnk, computeFinancialLedger(modeUnk));
    expect(diag.classifications.settlementState).toBe('SETTLED_MODE_UNKNOWN');
    expect(diag.classifications.inferenceExecutionOutcome).toBe('COMPUTE_RECORDED_DELIVERY_UNVERIFIED');
  });
});

describe('Remediation 1 & 4: Expiry unavailable & timeout/escrow separation', () => {
  it('emits DIAG-EXPIRY-001 and OPEN_EXPIRY_UNKNOWN when Open channel lacks maxDurationBlocks', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'stranded_expired_open')!.build();
    const noDur = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, maxDurationBlocks: null, maxDurationSource: 'unknown' },
      evidence: base.evidence.filter((e) => e.provenance !== 'imported_log'),
      flags: {},
    });
    const diag = runDiagnosticEngine(noDur, computeFinancialLedger(noDur));
    expect(diag.classifications.channelLifecycleState).toBe('OPEN_EXPIRY_UNKNOWN');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-EXPIRY-001')).toBe(true);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-STRAND-001')).toBe(false);
  });

  it('never marks timedout without refund evidence as REFUNDED or 0 remaining escrow', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const unconfirmed = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, refundedRaw: null, timeoutPath: 'timeout_observed' },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.TimedOutRefunded'),
    });
    const ledger = computeFinancialLedger(unconfirmed);
    const diag = runDiagnosticEngine(unconfirmed, ledger);
    expect(diag.classifications.channelLifecycleState).toBe('TIMEOUT_OBSERVED_REFUND_UNKNOWN');
    expect(diag.classifications.settlementState).toBe('REFUND_STATUS_UNKNOWN');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-002')).toBe(true);
  });

  it('distinguishes refund_pending from confirmed refund', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const pending = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, refundedRaw: null, timeoutPath: 'refund_pending' },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.TimedOutRefunded'),
    });
    const diag = runDiagnosticEngine(pending, computeFinancialLedger(pending));
    expect(diag.classifications.channelLifecycleState).toBe('TIMEOUT_REFUND_PENDING');
    expect(diag.classifications.settlementState).toBe('TIMEOUT_REFUND_PENDING');
    expect(diag.classifications.escrowState).toBe('REFUND_PENDING');
  });
});

describe('Remediation 5 & 6: Upgrade-boundary runtime selection & voucher accounting', () => {
  it('uses status parent block runtime and never falls back to an arbitrary last runtimeRef', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const upgradeBoundary = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, statusBlockNumber: 745_005 },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.Settled' ? { ...e, runtimeSpecVersion: null } : e,
      ),
      runtimeRefs: [
        {
          specVersion: 1014042,
          executionParentBlockNumber: 745_004,
          metadataSha256: null,
          metadataRole: 'execution_parent_block',
          verified: false,
        },
        {
          specVersion: 1014058,
          executionParentBlockNumber: 2_010_000,
          metadataSha256: null,
          metadataRole: 'execution_parent_block',
          verified: false,
        },
      ],
    });
    const ledger = computeFinancialLedger(upgradeBoundary);
    expect(ledger.voucherRuleApplied.settlementSpecVersion).toBe(1014042);
    expect(ledger.voucherRuleApplied.settlementSpecSource).toBe('status_parent_block');
    expect(ledger.voucherRuleApplied.tariffCapActive).toBe(false);
  });

  it('handles missing turn count, missing fee legs, and missing agent/miner honestly', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const noTurns = normalizeInvestigation({
      ...base,
      flags: { ...base.flags, turnCountRaw: undefined },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.ToplocEvidenceSubmitted'),
    });
    const l1 = computeFinancialLedger(noTurns);
    expect(l1.voucherRuleApplied.turnAddonStatus).toBe('missing_turn_count_excluded');

    const noFees = normalizeInvestigation({
      ...base,
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.ValidatorFeeAccrued'),
    });
    const l2 = computeFinancialLedger(noFees);
    expect(l2.eligibleSettledSpendRaw).toBeNull();
    expect(l2.voucherRuleApplied.expectedAgentTariffCapRaw).toBeNull();

    const noParties = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, agent: null, miner: null, openedAtMs: null },
      evidence: base.evidence.filter((e) => e.eventName !== 'ledger.Issued'),
    });
    const l3 = computeFinancialLedger(noParties);
    expect(l3.voucherRuleApplied.selfDealingDetected).toBeNull();
    expect(l3.voucherRuleApplied.campaignActive).toBeNull();
  });
});
