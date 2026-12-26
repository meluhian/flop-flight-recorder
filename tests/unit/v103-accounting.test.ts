import { describe, expect, it } from 'vitest';
import { computeFinancialLedger } from '../../src/accounting/ledger.ts';
import { runDiagnosticEngine } from '../../src/diagnostics/engine.ts';
import { normalizeInvestigation } from '../../src/evidence/normalizer.ts';
import { SYNTHETIC_SCENARIOS } from '../../src/fixtures/scenarios.ts';
import { createEvidenceBundle, importAndReplayBundle } from '../../src/replay/bundle.ts';
import { generateMarkdownReport } from '../../src/reports/markdown.ts';

describe('v1.0.3 Issue 1: Future channel snapshot anchor consistency', () => {
  it('returns UNKNOWN (not OPEN/LOCKED/numerical escrow) when openedBlock 1215208 > finalizedBlock 1215207, and replays identically offline', async () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'stranded_expired_open')!.build();
    const futureChannel = normalizeInvestigation({
      ...base,
      anchor: {
        ...base.anchor,
        finalizedBlockNumber: 1_215_207,
      },
      channel: {
        ...base.channel!,
        status: 'open',
        openedBlock: 1_215_208,
        statusBlockNumber: 1_215_208,
        escrowRaw: '5000000000000000000',
        aggregateGnRaw: '123456',
        minerPaidRaw: '4000000000000000000',
        observationHead: 'finalized',
      },
      evidence: base.evidence.map((e) =>
        e.provenance === 'finalized_chain' ? { ...e, blockNumber: 1_215_208 } : e,
      ),
    });

    expect(futureChannel.channelBeyondAnchor).toBe(true);
    // Preserved for inspection
    expect(futureChannel.channel?.openedBlock).toBe(1_215_208);
    expect(futureChannel.channel?.escrowRaw).toBe('5000000000000000000');

    const ledger = computeFinancialLedger(futureChannel);
    const diag = runDiagnosticEngine(futureChannel, ledger);

    expect(ledger.initialEscrowRaw).toBeNull();
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.minerPaymentsRaw).toBeNull();
    expect(ledger.verifiedGnRaw).toBeNull();
    expect(ledger.burnedRaw).toBeNull();

    expect(diag.classifications.channelLifecycleState).toBe('UNKNOWN');
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(diag.classifications.voucherIssuanceState).toBe('UNKNOWN');
    expect(diag.classifications.inferenceExecutionOutcome).not.toBe('COMPUTE_RECORDED_DELIVERY_UNVERIFIED');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-ANCHOR-001')).toBe(true);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-EXPIRY-001')).toBe(false);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-STRAND-001')).toBe(false);

    const md = generateMarkdownReport(futureChannel, ledger, diag);
    expect(md).toContain('Excluded future channel snapshot');
    expect(md).toContain('BEYOND ANCHOR');
    expect(md).toContain('| Initial escrow | UNKNOWN |');
    expect(md).toContain('| Remaining locked escrow | UNKNOWN |');
    expect(md).toContain('| Verified compute units | UNKNOWN |');

    const bundle = await createEvidenceBundle(futureChannel, ledger, diag, '2026-12-26T12:30:00Z');
    const replay = await importAndReplayBundle(JSON.stringify(bundle));
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.checksumVerified).toBe(true);
      expect(replay.conclusionMismatch).toBe(false);
      expect(replay.ledger.initialEscrowRaw).toBeNull();
      expect(replay.ledger.remainingLockedEscrowRaw).toBeNull();
      expect(replay.ledger.minerPaymentsRaw).toBeNull();
      expect(replay.ledger.verifiedGnRaw).toBeNull();
      expect(replay.diagnostics.classifications.channelLifecycleState).toBe('UNKNOWN');
      expect(replay.diagnostics.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
      expect(replay.diagnostics.findings.some((f) => f.ruleId === 'DIAG-ANCHOR-001')).toBe(true);
    }
  });
});

