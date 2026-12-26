import { describe, expect, it } from 'vitest';
import { computeFinancialLedger } from '../../src/accounting/ledger.ts';
import { runDiagnosticEngine } from '../../src/diagnostics/engine.ts';
import { normalizeInvestigation } from '../../src/evidence/normalizer.ts';
import { SYNTHETIC_SCENARIOS } from '../../src/fixtures/scenarios.ts';

describe('v1.0.2 Defect 1: Finalized investigation anchor consistency', () => {
  it('excludes settlement event after finalized anchor (reproduced: anchor 2010459 vs settled 2010460)', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const repro = normalizeInvestigation({
      ...base,
      anchor: { ...base.anchor, finalizedBlockNumber: 2_010_459 },
    });
    expect(repro.beyondAnchorCount).toBeGreaterThan(0);
    expect(repro.channelBeyondAnchor).toBe(true);

    const ledger = computeFinancialLedger(repro);
    const diag = runDiagnosticEngine(repro, ledger);

    expect(diag.classifications.channelLifecycleState).toBe('SETTLED_UNFINALIZED');
    expect(diag.classifications.settlementState).toBe('SETTLED_UNFINALIZED');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(diag.classifications.inferenceExecutionOutcome).not.toBe('COMPLETED_VERIFIED_ON_CHAIN');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.agentVouchersRaw).toBeNull();
    expect(ledger.minerInferenceVouchersRaw).toBeNull();
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-ANCHOR-001')).toBe(true);
    // Excluded events must remain preserved for inspection
    expect(repro.evidence.some((e) => e.eventName === 'computeChannel.Settled' && e.beyondAnchor)).toBe(true);
  });

  it('excludes refund event after finalized anchor', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const postAnchorRefund = normalizeInvestigation({
      ...base,
      anchor: { ...base.anchor, finalizedBlockNumber: 2_004_224 },
    });
    const ledger = computeFinancialLedger(postAnchorRefund);
    const diag = runDiagnosticEngine(postAnchorRefund, ledger);

    expect(postAnchorRefund.channelBeyondAnchor).toBe(true);
    expect(ledger.refundState).toBe('unknown');
    expect(ledger.confirmedRefundsRaw).toBeNull();
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.classifications.channelLifecycleState).toBe('UNKNOWN');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-ANCHOR-001')).toBe(true);
  });

  it('excludes voucher issuance event after finalized anchor', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const modified = normalizeInvestigation({
      ...base,
      anchor: { ...base.anchor, finalizedBlockNumber: 2_010_460 },
      evidence: base.evidence.map((e) =>
        e.eventName === 'ledger.Issued' ? { ...e, blockNumber: 2_010_461 } : e,
      ),
    });
    const ledger = computeFinancialLedger(modified);
    const diag = runDiagnosticEngine(modified, ledger);

    expect(ledger.agentVouchersRaw).toBeNull();
    expect(ledger.minerInferenceVouchersRaw).toBeNull();
    expect(ledger.excludedBeyondAnchorCount).toBeGreaterThanOrEqual(2);
    expect(diag.classifications.voucherIssuanceState).toBe('UNKNOWN');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-ANCHOR-001')).toBe(true);
  });

  it('does not inherit channel-level finality for a best-head settlement event', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const bestSettleEv = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, observationHead: 'finalized' },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.Settled' ? { ...e, observationHead: 'best' } : e,
      ),
    });
    const ledger = computeFinancialLedger(bestSettleEv);
    const diag = runDiagnosticEngine(bestSettleEv, ledger);

    expect(diag.classifications.channelLifecycleState).toBe('SETTLED_UNFINALIZED');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-DATA-002')).toBe(true);
  });

  it('flags channel status newer than investigation anchor', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const newerCh = normalizeInvestigation({
      ...base,
      anchor: { ...base.anchor, finalizedBlockNumber: 2_010_465 },
      channel: { ...base.channel!, statusBlockNumber: 2_010_470 },
    });
    const ledger = computeFinancialLedger(newerCh);
    const diag = runDiagnosticEngine(newerCh, ledger);

    expect(newerCh.channelBeyondAnchor).toBe(true);
    expect(diag.classifications.channelLifecycleState).toBe('SETTLED_UNFINALIZED');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-ANCHOR-001')).toBe(true);
  });

  it('detects conflicting blockHash references for the same blockNumber and anchor hash mismatch', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const conflicting = normalizeInvestigation({
      ...base,
      anchor: {
        ...base.anchor,
        finalizedBlockNumber: 2_010_460,
        finalizedBlockHash: '0x' + 'aa'.repeat(32),
      },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.Settled'
          ? { ...e, blockHash: '0x' + 'bb'.repeat(32) }
          : e,
      ),
    });
    const ledger = computeFinancialLedger(conflicting);
    const diag = runDiagnosticEngine(conflicting, ledger);

    expect(conflicting.conflicts.some((c) => c.field.startsWith('blockHash@#2010460'))).toBe(true);
    expect(conflicting.conflicts.some((c) => c.field.startsWith('anchorBlockHash@#2010460'))).toBe(true);
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-DATA-001')).toBe(true);
  });
});

