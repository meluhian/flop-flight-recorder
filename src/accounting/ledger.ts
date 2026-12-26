import { FLOP_TESTNET, VERIFIED_RUNTIMES } from '../protocol/constants.ts';
import { parseRawBigInt } from '../protocol/identifiers.ts';
import {
  isChannelFinalizedAtAnchor,
  isRecordFinalizedAtAnchor,
} from '../evidence/normalizer.ts';
import type { NormalizedInvestigation } from '../evidence/types.ts';

export type AccountingStatus = 'VERIFIED_EXACT' | 'PARTIAL' | 'INCOMPLETE' | 'CONFLICTING';

export type RefundVerificationState =
  | 'confirmed_positive'
  | 'confirmed_partial'
  | 'confirmed_zero_event'
  | 'pending'
  | 'conflicting'
  | 'unknown'
  | 'not_applicable';

export interface FinancialLedger {
  /** Exact BigInt accounting values (null = UNKNOWN, NEVER coerced to 0n). */
  initialEscrowRaw: bigint | null;
  remainingLockedEscrowRaw: bigint | null;
  actualTxFeesPaidRaw: bigint | null;
  actualTxTipsRaw: bigint | null;
  estimatedTxFeesRaw: bigint | null;
  feeReservesRaw: bigint | null;
  minerPaymentsRaw: bigint | null;
  validatorFeeAccruedRaw: bigint | null;
  auditFeeEarmarkedRaw: bigint | null;
  burnedRaw: bigint | null;
  /** Verified eligible settled spend (minerPaid + validatorFee + auditFee, excluding burned). */
  eligibleSettledSpendRaw: bigint | null;
  confirmedRefundsRaw: bigint | null;
  /** Unreconciled difference (initialEscrow - confirmedOutflows) — NOT assumed locked escrow. */
  unreconciledDifferenceRaw: bigint | null;
  refundState: RefundVerificationState;
  verifiedGnRaw: bigint | null;
  turnCountRaw: bigint | null;
  agentVouchersRaw: bigint | null;
  minerInferenceVouchersRaw: bigint | null;
  otherVouchersRaw: bigint | null;
  /** Voucher events seen in same tx whose session attribution could not be verified. */
  unattributedVouchersRaw: bigint | null;
  /** Count of ambiguous-identity records excluded from sums to avoid double-counting. */
  ambiguousExcludedCount: number;
  /** Count of chain records excluded because they exceed/conflict with anchor or are unfinalized. */
  excludedBeyondAnchorCount: number;

  /** Historical voucher rule evaluation at the relevant settlement runtime. */
  voucherRuleApplied: {
    settlementSpecVersion: number | null;
    settlementRuntimeKnown: boolean;
    settlementSpecSource: 'settled_event' | 'status_parent_block' | 'unknown';
    tariffCapActive: boolean | null;
    selfDealingDetected: boolean | null;
    campaignActive: boolean | null;
    campaignEligibilityBasis: 'explicit_override' | 'on_chain_issued' | 'timestamp_only_unverified' | 'unknown';
    turnAddonStatus: 'applied' | 'missing_turn_count_excluded' | 'not_applicable' | 'unknown';
    tariffBoundKind:
      | 'complete_upper_bound'
      | 'partial_lower_bound_missing_turns'
      | 'zero_ineligible'
      | 'not_applicable'
      | 'unknown';
    /** Inferred calculation only — never substituted for ledger.Issued. */
    expectedAgentTariffCapRaw: bigint | null;
    expectedMinerTariffCapRaw: bigint | null;
    ruleCitation: string;
  };

  /**
   * Escrow conservation check ONLY computed when finalized terminal state AND all required
   * escrow outflow components are authoritatively present. Never forced to balance.
   */
  escrowBalanceCheck: {
    applicable: boolean;
    distributedTotalRaw: bigint | null;
    differenceRaw: bigint | null;
    balanced: boolean | null;
    note: string;
  };

  status: AccountingStatus;
  partialReasons: string[];
  notes: string[];
}

