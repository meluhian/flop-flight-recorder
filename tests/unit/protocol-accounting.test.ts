import { describe, expect, it } from 'vitest';
import { computeFinancialLedger } from '../../src/accounting/ledger.ts';
import { normalizeInvestigation } from '../../src/evidence/normalizer.ts';
import { SYNTHETIC_SCENARIOS } from '../../src/fixtures/scenarios.ts';
import { FLOP_TESTNET } from '../../src/protocol/constants.ts';
import {
  formatFlop,
  maskAddress,
  parseLookupQuery,
  parseRawBigInt,
} from '../../src/protocol/identifiers.ts';

describe('Identifier parsing & formatting', () => {
  const validHex = '0x' + 'ab'.repeat(32);

  it('classifies raw hex32 as ambiguous in auto mode and specific when hinted', () => {
    expect(parseLookupQuery(validHex, 'auto').kind).toBe('hex32_ambiguous');
    expect(parseLookupQuery(validHex, 'channel_id')).toEqual({
      kind: 'channel_id',
      channelId: validHex,
      raw: validHex,
    });
    expect(parseLookupQuery(validHex, 'tx_hash')).toEqual({
      kind: 'tx_hash',
      txHash: validHex,
      raw: validHex,
    });
  });

  it('parses block number + extrinsic index and block hash + extrinsic index', () => {
    expect(parseLookupQuery('#2,013,231:176')).toEqual({
      kind: 'block_extrinsic',
      blockNumber: 2_013_231,
      extrinsicIndex: 176,
      raw: '#2,013,231:176',
    });
    expect(parseLookupQuery(`${validHex}/4`)).toEqual({
      kind: 'block_hash_extrinsic',
      blockHash: validHex,
      extrinsicIndex: 4,
      raw: `${validHex}/4`,
    });
  });

  it('rejects malformed identifiers cleanly', () => {
    expect(parseLookupQuery('').kind).toBe('invalid');
    expect(parseLookupQuery('0x1234').kind).toBe('invalid');
    expect(parseLookupQuery('not-an-id').kind).toBe('invalid');
  });

  it('parses huge integers and comma-formatted integers into exact BigInt', () => {
    expect(parseRawBigInt('9935468319418124351')).toBe(9935468319418124351n);
    expect(parseRawBigInt('7,148,500,000,000,000,000')).toBe(7148500000000000000n);
    expect(parseRawBigInt('12.34')).toBeNull();
    expect(parseRawBigInt('-1')).toBeNull();
    expect(parseRawBigInt(-1, true)).toBe(-1n);
    expect(parseRawBigInt(Number.MAX_SAFE_INTEGER + 10)).toBeNull();
  });

  it('formats 18-decimal FLOP amounts accurately and masks addresses', () => {
    expect(formatFlop(null)).toBe('UNKNOWN');
    expect(formatFlop(7148500000000000000n)).toBe('7.1485');
    expect(formatFlop(1n)).toBe('<0.000001');
    expect(formatFlop(13357240000000001n, 18)).toBe('0.013357240000000001');
    expect(maskAddress('5SynthAgentDemoAddress0000000000000000000000001A')).toBe('5Synth…001A');
  });
});

