import { describe, expect, it } from 'vitest';
import { computeFinancialLedger } from '../../src/accounting/ledger.ts';
import { runDiagnosticEngine } from '../../src/diagnostics/engine.ts';
import { normalizeInvestigation } from '../../src/evidence/normalizer.ts';
import { parseAndSanitizeDiagnosticLog } from '../../src/evidence/sanitizer.ts';
import { SYNTHETIC_SCENARIOS } from '../../src/fixtures/scenarios.ts';
import { createEvidenceBundle, importAndReplayBundle } from '../../src/replay/bundle.ts';
import { generateMarkdownReport } from '../../src/reports/markdown.ts';

describe('Deterministic diagnostic engine', () => {
  it('diagnoses settled normal spot channel across all 7 independent axes', () => {
    const inv = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const diag = runDiagnosticEngine(inv, computeFinancialLedger(inv));

    expect(diag.classifications.channelLifecycleState).toBe('SETTLED_FINALIZED');
    expect(diag.classifications.inferenceExecutionOutcome).toBe('COMPLETED_VERIFIED_ON_CHAIN');
    expect(diag.classifications.settlementState).toBe('SETTLED_COOPERATIVE');
    expect(diag.classifications.escrowState).toBe('RELEASED_SETTLED');
    expect(diag.classifications.voucherIssuanceState).toBe('ISSUED_ON_CHAIN_TARIFF_CAPPED');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-SETTLE-001' && f.confidence === 'CONFIRMED')).toBe(true);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-VOUCH-001')).toBe(true);
  });

  it('diagnoses failed open with OfferNonceUsed and elevated fee multiplier', () => {
    const inv = SYNTHETIC_SCENARIOS.find((s) => s.id === 'failed_open_fee_charged')!.build();
    const diag = runDiagnosticEngine(inv, computeFinancialLedger(inv));

    expect(diag.classifications.channelLifecycleState).toBe('OPEN_FAILED');
    expect(diag.classifications.escrowState).toBe('NO_ESCROW_COMMITTED');
    const ruleIds = diag.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('DIAG-OPEN-001');
    expect(ruleIds).toContain('DIAG-OFFER-001');
    expect(ruleIds).toContain('DIAG-FEE-001');
  });

  it('diagnoses stranded expired Open channel with local inference report & unresolved settlement', () => {
    const inv = SYNTHETIC_SCENARIOS.find((s) => s.id === 'stranded_expired_open')!.build();
    const diag = runDiagnosticEngine(inv, computeFinancialLedger(inv));

    expect(diag.classifications.channelLifecycleState).toBe('OPEN_EXPIRED_STALE');
    expect(diag.classifications.inferenceExecutionOutcome).toBe('REPORTED_LOCAL_UNVERIFIED');
    expect(diag.classifications.settlementState).toBe('UNRESOLVED');
    expect(diag.classifications.escrowState).toBe('LOCKED');
    const ruleIds = diag.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('DIAG-STRAND-001');
    expect(ruleIds).toContain('DIAG-DA-001');
    expect(ruleIds).toContain('DIAG-TRANS-001');
    expect(ruleIds).toContain('DIAG-SETTLE-002');
  });

  it('never classifies an expired Open channel without logs as failed inference', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'stranded_expired_open')!.build();
    const chainOnly = normalizeInvestigation({
      ...base,
      evidence: base.evidence.filter((e) => e.provenance !== 'imported_log'),
      flags: {},
    });
    const diag = runDiagnosticEngine(chainOnly, computeFinancialLedger(chainOnly));
    expect(diag.classifications.channelLifecycleState).toBe('OPEN_EXPIRED_STALE');
    expect(diag.classifications.inferenceExecutionOutcome).toBe('UNKNOWN');
    expect(diag.classifications.settlementState).toBe('UNRESOLVED');
  });

  it('fails gracefully on unknown/future runtime versions and malformed balance strings', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'failed_open_fee_charged')!.build();
    const weird = normalizeInvestigation({
      ...base,
      anchor: { ...base.anchor, runtimeSpecVersion: 1099999 },
      flags: {
        ...base.flags,
        availableBalanceRaw: 'not-a-valid-integer',
        signerFenced: true,
      },
    });
    const diag = runDiagnosticEngine(weird, computeFinancialLedger(weird));
    const ruleIds = diag.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('DIAG-RT-003');
    expect(ruleIds).toContain('DIAG-REFUSE-001');
  });

  it('flags best-block unfinalized observations cleanly (DIAG-DATA-002)', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const bestOnly = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, observationHead: 'best' },
      evidence: base.evidence.map((e) => ({ ...e, observationHead: 'best' })),
    });
    const diag = runDiagnosticEngine(bestOnly, computeFinancialLedger(bestOnly));
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-DATA-002')).toBe(true);
  });

  it('diagnoses evidence registered without confirmed settlement', () => {
    const inv = SYNTHETIC_SCENARIOS.find((s) => s.id === 'evidence_no_settlement')!.build();
    const diag = runDiagnosticEngine(inv, computeFinancialLedger(inv));

    expect(diag.classifications.channelLifecycleState).toBe('SETTLING');
    expect(diag.classifications.escrowState).toBe('LOCKED');
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-EVID-001')).toBe(true);
    expect(diag.findings.some((f) => f.ruleId === 'DIAG-SETTLE-001')).toBe(false);
  });

  it('flags genesis mismatch, conflicting sources, unverified runtime, and unknown dispatch error', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'stranded_expired_open')!.build();
    const mutated = normalizeInvestigation({
      ...base,
      anchor: { ...base.anchor, observedGenesisHash: '0x' + '99'.repeat(32) },
      evidence: [
        ...base.evidence,
        {
          id: 'ev-conflict-status',
          stage: 'settlement_finalized',
          title: 'Stale indexer snapshot',
          summary: 'Second source reports settled.',
          provenance: 'indexer_api',
          source: 'Secondary Indexer',
          blockNumber: 1_225_100,
          blockHash: null,
          timestampMs: null,
          extrinsicIndex: null,
          eventIndex: null,
          extrinsicHash: null,
          runtimeSpecVersion: 1014099,
          executionMetadataVerified: false,
          observationHead: 'best',
          section: null,
          method: null,
          eventName: null,
          success: false,
          fields: { channelStatus: 'settled' },
        },
      ],
      flags: {
        ...base.flags,
        sdkMaxSupportedSpec: 1014011,
        dispatchErrorRaw: 'Module(103, 99)',
        timeoutTerminalStateUnverified: true,
      },
    });
    const diag = runDiagnosticEngine(mutated, computeFinancialLedger(mutated));
    const ruleIds = diag.findings.map((f) => f.ruleId);
    expect(ruleIds).toContain('DIAG-NET-001');
    expect(ruleIds).toContain('DIAG-DATA-001');
    expect(ruleIds).toContain('DIAG-RT-001');
    expect(ruleIds).toContain('DIAG-RT-002');
    expect(ruleIds).toContain('DIAG-ERR-001');
    expect(ruleIds).toContain('DIAG-TIME-002');
  });

  it('folds duplicate evidence and detects out-of-order arrivals', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const first = base.evidence[0]!;
    const last = base.evidence[base.evidence.length - 1]!;
    const scrambled = normalizeInvestigation({
      ...base,
      evidence: [last, first, { ...first, id: 'ev-dup-copy' }],
    });
    expect(scrambled.duplicateCount).toBe(1);
    expect(scrambled.outOfOrderDetected).toBe(true);
    expect(scrambled.evidence[0]!.blockNumber).toBeLessThanOrEqual(
      scrambled.evidence[scrambled.evidence.length - 1]!.blockNumber!,
    );
  });

  it('returns DIAG-DATA-003 when evidence is incomplete', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const empty = normalizeInvestigation({
      ...base,
      channel: null,
      evidence: [],
      flags: {},
      missingData: [
        {
          id: 'm1',
          field: 'Historical state',
          reason: 'Pruned by node.',
          impact: 'Cannot diagnose.',
          recommendedReadOnlyCheck: 'Try archive RPC.',
        },
      ],
    });
    const diag = runDiagnosticEngine(empty, computeFinancialLedger(empty));
    expect(diag.findings[0]?.ruleId).toBe('DIAG-DATA-003');
    expect(diag.findings[0]?.confidence).toBe('UNKNOWN');
  });
});