export interface SerializableFinancialLedger {
  initialEscrowRaw: string | null;
  remainingLockedEscrowRaw: string | null;
  actualTxFeesPaidRaw: string | null;
  actualTxTipsRaw: string | null;
  estimatedTxFeesRaw: string | null;
  feeReservesRaw: string | null;
  minerPaymentsRaw: string | null;
  validatorFeeAccruedRaw: string | null;
  auditFeeEarmarkedRaw: string | null;
  burnedRaw: string | null;
  eligibleSettledSpendRaw: string | null;
  confirmedRefundsRaw: string | null;
  unreconciledDifferenceRaw: string | null;
  refundState: RefundVerificationState;
  verifiedGnRaw: string | null;
  turnCountRaw: string | null;
  agentVouchersRaw: string | null;
  minerInferenceVouchersRaw: string | null;
  otherVouchersRaw: string | null;
  unattributedVouchersRaw: string | null;
  ambiguousExcludedCount: number;
  excludedBeyondAnchorCount: number;
  voucherRuleApplied: {
    settlementSpecVersion: number | null;
    settlementRuntimeKnown: boolean;
    settlementSpecSource: 'settled_event' | 'status_parent_block' | 'unknown';
    tariffCapActive: boolean | null;
    selfDealingDetected: boolean | null;
    campaignActive: boolean | null;
    campaignEligibilityBasis: 'explicit_override' | 'on_chain_issued' | 'timestamp_only_unverified' | 'unknown';
    turnAddonStatus: 'applied' | 'missing_turn_count_excluded' | 'not_applicable' | 'unknown';
    tariffBoundKind:
      | 'complete_upper_bound'
      | 'partial_lower_bound_missing_turns'
      | 'zero_ineligible'
      | 'not_applicable'
      | 'unknown';
    expectedAgentTariffCapRaw: string | null;
    expectedMinerTariffCapRaw: string | null;
    ruleCitation: string;
  };
  escrowBalanceCheck: {
    applicable: boolean;
    distributedTotalRaw: string | null;
    differenceRaw: string | null;
    balanced: boolean | null;
    note: string;
  };
  status: AccountingStatus;
  partialReasons: string[];
  notes: string[];
}

function sumBigInts(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0n);
}

/**
 * Computes an exact, BigInt-only financial reconciliation ledger from a normalized investigation.
 * - Strictly enforces finalized-anchor consistency: excludes events beyond anchor or unfinalized.
 * - Never treats a bare snapshot `refundedRaw = "0"` as a confirmed refund.
 * - Never assumes opening timestamp alone proves voucher campaign eligibility.
 * - Clearly labels partial tariff calculations when spot turn count is missing.
 */