describe('Financial ledger reconciliation', () => {
  it('verifies exact 85/14/1 conservation and tariff-capped vouchers on settled demo', () => {
    const settled = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const ledger = computeFinancialLedger(settled);

    expect(ledger.status).toBe('VERIFIED_EXACT');
    expect(ledger.initialEscrowRaw).toBe(8410000000000000000n);
    expect(ledger.remainingLockedEscrowRaw).toBe(0n);
    expect(ledger.minerPaymentsRaw).toBe(7148500000000000000n);
    expect(ledger.validatorFeeAccruedRaw).toBe(1177400000000000000n);
    expect(ledger.auditFeeEarmarkedRaw).toBe(84100000000000000n);
    expect(ledger.escrowBalanceCheck.balanced).toBe(true);
    expect(ledger.escrowBalanceCheck.differenceRaw).toBe(0n);
    // Fees paid separately from signer balance (open 0.031 + settle 2.300192447835)
    expect(ledger.actualTxFeesPaidRaw).toBe(2331192447835000000n);
    // Vouchers capped by verified G_n tariff, NOT equal to 8.41 FLOP escrow
    expect(ledger.agentVouchersRaw).toBe(13357240000000001n);
    expect(ledger.minerInferenceVouchersRaw).toBe(11353654000000001n);
    expect(ledger.voucherRuleApplied.tariffCapActive).toBe(true);
  });

  it('distinguishes pre-1014057 vs post-1014057 voucher tariff rules', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const preTariff = normalizeInvestigation({
      ...base,
      evidence: base.evidence.map((e) =>
        e.eventName === 'computeChannel.Settled' ? { ...e, runtimeSpecVersion: 1014049 } : e,
      ),
    });
    const preLedger = computeFinancialLedger(preTariff);
    expect(preLedger.voucherRuleApplied.tariffCapActive).toBe(false);
    expect(preLedger.voucherRuleApplied.expectedAgentTariffCapRaw).toBe(8410000000000000000n);
  });

  it('sets expected inference vouchers to 0 for self-dealing channels', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const selfDeal = normalizeInvestigation({
      ...base,
      channel: { ...base.channel!, miner: base.channel!.agent },
    });
    const ledger = computeFinancialLedger(selfDeal);
    expect(ledger.voucherRuleApplied.selfDealingDetected).toBe(true);
    expect(ledger.voucherRuleApplied.expectedAgentTariffCapRaw).toBe(0n);
    expect(ledger.voucherRuleApplied.expectedMinerTariffCapRaw).toBe(0n);
  });

  it('never forces incomplete settlement evidence to balance', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const partial = normalizeInvestigation({
      ...base,
      evidence: base.evidence.filter((e) => e.eventName !== 'computeChannel.ValidatorFeeAccrued'),
    });
    const ledger = computeFinancialLedger(partial);
    expect(ledger.status).toBe('PARTIAL');
    expect(ledger.escrowBalanceCheck.applicable).toBe(false);
    expect(ledger.escrowBalanceCheck.balanced).toBeNull();
    expect(ledger.validatorFeeAccruedRaw).toBeNull();
  });

  it('tracks failed open fees without locking escrow', () => {
    const failed = SYNTHETIC_SCENARIOS.find((s) => s.id === 'failed_open_fee_charged')!.build();
    const ledger = computeFinancialLedger(failed);
    expect(ledger.initialEscrowRaw).toBeNull();
    expect(ledger.remainingLockedEscrowRaw).toBeNull();
    expect(ledger.actualTxFeesPaidRaw).toBe(1542000000000000000n);
    expect(ledger.minerPaymentsRaw).toBeNull();
    expect(ledger.status).toBe('PARTIAL');
  });

  it('verifies exact refund conservation on timeout refund scenario', () => {
    const refund = SYNTHETIC_SCENARIOS.find((s) => s.id === 'timeout_refund_verified')!.build();
    const ledger = computeFinancialLedger(refund);
    expect(ledger.escrowBalanceCheck.balanced).toBe(true);
    expect(ledger.confirmedRefundsRaw).toBe(1671000000000000000n);
    expect(ledger.remainingLockedEscrowRaw).toBe(0n);
    expect(ledger.minerPaymentsRaw).toBeNull();
  });

  it('excludes unrelated same-block events from ledger accounting', () => {
    const base = SYNTHETIC_SCENARIOS.find((s) => s.id === 'settled_normal')!.build();
    const withNoise = normalizeInvestigation({
      ...base,
      evidence: [
        ...base.evidence,
        {
          id: 'ev-noise-fee',
          stage: 'unrelated',
          title: 'transactionPayment.TransactionFeePaid (other user)',
          summary: 'Unrelated tx fee in same block.',
          provenance: 'synthetic_fixture',
          source: 'Synthetic',
          blockNumber: 2_010_460,
          blockHash: '0xd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4',
          timestampMs: Date.now(),
          extrinsicIndex: 99,
          eventIndex: 1,
          extrinsicHash: null,
          runtimeSpecVersion: 1014058,
          executionMetadataVerified: true,
          observationHead: 'finalized',
          section: 'transactionPayment',
          method: 'transfer',
          eventName: 'transactionPayment.TransactionFeePaid',
          success: true,
          unrelatedToTarget: true,
          fields: { actualFee: '999000000000000000000', tip: '0' },
        },
        {
          id: 'ev-noise-voucher',
          stage: 'unrelated',
          title: 'ledger.Issued (other user)',
          summary: 'Unrelated voucher event.',
          provenance: 'synthetic_fixture',
          source: 'Synthetic',
          blockNumber: 2_010_460,
          blockHash: '0xd4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4',
          timestampMs: Date.now(),
          extrinsicIndex: 99,
          eventIndex: 2,
          extrinsicHash: null,
          runtimeSpecVersion: 1014058,
          executionMetadataVerified: true,
          observationHead: 'finalized',
          section: 'ledger',
          method: 'settle',
          eventName: 'ledger.Issued',
          success: true,
          unrelatedToTarget: true,
          fields: { instrument: FLOP_TESTNET.voucherInstruments.agent, units: '555000000000000000000' },
        },
      ],
    });
    const ledger = computeFinancialLedger(withNoise);
    expect(ledger.actualTxFeesPaidRaw).toBe(2331192447835000000n);
    expect(ledger.agentVouchersRaw).toBe(13357240000000001n);
  });
});