describe('Log sanitizer, reproducible bundles, and Markdown reports', () => {
  it('sanitizes secrets, API keys, SURI/privkeys, passwords, emails, and prompts in local logs', () => {
    const rawLog = [
      '2026-12-10T07:35:06.520Z da.reconstruct failed 120045.64',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc123',
      'FLOP_KEY_PASSWORD=super_secret_password',
      'apiKey=sk-1234567890abcdefghij',
      'suri=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'user=alice@example.com {"prompt":"tell me my secret balance"}',
      'Error: WebSocket is not connected',
      'worker v0.1.603 NextFeeMultiplier=88.5',
    ].join('\n');

    const res = parseAndSanitizeDiagnosticLog(rawLog, 'test.log');
    const joined = res.sanitizedLines.join('\n');
    expect(joined).not.toContain('eyJhbGciOiJIUzI1NiIs');
    expect(joined).not.toContain('super_secret_password');
    expect(joined).not.toContain('sk-1234567890abcdefghij');
    expect(joined).not.toContain('0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(joined).not.toContain('alice@example.com');
    expect(joined).not.toContain('tell me my secret balance');
    expect(res.detectedFlags.daReconstructTimeouts).toBe(1);
    expect(res.detectedFlags.transportDisconnect).toBe(true);
    expect(res.detectedFlags.workerVersion).toBe('0.1.603');
    expect(res.detectedFlags.nextFeeMultiplier).toBe('88.5');
    expect(res.redactions.length).toBeGreaterThanOrEqual(5);
  });

  it('rejects deeply nested untrusted JSON bundles cleanly', async () => {
    let nested = '{"a":1}';
    for (let i = 0; i < 16; i++) nested = `{"x":${nested}}`;
    const res = await importAndReplayBundle(nested);
    expect(res.ok).toBe(false);
  });

  it('exports, replays offline, detects tampering, and recomputes spoofed conclusions', async () => {
    const inv = SYNTHETIC_SCENARIOS.find((s) => s.id === 'stranded_expired_open')!.build();
    const ledger = computeFinancialLedger(inv);
    const diag = runDiagnosticEngine(inv, ledger);
    const bundle = await createEvidenceBundle(inv, ledger, diag, '2026-12-26T10:00:00.000Z');

    // Clean replay
    const clean = await importAndReplayBundle(JSON.stringify(bundle));
    expect(clean.ok).toBe(true);
    if (!clean.ok) return;
    expect(clean.checksumVerified).toBe(true);
    expect(clean.conclusionMismatch).toBe(false);
    expect(clean.diagnostics.primaryFindingRuleId).toBe(diag.primaryFindingRuleId);

    // Tampered conclusion + altered field
    const tampered = structuredClone(bundle);
    tampered.bundle.diagnostics.primaryFindingRuleId = 'DIAG-SETTLE-001';
    tampered.bundle.title = 'ALTERED TITLE';
    const replayedTampered = await importAndReplayBundle(JSON.stringify(tampered));
    expect(replayedTampered.ok).toBe(true);
    if (!replayedTampered.ok) return;
    expect(replayedTampered.checksumVerified).toBe(false);
    expect(replayedTampered.conclusionMismatch).toBe(true);
    expect(replayedTampered.diagnostics.primaryFindingRuleId).toBe('DIAG-STRAND-001');
  });

  it('generates sanitized Markdown report masking addresses by default', () => {
    const inv = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const ledger = computeFinancialLedger(inv);
    const diag = runDiagnosticEngine(inv, ledger);
    const md = generateMarkdownReport(inv, ledger, diag);

    expect(md).toContain('[SYNTHETIC DEMO]');
    expect(md).not.toContain('5SynthAgentDemoAddress0000000000000000000000001A');
    expect(md).toContain('5Synth…001A');
    expect(md).toContain('8410000000000000000');
    expect(md).toContain('DIAG-SETTLE-001');
    expect(md).toContain('Offline Reproduction Instructions');
  });
});