export function computeFinancialLedger(inv: NormalizedInvestigation): FinancialLedger {
  const ch = inv.channel;
  const relevantEvidence = inv.evidence.filter((e) => !e.unrelatedToTarget);
  const channelSnapshotBeyondAnchor =
    Boolean(inv.channelBeyondAnchor) ||
    (ch !== null &&
      inv.anchor.finalizedBlockNumber !== null &&
      ((ch.openedBlock !== null && ch.openedBlock > inv.anchor.finalizedBlockNumber) ||
        (ch.statusBlockNumber !== null && ch.statusBlockNumber > inv.anchor.finalizedBlockNumber)));
  const channelFinalityVerified =
    !channelSnapshotBeyondAnchor && isChannelFinalizedAtAnchor(ch, inv.anchor, inv.conflicts);
  const hasCriticalConflict = inv.conflicts.some((c) => c.severity === 'critical');

  // Snapshot-derived financial amounts are UNKNOWN when the channel snapshot lies beyond the finalized anchor
  const initialEscrowRaw =
    channelSnapshotBeyondAnchor || !channelFinalityVerified ? null : parseRawBigInt(ch?.escrowRaw);
  const minerPaymentsFromCh =
    channelSnapshotBeyondAnchor || !channelFinalityVerified ? null : parseRawBigInt(ch?.minerPaidRaw);
  const burnedFromCh =
    channelSnapshotBeyondAnchor || !channelFinalityVerified ? null : parseRawBigInt(ch?.burnedRaw);
  const refundedFromCh =
    channelSnapshotBeyondAnchor || !channelFinalityVerified ? null : parseRawBigInt(ch?.refundedRaw);
  const aggregateGnFromCh =
    channelSnapshotBeyondAnchor || !channelFinalityVerified ? null : parseRawBigInt(ch?.aggregateGnRaw);

  const txFees: bigint[] = [];
  const txTips: bigint[] = [];
  const validatorFees: bigint[] = [];
  const auditFees: bigint[] = [];
  const agentVouchers: bigint[] = [];
  const minerVouchers: bigint[] = [];
  const otherVouchers: bigint[] = [];
  const unattributedVouchers: bigint[] = [];
  let ambiguousExcludedCount = 0;
  let excludedBeyondAnchorCount = 0;

  let minerPaidFromEvent: bigint | null = null;
  let burnedFromEvent: bigint | null = null;
  let refundFromEvent: bigint | null = null;
  let gnFromEvent: bigint | null = null;
  let settlementSpecVersion: number | null = null;
  let settlementSpecSource: FinancialLedger['voucherRuleApplied']['settlementSpecSource'] = 'unknown';
  let settledEventFinalized = false;
  let refundEventFinalized = false;
  let turnsFromEvent: bigint | null = null;

  for (const e of relevantEvidence) {
    if (e.provenance === 'imported_log' || e.provenance === 'derived_conclusion') {
      continue;
    }

    // Never double-count ambiguous-identity records in financial totals
    if (e.identityAmbiguous) {
      if (
        e.eventName === 'ledger.Issued' ||
        e.eventName === 'transactionPayment.TransactionFeePaid' ||
        e.eventName === 'computeChannel.ValidatorFeeAccrued' ||
        e.eventName === 'computeChannel.AuditFeeEarmarked'
      ) {
        ambiguousExcludedCount++;
      }
      continue;
    }

    // Never include events after the finalized anchor or with conflicting anchor hash
    if (e.beyondAnchor) {
      excludedBeyondAnchorCount++;
      continue;
    }

    // Definitive settlement, refund, fee-split, and voucher sums require finalized-at-anchor records
    const anchorCheck = isRecordFinalizedAtAnchor(e, inv.anchor);
    const isTerminalOrVoucherEvent =
      e.eventName === 'computeChannel.Settled' ||
      e.eventName === 'computeChannel.TimedOutRefunded' ||
      e.eventName === 'computeChannel.ValidatorFeeAccrued' ||
      e.eventName === 'computeChannel.AuditFeeEarmarked' ||
      e.eventName === 'ledger.Issued';

    if (isTerminalOrVoucherEvent && !anchorCheck.eligible) {
      excludedBeyondAnchorCount++;
      continue;
    }

    if (e.eventName === 'transactionPayment.TransactionFeePaid') {
      if (anchorCheck.eligible || e.provenance === 'synthetic_fixture') {
        const fee = parseRawBigInt(e.fields['actualFee']);
        const tip = parseRawBigInt(e.fields['tip']);
        if (fee !== null) txFees.push(fee);
        if (tip !== null) txTips.push(tip);
      } else {
        excludedBeyondAnchorCount++;
      }
    }

    if (e.eventName === 'computeChannel.ValidatorFeeAccrued') {
      const amt = parseRawBigInt(e.fields['amount']);
      if (amt !== null) validatorFees.push(amt);
    }

    if (e.eventName === 'computeChannel.AuditFeeEarmarked') {
      const amt = parseRawBigInt(e.fields['amount']);
      if (amt !== null) auditFees.push(amt);
    }

    if (e.eventName === 'computeChannel.Settled') {
      settledEventFinalized = true;
      const mp = parseRawBigInt(e.fields['minerPaid']);
      const br = parseRawBigInt(e.fields['burned']);
      const gn = parseRawBigInt(e.fields['aggregateGn']);
      if (mp !== null) minerPaidFromEvent = mp;
      if (br !== null) burnedFromEvent = br;
      if (gn !== null) gnFromEvent = gn;
      if (e.runtimeSpecVersion !== null) {
        settlementSpecVersion = e.runtimeSpecVersion;
        settlementSpecSource = 'settled_event';
      }
    }

    if (e.eventName === 'computeChannel.TimedOutRefunded') {
      refundEventFinalized = true;
      const rf = parseRawBigInt(e.fields['refunded']);
      if (rf !== null) refundFromEvent = rf;
    }

    if (e.eventName === 'computeChannel.ToplocEvidenceSubmitted') {
      const turns = parseRawBigInt(e.fields['turnsCommitted']);
      if (turns !== null) turnsFromEvent = turns;
    }

    if (e.eventName === 'ledger.Issued') {
      const units = parseRawBigInt(e.fields['units']);
      if (units !== null) {
        if (e.attributionVerified === false) {
          unattributedVouchers.push(units);
          continue;
        }
        const instrument = typeof e.fields['instrument'] === 'string' ? e.fields['instrument'] : '';
        if (instrument.toLowerCase() === FLOP_TESTNET.voucherInstruments.agent) {
          agentVouchers.push(units);
        } else if (instrument.toLowerCase() === FLOP_TESTNET.voucherInstruments.minerInferenceFee) {
          minerVouchers.push(units);
        } else {
          otherVouchers.push(units);
        }
      }
    }
  }

  // Only match settlement runtime to a parent execution block matching statusBlockNumber - 1
  if (
    settlementSpecVersion === null &&
    ch?.status?.toLowerCase() === 'settled' &&
    channelFinalityVerified &&
    ch.statusBlockNumber !== null
  ) {
    const parentRef = inv.runtimeRefs.find(
      (r) =>
        r.metadataRole === 'execution_parent_block' &&
        r.executionParentBlockNumber === ch.statusBlockNumber! - 1,
    );
    if (parentRef) {
      settlementSpecVersion = parentRef.specVersion;
      settlementSpecSource = 'status_parent_block';
    }
  }

  const normStatus = ch?.status?.toLowerCase() ?? null;
  const timeoutPathLower = ch?.timeoutPath?.toLowerCase() ?? '';

  // Strict refund verification state (never treat bare refundedRaw="0" as confirmed refund!)
  let refundState: RefundVerificationState = 'not_applicable';
  let confirmedRefundsRaw: bigint | null = null;
  if (normStatus === 'timedout' || refundEventFinalized) {
    const conflictingRefund =
      refundFromEvent !== null && refundedFromCh !== null && refundFromEvent !== refundedFromCh;
    if (conflictingRefund || (hasCriticalConflict && normStatus === 'timedout')) {
      refundState = 'conflicting';
      confirmedRefundsRaw = null;
    } else if (timeoutPathLower === 'refund_pending' && !refundEventFinalized) {
      refundState = 'pending';
      confirmedRefundsRaw = null;
    } else if (refundEventFinalized && refundFromEvent !== null) {
      if (refundFromEvent === 0n) {
        refundState = 'confirmed_zero_event';
        confirmedRefundsRaw = 0n;
      } else if (initialEscrowRaw !== null && refundFromEvent < initialEscrowRaw) {
        refundState = 'confirmed_partial';
        confirmedRefundsRaw = refundFromEvent;
      } else if (initialEscrowRaw !== null && refundFromEvent > initialEscrowRaw) {
        refundState = 'conflicting';
        confirmedRefundsRaw = refundFromEvent;
      } else {
        refundState = 'confirmed_positive';
        confirmedRefundsRaw = refundFromEvent;
      }
    } else if (channelFinalityVerified && refundedFromCh !== null && refundedFromCh > 0n && timeoutPathLower !== 'refund_pending') {
      if (initialEscrowRaw !== null && refundedFromCh < initialEscrowRaw) {
        refundState = 'confirmed_partial';
        confirmedRefundsRaw = refundedFromCh;
      } else if (initialEscrowRaw !== null && refundedFromCh > initialEscrowRaw) {
        refundState = 'conflicting';
        confirmedRefundsRaw = refundedFromCh;
      } else {
        refundState = 'confirmed_positive';
        confirmedRefundsRaw = refundedFromCh;
      }
    } else {
      refundState = 'unknown';
      confirmedRefundsRaw = null;
    }
  }

  // Only populate finalized settlement payout numbers when channel is anchored or event is finalized
  const minerPaymentsRaw =
    settledEventFinalized
      ? (minerPaidFromEvent ?? minerPaymentsFromCh)
      : channelFinalityVerified
        ? minerPaymentsFromCh
        : null;
  const burnedRaw =
    settledEventFinalized
      ? (burnedFromEvent ?? burnedFromCh)
      : channelFinalityVerified
        ? burnedFromCh
        : null;
  const verifiedGnRaw =
    settledEventFinalized
      ? (gnFromEvent ?? (channelFinalityVerified ? aggregateGnFromCh : null))
      : channelFinalityVerified
        ? aggregateGnFromCh
        : null;
  const turnCountRaw = parseRawBigInt(inv.flags.turnCountRaw) ?? turnsFromEvent;

  const actualTxFeesPaidRaw = sumBigInts(txFees);
  const actualTxTipsRaw = sumBigInts(txTips);
  const validatorFeeAccruedRaw = sumBigInts(validatorFees);
  const auditFeeEarmarkedRaw = sumBigInts(auditFees);
  const agentVouchersRaw = sumBigInts(agentVouchers);
  const minerInferenceVouchersRaw = sumBigInts(minerVouchers);
  const otherVouchersRaw = sumBigInts(otherVouchers);
  const unattributedVouchersRaw = sumBigInts(unattributedVouchers);

  const estimatedTxFeesRaw = parseRawBigInt(inv.flags.estimatedFeeRaw);
  const feeReservesRaw = parseRawBigInt(inv.flags.feeReserveRaw);

  // Eligible settled spend strictly sums verified non-burned payouts (never raw initialEscrow)
  const eligibleSettledSpendRaw =
    minerPaymentsRaw !== null && validatorFeeAccruedRaw !== null && auditFeeEarmarkedRaw !== null
      ? minerPaymentsRaw + validatorFeeAccruedRaw + auditFeeEarmarkedRaw
      : null;

  // Remaining locked escrow — NEVER 0n unless finalized full settlement/refund, and NEVER assume unreconciled remainder stays locked!
  let remainingLockedEscrowRaw: bigint | null = null;
  if (normStatus === 'settled' && channelFinalityVerified && settledEventFinalized) {
    remainingLockedEscrowRaw = 0n;
  } else if (
    normStatus === 'timedout' &&
    channelFinalityVerified &&
    refundState === 'confirmed_positive' &&
    initialEscrowRaw !== null &&
    confirmedRefundsRaw !== null &&
    confirmedRefundsRaw === initialEscrowRaw
  ) {
    remainingLockedEscrowRaw = 0n;
  } else if ((normStatus === 'open' || normStatus === 'settling') && channelFinalityVerified) {
    remainingLockedEscrowRaw = initialEscrowRaw;
  }

  // Campaign eligibility: DO NOT assume opening timestamp alone proves eligibility
  const settlementRuntimeKnown =
    settlementSpecVersion !== null && VERIFIED_RUNTIMES.has(settlementSpecVersion);
  const selfDealingDetected = ch?.agent && ch?.miner ? ch.agent === ch.miner : null;
  const hasFinalizedVoucherEvents = agentVouchers.length > 0 || minerVouchers.length > 0;

  let campaignActive: boolean | null = null;
  let campaignEligibilityBasis: FinancialLedger['voucherRuleApplied']['campaignEligibilityBasis'] = 'unknown';
  if (inv.flags.voucherCampaignActiveOverride !== undefined) {
    campaignActive = inv.flags.voucherCampaignActiveOverride;
    campaignEligibilityBasis = 'explicit_override';
  } else if (hasFinalizedVoucherEvents) {
    campaignActive = true;
    campaignEligibilityBasis = 'on_chain_issued';
  } else if (ch?.openedAtMs !== null && ch?.openedAtMs !== undefined) {
    campaignActive = null;
    campaignEligibilityBasis = 'timestamp_only_unverified';
  }

  const tariffCapActive =
    settlementSpecVersion !== null
      ? settlementSpecVersion >= FLOP_TESTNET.voucherTariffActivationSpec
      : null;

  let expectedAgentTariffCapRaw: bigint | null = null;
  let expectedMinerTariffCapRaw: bigint | null = null;
  let turnAddonStatus: FinancialLedger['voucherRuleApplied']['turnAddonStatus'] = 'unknown';
  let tariffBoundKind: FinancialLedger['voucherRuleApplied']['tariffBoundKind'] = 'unknown';
  let ruleCitation =
    normStatus === 'open' || normStatus === 'settling'
      ? 'Not yet settled; voucher tariff rule applies only at finalized settlement runtime.'
      : 'Settlement runtime version unknown; voucher tariff rule cannot be determined.';

  if (settlementSpecVersion !== null) {
    if (campaignActive === null) {
      turnAddonStatus = 'unknown';
      tariffBoundKind = 'unknown';
      ruleCitation =
        campaignEligibilityBasis === 'timestamp_only_unverified'
          ? `Runtime ${settlementSpecVersion} observed, but opening timestamp alone does not prove voucher campaign eligibility (no ledger.Issued event or activation-block confirmation).`
          : `Runtime ${settlementSpecVersion} observed, but voucher campaign eligibility is UNKNOWN.`;
    } else if (campaignActive === false) {
      expectedAgentTariffCapRaw = 0n;
      expectedMinerTariffCapRaw = 0n;
      turnAddonStatus = 'not_applicable';
      tariffBoundKind = 'zero_ineligible';
      ruleCitation = 'Explicitly outside active voucher campaign window; no vouchers earned.';
    } else if (selfDealingDetected === null && ch !== null) {
      turnAddonStatus = 'unknown';
      tariffBoundKind = 'unknown';
      ruleCitation = 'Agent or miner identity missing; cannot rule out self-dealing (0-voucher rule).';
    } else if (selfDealingDetected === true) {
      expectedAgentTariffCapRaw = 0n;
      expectedMinerTariffCapRaw = 0n;
      turnAddonStatus = 'not_applicable';
      tariffBoundKind = 'zero_ineligible';
      ruleCitation = 'Self-dealing channel (agent == miner) mints 0 inference vouchers.';
    } else if (!settlementRuntimeKnown) {
      turnAddonStatus = 'unknown';
      tariffBoundKind = 'unknown';
      ruleCitation = `Settlement runtime ${settlementSpecVersion} is outside the audited registry; inferred caps withheld.`;
    } else if (tariffCapActive === true) {
      if (verifiedGnRaw !== null) {
        let turnAddon = 0n;
        if (ch?.marketKind === 'spot') {
          if (turnCountRaw !== null) {
            turnAddon = turnCountRaw * FLOP_TESTNET.spotTariffRawPerTurn;
            turnAddonStatus = 'applied';
            tariffBoundKind = 'complete_upper_bound';
          } else {
            turnAddonStatus = 'missing_turn_count_excluded';
            tariffBoundKind = 'partial_lower_bound_missing_turns';
          }
        } else {
          turnAddonStatus = 'not_applicable';
          tariffBoundKind = 'complete_upper_bound';
        }
        const tariff = verifiedGnRaw * FLOP_TESTNET.voucherTariffRawPerGn + turnAddon;
        if (eligibleSettledSpendRaw !== null) {
          expectedAgentTariffCapRaw = eligibleSettledSpendRaw < tariff ? eligibleSettledSpendRaw : tariff;
        }
        if (minerPaymentsRaw !== null) {
          const minerTariffShare =
            (tariff * FLOP_TESTNET.spotSplitBps.miner + (FLOP_TESTNET.spotSplitBps.total - 1n)) /
            FLOP_TESTNET.spotSplitBps.total;
          expectedMinerTariffCapRaw = minerPaymentsRaw < minerTariffShare ? minerPaymentsRaw : minerTariffShare;
        }
      }
      ruleCitation =
        turnAddonStatus === 'missing_turn_count_excluded'
          ? `Runtime ${settlementSpecVersion} (>= 1014057): partial tariff = 0.00000002 FLOP × verified G_n ONLY (incomplete — excludes unknown spot turn-count addon of 10^-18 FLOP/turn).`
          : `Runtime ${settlementSpecVersion} (>= 1014057): tariff = 0.00000002 FLOP × verified G_n (+10^-18 FLOP/turn on spot).`;
    } else {
      turnAddonStatus = 'not_applicable';
      tariffBoundKind = 'complete_upper_bound';
      if (eligibleSettledSpendRaw !== null) {
        expectedAgentTariffCapRaw = eligibleSettledSpendRaw;
      }
      if (minerPaymentsRaw !== null) {
        expectedMinerTariffCapRaw = minerPaymentsRaw;
      }
      ruleCitation = `Runtime ${settlementSpecVersion} (< 1014057): pre-tariff regime (minted before tariff cap activation).`;
    }
  }

  const partialReasons: string[] = [];
  const notes: string[] = [
    'Protocol rule (docs.flop.network): spot split 85% miner / 15% validator share (D-0545); voucher tariff cap 0.00000002 FLOP × verified G_n (+10^-18 FLOP/turn on spot) from runtime 1014057.',
    'Observed transaction distribution (runtime 1014058 sample): 85% minerPaid + 14% ValidatorFeeAccrued + 1% AuditFeeEarmarked. Hardcoded assumptions are never substituted for missing event amounts.',
    'Inferred calculations (expected tariff bounds) use verified eligible settled spend only and are NEVER substituted for actual ledger.Issued voucher events.',
    'Transaction fees (TransactionFeePaid) are charged to the signer free balance and are NEVER deducted from channel escrow.',
  ];
  if (ambiguousExcludedCount > 0) {
    partialReasons.push(`${ambiguousExcludedCount} ambiguous-identity event record(s) excluded from sums to prevent double-counting.`);
  }
  if (excludedBeyondAnchorCount > 0) {
    partialReasons.push(`${excludedBeyondAnchorCount} event record(s) excluded because they exceed/conflict with the finalized investigation anchor or are unfinalized.`);
  }
  if (unattributedVouchersRaw !== null) {
    partialReasons.push('One or more ledger.Issued events could not be attributed unambiguously to this channel and are reported separately.');
  }
  if (channelSnapshotBeyondAnchor) {
    const bits: string[] = [];
    if (ch?.openedBlock !== null && ch?.openedBlock !== undefined && inv.anchor.finalizedBlockNumber !== null && ch.openedBlock > inv.anchor.finalizedBlockNumber) {
      bits.push(`openedBlock #${ch.openedBlock.toLocaleString('en-US')}`);
    }
    if (ch?.statusBlockNumber !== null && ch?.statusBlockNumber !== undefined && inv.anchor.finalizedBlockNumber !== null && ch.statusBlockNumber > inv.anchor.finalizedBlockNumber) {
      bits.push(`statusBlockNumber #${ch.statusBlockNumber.toLocaleString('en-US')}`);
    }
    partialReasons.push(
      `Channel snapshot (${bits.join(' / ') || 'future state'}) exceeds investigation finalized anchor (#${inv.anchor.finalizedBlockNumber?.toLocaleString('en-US') ?? 'UNKNOWN'}); snapshot-derived financial amounts are reported as UNKNOWN.`,
    );
  }

  let escrowBalanceCheck: FinancialLedger['escrowBalanceCheck'] = {
    applicable: false,
    distributedTotalRaw: null,
    differenceRaw: null,
    balanced: null,
    note: 'Not applicable until finalized terminal settlement or confirmed refund state is verified.',
  };

  if (normStatus === 'settled' && channelFinalityVerified && settledEventFinalized && initialEscrowRaw !== null) {
    if (minerPaymentsRaw !== null && validatorFeeAccruedRaw !== null && auditFeeEarmarkedRaw !== null && burnedRaw !== null) {
      const distributed = minerPaymentsRaw + validatorFeeAccruedRaw + auditFeeEarmarkedRaw + burnedRaw;
      const diff = initialEscrowRaw - distributed;
      escrowBalanceCheck = {
        applicable: true,
        distributedTotalRaw: distributed,
        differenceRaw: diff,
        balanced: diff === 0n,
        note:
          diff === 0n
            ? 'Escrow exactly equals minerPaid + ValidatorFeeAccrued + AuditFeeEarmarked + burned.'
            : `Reconciliation discrepancy detected (${diff.toString()} raw units). Check for missing fee/refund events or runtime rule changes.`,
      };
    } else {
      if (validatorFeeAccruedRaw === null) partialReasons.push('ValidatorFeeAccrued event missing.');
      if (auditFeeEarmarkedRaw === null) partialReasons.push('AuditFeeEarmarked event missing.');
      if (minerPaymentsRaw === null) partialReasons.push('minerPaid amount missing.');
      if (burnedRaw === null) partialReasons.push('burned amount missing.');
      escrowBalanceCheck = {
        applicable: false,
        distributedTotalRaw: null,
        differenceRaw: null,
        balanced: null,
        note: 'Partial settlement evidence: missing fee/burn components, so balance check is withheld (never forced to balance).',
      };
    }
  } else if (
    normStatus === 'timedout' &&
    channelFinalityVerified &&
    (refundState === 'confirmed_positive' ||
      refundState === 'confirmed_partial' ||
      refundState === 'confirmed_zero_event') &&
    initialEscrowRaw !== null &&
    confirmedRefundsRaw !== null
  ) {
    const diff = initialEscrowRaw - confirmedRefundsRaw;
    escrowBalanceCheck = {
      applicable: true,
      distributedTotalRaw: confirmedRefundsRaw,
      differenceRaw: diff,
      balanced: diff === 0n,
      note:
        diff === 0n
          ? 'Confirmed timeout refund exactly returns initial escrow.'
          : refundState === 'confirmed_zero_event'
            ? `Authoritative TimedOutRefunded event reported 0 refund against ${initialEscrowRaw.toString()} raw escrow; unreconciled difference of ${diff.toString()} raw units is NOT assumed locked without authoritative evidence.`
            : `Partial refund confirmed: ${confirmedRefundsRaw.toString()} raw units returned; unreconciled difference of ${diff.toString()} raw units (remaining locked escrow is UNKNOWN — not assumed locked without authoritative evidence).`,
    };
    if (refundState === 'confirmed_partial') {
      partialReasons.push(
        'Partial refund confirmed: unreconciled difference is NOT assumed to remain locked without authoritative evidence.',
      );
    }
  } else if (refundState === 'pending') {
    partialReasons.push('Timeout observed with refund_pending; no finalized refund event yet.');
  } else if (refundState === 'conflicting') {
    partialReasons.push('Conflicting refund amounts reported between snapshot and event.');
  } else if (normStatus === 'timedout' && refundState === 'unknown') {
    partialReasons.push('Timeout observed without confirmed refund event (bare zero amount is NOT proof of refund).');
  }

  const unreconciledDifferenceRaw =
    escrowBalanceCheck.applicable && escrowBalanceCheck.differenceRaw !== null
      ? escrowBalanceCheck.differenceRaw
      : null;

  if (actualTxFeesPaidRaw === null && relevantEvidence.length > 0) {
    partialReasons.push('TransactionFeePaid event(s) not present in captured evidence.');
  }
  if (normStatus === 'settled' && agentVouchersRaw === null && minerInferenceVouchersRaw === null) {
    partialReasons.push('ledger.Issued voucher events not present in captured finalized evidence.');
  }
  if (normStatus === 'settled' && (!channelFinalityVerified || !settledEventFinalized)) {
    partialReasons.push('Settlement observation is unfinalized, beyond the anchor, or lacks finalized Settled event.');
  }
  if (ch === null && initialEscrowRaw === null) {
    partialReasons.push('No channel snapshot available (e.g., opening failed or block-only inspection).');
  }

  let status: AccountingStatus = 'INCOMPLETE';
  if (escrowBalanceCheck.balanced === false || hasCriticalConflict || refundState === 'conflicting') {
    status = 'CONFLICTING';
  } else if (escrowBalanceCheck.balanced === true && partialReasons.length === 0) {
    status = 'VERIFIED_EXACT';
  } else if (
    initialEscrowRaw !== null ||
    actualTxFeesPaidRaw !== null ||
    minerPaymentsRaw !== null ||
    confirmedRefundsRaw !== null
  ) {
    status = 'PARTIAL';
  }

  return {
    initialEscrowRaw,
    remainingLockedEscrowRaw,
    actualTxFeesPaidRaw,
    actualTxTipsRaw,
    estimatedTxFeesRaw,
    feeReservesRaw,
    minerPaymentsRaw,
    validatorFeeAccruedRaw,
    auditFeeEarmarkedRaw,
    burnedRaw,
    eligibleSettledSpendRaw,
    confirmedRefundsRaw,
    unreconciledDifferenceRaw,
    refundState,
    verifiedGnRaw,
    turnCountRaw,
    agentVouchersRaw,
    minerInferenceVouchersRaw,
    otherVouchersRaw,
    unattributedVouchersRaw,
    ambiguousExcludedCount,
    excludedBeyondAnchorCount,
    voucherRuleApplied: {
      settlementSpecVersion,
      settlementRuntimeKnown,
      settlementSpecSource,
      tariffCapActive,
      selfDealingDetected,
      campaignActive,
      campaignEligibilityBasis,
      turnAddonStatus,
      tariffBoundKind,
      expectedAgentTariffCapRaw,
      expectedMinerTariffCapRaw,
      ruleCitation,
    },
    escrowBalanceCheck,
    status,
    partialReasons,
    notes,
  };
}