describe('v1.0.3 Issue 2: Explicit partial refund classification & unreconciled remainder', () => {
  it('classifies 1 FLOP confirmed refund against 1.671 FLOP escrow as partial without assuming remainder is locked, and replays identically offline', async () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const partial = normalizeInvestigation({
      ...base,
      channel: {
        ...base.channel!,
        escrowRaw: '1671000000000000000',
        refundedRaw: '1000000000000000000',
      },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.TimedOutRefunded'
          ? { ...e, fields: { ...e.fields, refunded: '1000000000000000000' } }
          : e,
      ),
    });

    const ledger = computeFinancialLedger(partial);
    const diag = runDiagnosticEngine(partial, ledger);

    expect(ledger.refundState).toBe('confirmed_partial');
    expect(ledger.confirmedRefundsRaw).toBe(1_000_000_000_000_000_000n);
    expect(ledger.unreconciledDifferenceRaw).toBe(671_000_000_000_000_000n);
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.escrowBalanceCheck.balanced).toBe(false);
    expect(ledger.status).toBe('CONFLICTING');

    expect(diag.classifications.channelLifecycleState).toBe('TIMED_OUT_PARTIAL_REFUND');
    expect(diag.classifications.settlementState).toBe('PARTIAL_REFUND_WITHOUT_SETTLEMENT');
    expect(diag.classifications.escrowState).toBe('PARTIALLY_REFUNDED_REMAINDER_UNKNOWN');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-003' && f.confidence === 'CONFLICTING')).toBe(true);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(false);

    const md = generateMarkdownReport(partial, ledger, diag);
    expect(md).toContain('`confirmed_partial`');
    expect(md).toContain('Unreconciled difference (not assumed locked)');
    expect(md).toContain('671000000000000000');
    expect(md).toContain('| Remaining locked escrow | UNKNOWN |');

    const bundle = await createEvidenceBundle(partial, ledger, diag, '2026-12-26T12:30:00Z');
    const replay = await importAndReplayBundle(JSON.stringify(bundle));
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.checksumVerified).toBe(true);
      expect(replay.conclusionMismatch).toBe(false);
      expect(replay.ledger.refundState).toBe('confirmed_partial');
      expect(replay.ledger.confirmedRefundsRaw).toBe(1_000_000_000_000_000_000n);
      expect(replay.ledger.unreconciledDifferenceRaw).toBe(671_000_000_000_000_000n);
      expect(replay.ledger.remainingLockedEscrowRaw).toBeNull();
      expect(replay.diagnostics.classifications.channelLifecycleState).toBe('TIMED_OUT_PARTIAL_REFUND');
      expect(replay.diagnostics.classifications.escrowState).toBe('PARTIALLY_REFUNDED_REMAINDER_UNKNOWN');
      expect(replay.diagnostics.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(false);
      expect(replay.diagnostics.findings.some((f) => f.ruleId === 'DIAG-TIME-003')).toBe(true);
    }
  });

  it('keeps full refund (1.671 FLOP == 1.671 FLOP) classified as TIMED_OUT_REFUNDED / REFUNDED / DIAG-TIME-001', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const ledger = computeFinancialLedger(base);
    const diag = runDiagnosticEngine(base, ledger);

    expect(ledger.refundState).toBe('confirmed_positive');
    expect(ledger.confirmedRefundsRaw).toBe(1_671_000_000_000_000_000n);
    expect(ledger.unreconciledDifferenceRaw).toBe(0n);
    expect(ledger.remainingLockedEscrowRaw).toBe(0n);
    expect(diag.classifications.channelLifecycleState).toBe('TIMED_OUT_REFUNDED');
    expect(diag.classifications.escrowState).toBe('REFUNDED');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(true);
  });

  it('prevents DIAG-TIME-001 on authoritative zero-value refund against positive escrow', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const zeroEvent = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, escrowRaw: '1671000000000000000', refundedRaw: '0' },
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.TimedOutRefunded'
          ? { ...e, fields: { ...e.fields, refunded: '0' } }
          : e,
      ),
    });
    const ledger = computeFinancialLedger(zeroEvent);
    const diag = runDiagnosticEngine(zeroEvent, ledger);

    expect(ledger.refundState).toBe('confirmed_zero_event');
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.unreconciledDifferenceRaw).toBe(1_671_000_000_000_000_000n);
    expect(diag.classifications.escrowState).toBe('ESCROW_DISPOSITION_UNKNOWN');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-001')).toBe(false);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-TIME-002' && f.confidence === 'CONFLICTING')).toBe(true);
  });
});