describe('v1.0.2 Defect 2: Zero refund misclassification & refund matrix', () => {
  it('reproduced bug: timedout + refund_pending + refundedRaw="0" + no refund events MUST NOT be refunded', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const repro = normalizeInvestigation({
      ...base,
      channel: {
        ...base.channel!,
        status: 'timedout',
        timeoutPath: 'refund_pending',
        refundedRaw: '0',
      },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.TimedOutRefunded'),
    });
    const ledger = computeFinancialLedger(repro);
    const diag = runDiagnosticEngine(repro, ledger);

    expect(ledger.refundState).toBe('pending');
    expect(ledger.confirmedRefundsRaw).toBeNull();
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.classifications.channelLifecycleState).toBe('TIMEOUT_REFUND_PENDING');
    expect(diag.classifications.settlementState).toBe('TIMEOUT_REFUND_PENDING');
    expect(diag.classifications.escrowState).toBe('REFUND_PENDING');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-002')).toBe(true);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(false);
  });

  it('handles bare refundedRaw="0" without refund_pending or event as UNKNOWN', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const bareZero = normalizeInvestigation({
      ...base,
      channel: {
        ...base.channel!,
        status: 'timedout',
        timeoutPath: 'timeout_observed',
        refundedRaw: '0',
      },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.TimedOutRefunded'),
    });
    const ledger = computeFinancialLedger(bareZero);
    const diag = runDiagnosticEngine(bareZero, ledger);

    expect(ledger.refundState).toBe('unknown');
    expect(ledger.confirmedRefundsRaw).toBeNull();
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.classifications.channelLifecycleState).toBe('TIMEOUT_OBSERVED_REFUND_UNKNOWN');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
  });

  it('handles missing refund as UNKNOWN and null remaining escrow', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const missing = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, refundedRaw: null, timeoutPath: 'unknown' },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.TimedOutRefunded'),
    });
    const ledger = computeFinancialLedger(missing);
    expect(ledger.refundState).toBe('unknown');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
  });

  it('handles partial refund accurately without forcing balance or assuming remainder locked', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const partial = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, refundedRaw: '1000000000000000000' },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.TimedOutRefunded'
          ? { ...e, fields: { ...e.fields, refunded: '1000000000000000000' } }
          : e,
      ),
    });
    const ledger = computeFinancialLedger(partial);
    const diag = runDiagnosticEngine(partial, ledger);
    expect(ledger.refundState).toBe('confirmed_partial');
    expect(ledger.confirmedRefundsRaw).toBe(1000000000000000000n);
    expect(ledger.unreconciledDifferenceRaw).toBe(671000000000000000n);
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.escrowBalanceCheck.balanced).toBe(false);
    expect(ledger.status).toBe('CONFLICTING');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(false);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-003')).toBe(true);
  });

  it('handles conflicting refund amounts between snapshot and event', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const conflict = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, refundedRaw: '1671000000000000000' },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.TimedOutRefunded'
          ? { ...e, fields: { ...e.fields, refunded: '500000000000000000' } }
          : e,
      ),
    });
    const ledger = computeFinancialLedger(conflict);
    const diag = runDiagnosticEngine(conflict, ledger);
    expect(ledger.refundState).toBe('conflicting');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-002' && f.confidence === 'CONFLICTING')).toBe(true);
  });

  it('handles authoritative zero-value TimedOutRefunded event distinctly from bare snapshot zero', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const zeroEvent = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, refundedRaw: '0' },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.TimedOutRefunded'
          ? { ...e, fields: { ...e.fields, refunded: '0' } }
          : e,
      ),
    });
    const ledger = computeFinancialLedger(zeroEvent);
    const diag = runDiagnosticEngine(zeroEvent, ledger);
    expect(ledger.refundState).toBe('confirmed_zero_event');
    expect(ledger.confirmedRefundsRaw).toBe(0n);
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.escrowBalanceCheck.balanced).toBe(false);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(false);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-002' && f.confidence === 'CONFLICTING')).toBe(true);
  });
});

describe('v1.0.2 Accounting review: campaign eligibility & partial tariff bound', () => {
  it('does not assume channel opening timestamp alone proves voucher campaign eligibility', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const noVoucherEvents = normalizeInvestigation({
      ...base,
      evidence: base.evidence.filter((e) => e.eventName !== 'ledger.Issued'),
      flags: { ...base.flags, voucherCampaignActiveOverride: undefined },
    });
    const ledger = computeFinancialLedger(noVoucherEvents);
    expect(ledger.voucherRuleApplied.campaignActive).toBeNull();
    expect(ledger.voucherRuleApplied.campaignEligibilityBasis).toBe('timestamp_only_unverified');
    expect(ledger.voucherRuleApplied.expectedAgentTariffCapRaw).toBeNull();
  });

  it('marks tariff bound as partial_lower_bound_missing_turns when spot turn count is unavailable', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const noTurns = normalizeInvestigation({
      ...base,
      flags: { ...base.flags, turnCountRaw: undefined },
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.ToplocEvidenceSubmitted'),
    });
    const ledger = computeFinancialLedger(noTurns);
    expect(ledger.voucherRuleApplied.turnAddonStatus).toBe('missing_turn_count_excluded');
    expect(ledger.voucherRuleApplied.tariffBoundKind).toBe('partial_lower_bound_missing_turns');
  });
});