function bigOrNull(v: bigint | null): string | null {
  return v === null ? null : v.toString();
}

export function serializeLedger(ledger: FinancialLedger): SerializableFinancialLedger {
  return {
    initialEscrowRaw: bigOrNull(ledger.initialEscrowRaw),
    remainingLockedEscrowRaw: bigOrNull(ledger.remainingLockedEscrowRaw),
    actualTxFeesPaidRaw: bigOrNull(ledger.actualTxFeesPaidRaw),
    actualTxTipsRaw: bigOrNull(ledger.actualTxTipsRaw),
    estimatedTxFeesRaw: bigOrNull(ledger.estimatedTxFeesRaw),
    feeReservesRaw: bigOrNull(ledger.feeReservesRaw),
    minerPaymentsRaw: bigOrNull(ledger.minerPaymentsRaw),
    validatorFeeAccruedRaw: bigOrNull(ledger.validatorFeeAccruedRaw),
    auditFeeEarmarkedRaw: bigOrNull(ledger.auditFeeEarmarkedRaw),
    burnedRaw: bigOrNull(ledger.burnedRaw),
    eligibleSettledSpendRaw: bigOrNull(ledger.eligibleSettledSpendRaw),
    confirmedRefundsRaw: bigOrNull(ledger.confirmedRefundsRaw),
    unreconciledDifferenceRaw: bigOrNull(ledger.unreconciledDifferenceRaw),
    refundState: ledger.refundState,
    verifiedGnRaw: bigOrNull(ledger.verifiedGnRaw),
    turnCountRaw: bigOrNull(ledger.turnCountRaw),
    agentVouchersRaw: bigOrNull(ledger.agentVouchersRaw),
    minerInferenceVouchersRaw: bigOrNull(ledger.minerInferenceVouchersRaw),
    otherVouchersRaw: bigOrNull(ledger.otherVouchersRaw),
    unattributedVouchersRaw: bigOrNull(ledger.unattributedVouchersRaw),
    ambiguousExcludedCount: ledger.ambiguousExcludedCount,
    excludedBeyondAnchorCount: ledger.excludedBeyondAnchorCount,
    voucherRuleApplied: {
      ...ledger.voucherRuleApplied,
      expectedAgentTariffCapRaw: bigOrNull(ledger.voucherRuleApplied.expectedAgentTariffCapRaw),
      expectedMinerTariffCapRaw: bigOrNull(ledger.voucherRuleApplied.expectedMinerTariffCapRaw),
    },
    escrowBalanceCheck: {
      ...ledger.escrowBalanceCheck,
      distributedTotalRaw: bigOrNull(ledger.escrowBalanceCheck.distributedTotalRaw),
      differenceRaw: bigOrNull(ledger.escrowBalanceCheck.differenceRaw),
    },
    status: ledger.status,
    partialReasons: [...ledger.partialReasons],
    notes: [...ledger.notes],
  };
}
