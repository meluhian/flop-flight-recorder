import {
  AUTHORITATIVE_LINKS,
  DIAGNOSTIC_ENGINE_VERSION,
  FLOP_TESTNET,
  VERIFIED_RUNTIMES,
} from '../protocol/constants.ts';
import { parseRawBigInt } from '../protocol/identifiers.ts';
import {
  isChannelFinalizedAtAnchor,
  isRecordFinalizedAtAnchor,
} from '../evidence/normalizer.ts';
import type { FinancialLedger } from '../accounting/ledger.ts';
import type { EvidenceRecord, NormalizedInvestigation } from '../evidence/types.ts';
import type {
  DiagnosticFinding,
  DiagnosticReport,
  MultiDimensionalClassification,
} from './types.ts';

function idsOf(records: EvidenceRecord[]): string[] {
  return records.map((r) => r.id);
}

/**
 * Standalone, pure, deterministic diagnostic engine (v1.3.0).
 * - Uses shared `isRecordFinalizedAtAnchor` / `isChannelFinalizedAtAnchor` checks so
 *   events newer than the investigation anchor (or individual best-head events) are NEVER
 *   treated as finalized evidence.
 * - Uses `ledger.refundState` strictly so bare `refundedRaw="0"` never confirms a refund.
 */
export function runDiagnosticEngine(
  inv: NormalizedInvestigation,
  ledger: FinancialLedger,
): DiagnosticReport {
  const findings: DiagnosticFinding[] = [];
  const relevant = inv.evidence.filter((e) => !e.unrelatedToTarget);
  const ch = inv.channel;
  const anchorBlock = inv.anchor.finalizedBlockNumber;

  const channelFinalityVerified = isChannelFinalizedAtAnchor(ch, inv.anchor, inv.conflicts);
  const finalizedEvents = relevant.filter(
    (e) => !e.beyondAnchor && !e.identityAmbiguous && isRecordFinalizedAtAnchor(e, inv.anchor).eligible,
  );
  const beyondAnchorEvents = relevant.filter((e) => e.beyondAnchor);

  const openEvents = relevant.filter(
    (e) =>
      e.eventName === 'computeChannel.ChannelOpened' ||
      e.method === 'openChannelWithProfiledOffer' ||
      e.method === 'forceOpen' ||
      e.stage === 'open',
  );
  const failedOpenEvents = openEvents.filter((e) => e.success === false);
  const evidenceRegEvents = finalizedEvents.filter(
    (e) => e.eventName === 'computeChannel.SessionEvidenceRegistered',
  );
  const toplocEvents = finalizedEvents.filter(
    (e) => e.eventName === 'computeChannel.ToplocEvidenceSubmitted',
  );
  const settlementPostedEvents = finalizedEvents.filter(
    (e) => e.eventName === 'computeChannel.SettlementPosted',
  );
  const settledEvents = finalizedEvents.filter((e) => e.eventName === 'computeChannel.Settled');
  const refundEvents = finalizedEvents.filter(
    (e) => e.eventName === 'computeChannel.TimedOutRefunded',
  );
  const feePaidEvents = relevant.filter(
    (e) => e.eventName === 'transactionPayment.TransactionFeePaid' && !e.beyondAnchor,
  );
  const ledgerIssuedEvents = finalizedEvents.filter(
    (e) => e.eventName === 'ledger.Issued' && e.attributionVerified !== false,
  );
  const daFailEvents = relevant.filter(
    (e) =>
      e.provenance === 'imported_log' &&
      e.stage === 'evidence_registration' &&
      e.success === false,
  );
  const transportEvents = relevant.filter(
    (e) =>
      e.provenance === 'imported_log' &&
      (e.summary.toLowerCase().includes('websocket is not connected') ||
        e.summary.toLowerCase().includes('econnreset')),
  );
  const repairEvents = relevant.filter((e) => e.stage === 'repair_or_recovery');

  // ── Rule DIAG-NET-001: Genesis mismatch / network reset ─────────────────────
  if (inv.anchor.genesisMatches === false) {
    findings.push({
      ruleId: 'DIAG-NET-001',
      ruleVersion: '1.1.0',
      category: 'data_integrity',
      severity: 'critical',
      title: 'Genesis hash mismatch — incompatible network or chain reset',
      confidence: 'CONFIRMED',
      observedCondition: `Observed genesis ${inv.anchor.observedGenesisHash ?? 'null'} does not match expected FLOP Testnet genesis ${FLOP_TESTNET.genesisHash}.`,
      supportingEvidenceIds: [],
      contradictoryEvidenceIds: [],
      missingEvidence: ['Authoritative announcement confirming whether Testnet reset or wrong network was queried.'],
      confirmedFacts: [
        `Expected genesis: ${FLOP_TESTNET.genesisHash}`,
        `Observed genesis: ${inv.anchor.observedGenesisHash ?? 'null'}`,
      ],
      possibleExplanations: [
        'RPC endpoint points to Devnet, a local node, or a different chain.',
        'FLOP Testnet underwent a planned regenesis/reset.',
      ],
      attribution: 'network',
      attributionNote: 'Network identity check failed prior to trusting state.',
      recommendedReadOnlyCheck: `Verify chain_getBlockHash(0) directly against ${AUTHORITATIVE_LINKS.docsTestnet}.`,
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-DATA-001: Conflicting RPC/indexer/block-hash observations ─────
  const nonGenesisConflicts = inv.conflicts.filter((c) => c.field !== 'genesisHash');
  if (nonGenesisConflicts.length > 0) {
    findings.push({
      ruleId: 'DIAG-DATA-001',
      ruleVersion: '1.2.0',
      category: 'data_integrity',
      severity: 'critical',
      title: 'Conflicting observations across data sources or block references',
      confidence: 'CONFLICTING',
      observedCondition: `${nonGenesisConflicts.length} field conflict(s) detected: ${nonGenesisConflicts.map((c) => c.field).join(', ')}.`,
      supportingEvidenceIds: idsOf(relevant.slice(0, 6)),
      contradictoryEvidenceIds: idsOf(
        relevant.filter((r) => r.fields['channelStatus'] !== undefined || r.identityAmbiguous || r.beyondAnchor),
      ),
      missingEvidence: ['Canonical finalized block state proof from official archive RPC.'],
      confirmedFacts: nonGenesisConflicts.map(
        (c) => `${c.field}: ${c.sourceA} reported "${c.valueA}", ${c.sourceB} reported "${c.valueB}".`,
      ),
      possibleExplanations: [
        'One source served stale cached state, unfinalized best-block state, or a forked block hash.',
        'Indexer lag or transient re-org between observation timestamps.',
      ],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Discrepancy lies in observed state sources; root protocol fault is not established.',
      recommendedReadOnlyCheck: 'Re-query both sources pinned to the same finalized block hash via official archive RPC.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-ANCHOR-001: Evidence/channel newer than finalized anchor ──────
  if (beyondAnchorEvents.length > 0 || inv.channelBeyondAnchor) {
    const channelReasons: string[] = [];
    if (ch && anchorBlock !== null) {
      if (ch.openedBlock !== null && ch.openedBlock > anchorBlock) {
        channelReasons.push(`channel openedBlock #${ch.openedBlock.toLocaleString('en-US')}`);
      }
      if (ch.statusBlockNumber !== null && ch.statusBlockNumber > anchorBlock) {
        channelReasons.push(`channel statusBlockNumber #${ch.statusBlockNumber.toLocaleString('en-US')}`);
      }
    } else if (inv.channelBeyondAnchor) {
      channelReasons.push('channel snapshot');
    }
    const chLabel = channelReasons.length > 0 ? ` and ${channelReasons.join(' / ')}` : '';
    findings.push({
      ruleId: 'DIAG-ANCHOR-001',
      ruleVersion: '1.1.0',
      category: 'data_integrity',
      severity: 'warning',
      title: 'Evidence or channel state exceeds investigation finalized anchor',
      confidence: 'INCONCLUSIVE',
      observedCondition: `${beyondAnchorEvents.length} event record(s)${chLabel} lie beyond finalized anchor #${anchorBlock?.toLocaleString('en-US') ?? 'UNKNOWN'} or conflict with its block hash.`,
      supportingEvidenceIds: idsOf(beyondAnchorEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Consistent re-anchored investigation pinned at or after the newest finalized channel/event block.'],
      confirmedFacts: [
        'Excluded records and snapshots are preserved for inspection (BEYOND ANCHOR).',
        'Snapshot-derived lifecycle, escrow, payment, refund, voucher, and verified compute conclusions are set to UNKNOWN when beyond the anchor.',
      ],
      possibleExplanations: [
        'Chain finalized a newer block between RPC anchor fetch and FLOPScan snapshot fetch.',
        'An imported or synthetic fixture referenced an outdated finalized anchor.',
      ],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Observation skew between anchor and indexed state; re-anchor before drawing final conclusions.',
      recommendedReadOnlyCheck: 'Refresh the finalized anchor to a block at or after the newest observed channel/event block and re-run.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-DATA-002: Unfinalized (best-block) or unanchored observation ──
  const hasAnyBestEvent = relevant.some(
    (e) =>
      e.observationHead === 'best' &&
      (e.eventName === 'computeChannel.Settled' ||
        e.eventName === 'computeChannel.TimedOutRefunded' ||
        e.eventName === 'ledger.Issued'),
  );
  const hasOnlyBest =
    ch?.observationHead === 'best' ||
    hasAnyBestEvent ||
    (relevant.some((e) => e.observationHead === 'best') &&
      !relevant.some((e) => e.observationHead === 'finalized'));
  const missingFinalizedAnchor =
    ch !== null &&
    (inv.anchor.genesisMatches === null ||
      inv.anchor.finalizedBlockNumber === null ||
      !inv.anchor.finalizedBlockHash);
  if (hasOnlyBest || missingFinalizedAnchor) {
    findings.push({
      ruleId: 'DIAG-DATA-002',
      ruleVersion: '1.2.0',
      category: 'data_integrity',
      severity: 'warning',
      title: hasOnlyBest
        ? 'Unfinalized (best-head) observation present — definitive claims downgraded'
        : 'Missing verified genesis or finalized block anchor — definitive claims downgraded',
      confidence: 'INCONCLUSIVE',
      observedCondition: hasOnlyBest
        ? 'Target snapshot or individual terminal/voucher event carries observationHead="best" without finalized confirmation.'
        : 'Genesis hash or finalized anchor block is missing; cannot verify finalized state.',
      supportingEvidenceIds: idsOf(relevant.filter((e) => e.observationHead === 'best')),
      contradictoryEvidenceIds: [],
      missingEvidence: [
        ...(inv.anchor.genesisMatches === null ? ['Verified genesis hash check against official docs.'] : []),
        ...(inv.anchor.finalizedBlockNumber === null ? ['Finalized block anchor from official RPC.'] : []),
        ...(hasOnlyBest ? ['Finalized-block confirmation after GRANDPA finalization.'] : []),
      ],
      confirmedFacts: [
        'Individual events do NOT inherit channel-level finality.',
        'Definitive settlement, refund, and escrow-release conclusions are withheld until finalized.',
      ],
      possibleExplanations: ['Session is very recent, indexer lags finalized head, or official RPC anchor was unavailable.'],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Finality or network identity is unverified; do not treat state as immutable.',
      recommendedReadOnlyCheck: 'Re-query pinned to chain_getFinalizedHead on official FLOP Testnet RPC.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-DATA-004: Ambiguous-identity records preserved ────────────────
  const ambiguousRecords = relevant.filter((e) => e.identityAmbiguous);
  if (ambiguousRecords.length > 0) {
    findings.push({
      ruleId: 'DIAG-DATA-004',
      ruleVersion: '1.0.0',
      category: 'data_integrity',
      severity: 'warning',
      title: `${ambiguousRecords.length} event record(s) have ambiguous identity`,
      confidence: 'INCONCLUSIVE',
      observedCondition: 'Records lacked canonical block/tx event indices; preserved without collapsing to avoid losing distinct events.',
      supportingEvidenceIds: idsOf(ambiguousRecords),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Canonical block-level or transaction-local event indices.'],
      confirmedFacts: ['Ambiguous records are excluded from aggregate ledger sums to prevent double-counting.'],
      possibleExplanations: ['Partial import or indexer record omitted extrinsic/event indices.'],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Data-completeness limitation; does not indicate protocol error.',
      recommendedReadOnlyCheck: 'Re-fetch the full block/transaction events from the indexer or archive node.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-RT-001: Historical metadata unverified / decode unavailable ───
  const unverifiedRuntimeEvidence = relevant.filter((e) => {
    if (e.provenance === 'imported_log' || e.provenance === 'synthetic_fixture') return false;
    const fpVerified = e.metadataFingerprintVerified;
    const legacyVerified = e.executionMetadataVerified;
    return fpVerified === false || (fpVerified === undefined && legacyVerified === false);
  });
  if (unverifiedRuntimeEvidence.length > 0) {
    const specs = Array.from(
      new Set(unverifiedRuntimeEvidence.map((e) => e.runtimeSpecVersion).filter((v): v is number => v !== null)),
    );
    findings.push({
      ruleId: 'DIAG-RT-001',
      ruleVersion: '1.1.0',
      category: 'runtime_mismatch',
      severity: 'warning',
      title: 'Execution-time historical metadata unverified or unavailable',
      confidence: 'INCONCLUSIVE',
      observedCondition: `Historical evidence references runtime spec ${specs.join(', ') || 'UNKNOWN'} without verified execution-time metadata retrieval.`,
      supportingEvidenceIds: idsOf(unverifiedRuntimeEvidence),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Retrieved execution-time Metadata V14 blob and SHA-256 verified against the parent block.'],
      confirmedFacts: [
        'Registry fingerprint presence alone NEVER sets metadata verification to true.',
        'Latest runtime metadata was NOT silently substituted to decode historical payloads.',
      ],
      possibleExplanations: ['Archive metadata not retrieved or historical runtime spec is outside the registry.'],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Cannot decode historical dispatch errors safely without retrieved matching metadata.',
      recommendedReadOnlyCheck: 'Fetch state_getRuntimeVersion + state_getMetadata at blockHash(blockNumber - 1) on official archive RPC.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue132],
    });
  }

  // ── Rule DIAG-RT-003: Unknown / unaudited anchor runtime version ────────────
  const currentSpec = inv.anchor.runtimeSpecVersion;
  if (currentSpec !== null && !VERIFIED_RUNTIMES.has(currentSpec)) {
    findings.push({
      ruleId: 'DIAG-RT-003',
      ruleVersion: '1.0.0',
      category: 'runtime_mismatch',
      severity: 'warning',
      title: `Runtime spec ${currentSpec} is outside the audited registry`,
      confidence: 'INCONCLUSIVE',
      observedCondition: `Anchored runtime specVersion ${currentSpec} has not yet been audited in this Flight Recorder release.`,
      supportingEvidenceIds: [],
      contradictoryEvidenceIds: [],
      missingEvidence: ['Audited runtime metadata fingerprint and fee/voucher rule confirmation for this specVersion.'],
      confirmedFacts: ['Flight Recorder did NOT silently assume runtime 1014058 metadata layout or split rules.'],
      possibleExplanations: ['FLOP Testnet upgraded after the latest audit date (2026-12-26).'],
      attribution: 'network',
      attributionNote: 'Chain upgrades outpace static registry constants; verify rules before trusting inferred caps.',
      recommendedReadOnlyCheck: `Review release notes at ${AUTHORITATIVE_LINKS.githubNetwork}/releases and vouchers docs at ${AUTHORITATIVE_LINKS.docsVouchers}.`,
      relatedIssues: [AUTHORITATIVE_LINKS.issue132],
    });
  }

  // ── Rule DIAG-RT-002: SDK/CLI RUNTIME_INCOMPATIBLE version gate ─────────────
  if (
    inv.flags.sdkMaxSupportedSpec !== undefined &&
    currentSpec !== null &&
    currentSpec > inv.flags.sdkMaxSupportedSpec
  ) {
    findings.push({
      ruleId: 'DIAG-RT-002',
      ruleVersion: '1.0.0',
      category: 'runtime_mismatch',
      severity: 'critical',
      title: 'Client SDK/CLI version rejects running chain runtime',
      confidence: 'CONFIRMED',
      observedCondition: `Running runtime spec ${currentSpec} exceeds SDK/CLI allowlist max ${inv.flags.sdkMaxSupportedSpec}.`,
      supportingEvidenceIds: idsOf(
        relevant.filter((e) => e.summary.toLowerCase().includes('runtime_incompatible')),
      ),
      contradictoryEvidenceIds: [],
      missingEvidence: [],
      confirmedFacts: [
        `Chain finalized runtime spec: ${currentSpec}`,
        `Observed SDK/CLI max supported spec: ${inv.flags.sdkMaxSupportedSpec}`,
      ],
      possibleExplanations: ['Chain upgraded ahead of the installed client package or pinned documentation version.'],
      attribution: 'sdk',
      attributionNote: 'Client-side allowlist guard blocked connection before transaction submission.',
      recommendedReadOnlyCheck: 'Compare installed @flop-labs/sdk and @flop-labs/cli versions with https://api.github.com/repos/flop-labs/network/releases.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue132],
    });
  }

  // ── Rule DIAG-ERR-001: Unknown dispatch error (undecoded) ───────────────────
  if (inv.flags.dispatchErrorRaw && !inv.flags.dispatchErrorDecoded) {
    findings.push({
      ruleId: 'DIAG-ERR-001',
      ruleVersion: '1.0.0',
      category: 'unknown_cause',
      severity: 'warning',
      title: 'Undecoded on-chain DispatchError',
      confidence: 'UNKNOWN',
      observedCondition: `Raw DispatchError (${inv.flags.dispatchErrorRaw}) present without matching verified runtime metadata decode.`,
      supportingEvidenceIds: idsOf(relevant.filter((e) => e.success === false)),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Matching execution-time metadata error pallet/variant definition.'],
      confirmedFacts: ['Extrinsic failed on-chain; exact pallet error variant is unverified.'],
      possibleExplanations: ['Runtime upgrade changed pallet/error indices relative to current decoder table.'],
      attribution: 'unknown',
      attributionNote: 'Do not guess error name from latest runtime.',
      recommendedReadOnlyCheck: 'Query state_getMetadata at the parent block and resolve module/error indices.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-OFFER-001: Offer unavailable / expired / OfferNonceUsed ───────
  if (inv.flags.offerNonceUsed || inv.flags.offerExpired) {
    findings.push({
      ruleId: 'DIAG-OFFER-001',
      ruleVersion: '1.0.0',
      category: 'unavailable_offer',
      severity: 'critical',
      title: inv.flags.offerNonceUsed
        ? 'Signed offer nonce already consumed (OfferNonceUsed)'
        : 'Signed session offer expired before open inclusion',
      confidence: 'CONFIRMED',
      observedCondition: inv.flags.offerNonceUsed
        ? 'Signed offer nonce was already used on-chain by another or earlier extrinsic.'
        : 'Block height exceeded signed offer expiry before open landed.',
      supportingEvidenceIds: idsOf(
        relevant.filter(
          (e) =>
            e.summary.toLowerCase().includes('offernonceused') ||
            e.summary.toLowerCase().includes('offer expired') ||
            e.stage === 'offer',
        ),
      ),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Snapshot of mailbox offers at submission time (mailbox is ephemeral).'],
      confirmedFacts: [
        inv.flags.offerNonceUsed
          ? 'OfferNonceUsed prevents replay/reuse of the same miner-signed offer.'
          : 'Offer expiry is an absolute block height.',
      ],
      possibleExplanations: [
        'Two agents raced for the same signed offer from the public mailbox.',
        'Local retry or slow finality caused the offer to expire before inclusion.',
      ],
      attribution: 'client',
      attributionNote: 'Race condition or stale offer selection at open time; not necessarily miner fault.',
      recommendedReadOnlyCheck: 'Query https://mailbox.testnet.flop.network/api/session-offers?limit=5 to confirm current active offers.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-OPEN-001: Failed channel opening extrinsic ────────────────────
  if (failedOpenEvents.length > 0) {
    const feeCharged = feePaidEvents.length > 0;
    findings.push({
      ruleId: 'DIAG-OPEN-001',
      ruleVersion: '1.0.0',
      category: 'opening_failure',
      severity: 'critical',
      title: feeCharged
        ? 'Channel opening extrinsic failed on-chain (transaction fee charged)'
        : 'Channel opening extrinsic failed on-chain',
      confidence: 'CONFIRMED',
      observedCondition: `${failedOpenEvents.length} opening attempt(s) recorded ExtrinsicFailed / success=false.`,
      supportingEvidenceIds: idsOf([...failedOpenEvents, ...feePaidEvents]),
      contradictoryEvidenceIds: [],
      missingEvidence: inv.flags.dispatchErrorDecoded
        ? []
        : ['Verified pallet DispatchError variant from execution-time metadata.'],
      confirmedFacts: [
        'No compute channel escrow was locked by the failed extrinsic.',
        ...(feeCharged ? ['TransactionFeePaid confirms the signer still paid network execution fee.'] : []),
      ],
      possibleExplanations: ['OfferNonceUsed race, expired offer, insufficient free balance, or miner eligibility failure.'],
      attribution: inv.flags.offerNonceUsed ? 'client' : 'unknown',
      attributionNote: inv.flags.offerNonceUsed
        ? 'Failed due to consumed offer nonce.'
        : 'A failed open stage alone does not prove whether miner, SDK, or client caused rejection.',
      recommendedReadOnlyCheck: 'Inspect the extrinsic events and dispatch error at the failed block using matching runtime metadata.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue2766],
    });
  }

  // ── Rule DIAG-FEE-001: Elevated fee multiplier / fee-reserve pressure ───────
  const multNum = inv.flags.nextFeeMultiplier ? Number.parseFloat(inv.flags.nextFeeMultiplier) : null;
  const availBal = parseRawBigInt(inv.flags.availableBalanceRaw);
  const reserveShortfall =
    ledger.feeReservesRaw !== null &&
    availBal !== null &&
    availBal < ledger.feeReservesRaw + (ledger.initialEscrowRaw ?? 0n);
  if ((multNum !== null && Number.isFinite(multNum) && multNum >= 20) || reserveShortfall) {
    findings.push({
      ruleId: 'DIAG-FEE-001',
      ruleVersion: '1.0.0',
      category: 'fee_condition',
      severity: 'warning',
      title: 'Elevated dynamic fee multiplier impacting open/recovery costs',
      confidence: 'SUPPORTED',
      observedCondition: `Observed NextFeeMultiplier=${inv.flags.nextFeeMultiplier ?? 'UNKNOWN'}×.`,
      supportingEvidenceIds: idsOf(
        relevant.filter(
          (e) =>
            e.eventName === 'transactionPayment.TransactionFeePaid' ||
            e.summary.toLowerCase().includes('nextfeemultiplier'),
        ),
      ),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Parent-block NextFeeMultiplier storage read if not yet captured.'],
      confirmedFacts: ['Transaction fees are paid separately from escrow and scale linearly with NextFeeMultiplier.'],
      possibleExplanations: ['Network-wide fee congestion or weight/multiplier parameter change (see Issue #2766).'],
      attribution: 'network',
      attributionNote: 'Dynamic fee multiplier is a chain-level runtime mechanism, not a miner surcharge.',
      recommendedReadOnlyCheck: 'Read TransactionPayment::NextFeeMultiplier storage at the parent block hash via official archive RPC.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue2766],
    });
  }

  // ── Rule DIAG-TRANS-001: Local transport / WebSocket disconnect ─────────────
  if (inv.flags.transportDisconnect || transportEvents.length > 0) {
    findings.push({
      ruleId: 'DIAG-TRANS-001',
      ruleVersion: '1.0.0',
      category: 'local_transport_error',
      severity: 'warning',
      title: 'Transport / WebSocket disconnect observed during session or repair',
      confidence: 'SUPPORTED',
      observedCondition: 'Imported diagnostic log records WebSocket/transport disconnect error.',
      supportingEvidenceIds: idsOf(transportEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: ['RPC node uptime logs and whether the submitted extrinsic still landed on-chain.'],
      confirmedFacts: ['A client/worker RPC transport disconnect occurred.'],
      possibleExplanations: [
        'Public RPC connection drop, proxy idle timeout, or transient node restart.',
        'Transport errors do NOT prove the transaction failed on-chain — verify finalized state first.',
      ],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Observed on local transport boundary; cannot distinguish ISP drop from RPC throttling.',
      recommendedReadOnlyCheck: 'Check finalized channel status and account nonce before retrying any submission.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  }

  // ── Rule DIAG-REFUSE-001: Miner signer fence / refusal ──────────────────────
  if (inv.flags.signerFenced) {
    findings.push({
      ruleId: 'DIAG-REFUSE-001',
      ruleVersion: '1.0.0',
      category: 'miner_refusal',
      severity: 'critical',
      title: 'Miner worker signer fenced after unclassified submission failure',
      confidence: 'SUPPORTED',
      observedCondition: 'Imported log indicates miner signer fence halted further on-chain submissions.',
      supportingEvidenceIds: idsOf(relevant.filter((e) => e.summary.toLowerCase().includes('fenced'))),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Miner operator confirmation of reconciliation status.'],
      confirmedFacts: ['While fenced, subsequent da.register and settle calls are blocked locally.'],
      possibleExplanations: ['An earlier transaction timed out waiting for confirmation, triggering safety fence.'],
      attribution: 'miner',
      attributionNote: 'Safety guard resides inside miner worker software.',
      recommendedReadOnlyCheck: 'Reconcile the last submitted extrinsic hash against finalized chain state.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  }

  // ── Rule DIAG-DA-001: Evidence publication / DA reconstruction failure ──────
  const daTimeoutCount = inv.flags.daReconstructTimeouts ?? daFailEvents.length;
  if (daTimeoutCount > 0 || daFailEvents.length > 0) {
    findings.push({
      ruleId: 'DIAG-DA-001',
      ruleVersion: '1.0.0',
      category: 'evidence_publication_failure',
      severity: 'critical',
      title: 'DA reconstruction / evidence publication failures observed',
      confidence: 'SUPPORTED',
      observedCondition: `${daTimeoutCount} DA reconstruction timeout/failure observation(s) recorded in imported worker logs.`,
      supportingEvidenceIds: idsOf(daFailEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Independent DA node availability check and cryptographic completeness verification of local audit files.'],
      confirmedFacts: [
        'Imported logs show failed da.reconstruct / retirement.publish attempts.',
        'Local file presence alone does not establish cryptographic completeness.',
      ],
      possibleExplanations: [
        'RPC throttling or slow historical DA retrieval causing 120s worker per-command timeouts.',
        'Missing or delayed DA blob propagation.',
      ],
      attribution: 'network',
      attributionNote: 'Could involve public RPC throttling, DA retrieval latency, or worker timeout limits; not proven solely miner fault.',
      recommendedReadOnlyCheck: 'Query SessionEvidenceRegistered events and verify DA commitment availability via an archive observer.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  }

  // ── Rule DIAG-STRAND-001 / DIAG-EXPIRY-001: Expired Open vs unavailable SLA ─
  const isOpen =
    ch?.status?.toLowerCase() === 'open' && channelFinalityVerified && !inv.channelBeyondAnchor;
  const hasMaxDuration = ch?.maxDurationBlocks !== null && ch?.maxDurationBlocks !== undefined;
  const isExpiredOpen =
    isOpen &&
    ch?.openedBlock !== null &&
    hasMaxDuration &&
    anchorBlock !== null &&
    anchorBlock > (ch?.openedBlock ?? 0) + (ch?.maxDurationBlocks ?? 0);

  if (isOpen && !hasMaxDuration) {
    findings.push({
      ruleId: 'DIAG-EXPIRY-001',
      ruleVersion: '1.0.0',
      category: 'unresolved_settlement',
      severity: 'warning',
      title: 'Expiry assessment unavailable — channel SLA maxDuration missing',
      confidence: 'INCONCLUSIVE',
      observedCondition: 'Channel is Open, but maxDurationBlocks could not be retrieved from the opening transaction SLA or channel storage.',
      supportingEvidenceIds: idsOf(openEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: ['openChannelWithProfiledOffer params[0].sla.maxDuration or decoded ComputeChannel::Channels(id) storage.'],
      confirmedFacts: [
        'Flight Recorder NEVER hardcodes 3,600 blocks or substitutes OfferAccepted.expiry for channel SLA expiry.',
        'Escrow appears locked while channel status is Open.',
      ],
      possibleExplanations: ['Opening transaction was not indexed, FLOPScan returned unavailable, or channel uses a non-profiled open call.'],
      attribution: 'rpc_or_indexer',
      attributionNote: 'Cannot determine whether the channel has expired past SLA without verified maxDuration.',
      recommendedReadOnlyCheck: 'Retrieve the opening extrinsic parameters or decode ComputeChannel::Channels(channelId) on official archive RPC.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  } else if (isExpiredOpen) {
    const expiryBlock = (ch?.openedBlock ?? 0) + (ch?.maxDurationBlocks ?? 0);
    const overdueBlocks = (anchorBlock ?? 0) - expiryBlock;
    findings.push({
      ruleId: 'DIAG-STRAND-001',
      ruleVersion: '1.1.0',
      category: 'unresolved_settlement',
      severity: 'critical',
      title: 'Expired channel remains Open with buyer escrow locked',
      confidence: channelFinalityVerified ? 'CONFIRMED' : 'INCONCLUSIVE',
      observedCondition: `Channel is still Open at block #${anchorBlock?.toLocaleString('en-US')}, ${overdueBlocks.toLocaleString('en-US')} blocks past SLA expiry #${expiryBlock.toLocaleString('en-US')} (maxDuration source: ${ch?.maxDurationSource ?? 'unknown'}).`,
      supportingEvidenceIds: idsOf([...openEvents, ...daFailEvents, ...repairEvents]),
      contradictoryEvidenceIds: [],
      missingEvidence: [
        'Confirmation of whether any valid off-chain co-signed evidence remains eligible for recovery.',
        'On-chain settlement or timeout extrinsic (none finalized at anchor block).',
        ...(ch?.lastAttestedAtBlock === null ? ['On-chain last_attested_at storage value.'] : []),
      ],
      confirmedFacts: [
        'Escrow remains locked (not paid to miner and not refunded to agent).',
        'Expired Open status does NOT by itself prove whether inference failed or completed.',
      ],
      possibleExplanations: [
        'Worker automated settlement repair rejects channels whose state !== "Settling" or attestation is stale (Issue #3413 pattern).',
        'DA reconstruction failures prevented close/seal before SLA expiry.',
      ],
      attribution: 'unknown',
      attributionNote: 'Stranding combines protocol SLA rules, worker recovery guards, and upstream DA/RPC behavior.',
      recommendedReadOnlyCheck: 'Compare ComputeChannel::Channels(id) state, last_attested_at, and max_duration at the finalized block.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  }

  // ── Rule DIAG-EVID-001: Evidence registered without confirmed settlement ────
  if (
    (evidenceRegEvents.length > 0 || toplocEvents.length > 0) &&
    settledEvents.length === 0 &&
    ch?.status?.toLowerCase() !== 'settled'
  ) {
    findings.push({
      ruleId: 'DIAG-EVID-001',
      ruleVersion: '1.0.0',
      category: 'unresolved_settlement',
      severity: 'warning',
      title: 'Session evidence registered without confirmed settlement',
      confidence: channelFinalityVerified ? 'CONFIRMED' : 'INCONCLUSIVE',
      observedCondition: `${evidenceRegEvents.length} SessionEvidenceRegistered and ${toplocEvents.length} ToplocEvidenceSubmitted event(s) exist, but no finalized Settled event was observed.`,
      supportingEvidenceIds: idsOf([...evidenceRegEvents, ...toplocEvents, ...settlementPostedEvents]),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Finalized computeChannel.Settled or TimedOutRefunded event.'],
      confirmedFacts: ['Evidence registration alone does NOT confirm inference completion or finalized payment.'],
      possibleExplanations: [
        'Channel is in Settling challenge window (`SettlementPosted`).',
        'Close/settle transaction has not yet been submitted or finalized.',
      ],
      attribution: 'unknown',
      attributionNote: 'Wait for terminal event before attributing fault.',
      recommendedReadOnlyCheck: 'Inspect challengeEnd block (if Settling) and monitor finalized events for Settled/TimedOutRefunded.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-SETTLE-002: Local inference report while settlement unresolved ─
  if (
    inv.flags.inferenceCompletedSignal === true &&
    settledEvents.length === 0
  ) {
    findings.push({
      ruleId: 'DIAG-SETTLE-002',
      ruleVersion: '1.1.0',
      category: 'unresolved_settlement',
      severity: 'warning',
      title: 'Local log reports inference completion while finalized settlement is unconfirmed',
      confidence: 'SUPPORTED',
      observedCondition: 'Local/session records report completed inference turns, but no finalized-at-anchor Settled event is verified.',
      supportingEvidenceIds: idsOf([...relevant.filter((e) => e.stage === 'inference'), ...daFailEvents]),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Finalized computeChannel.Settled event at or before the investigation anchor.'],
      confirmedFacts: ['Inference execution outcome and on-chain settlement state are distinct; escrow stays locked until settled or refunded.'],
      possibleExplanations: ['Post-inference evidence sealing, DA publication, or settle extrinsic failed, is pending, or exceeds anchor.'],
      attribution: 'unknown',
      attributionNote: 'Requires matching miner retirement logs and finalized chain state.',
      recommendedReadOnlyCheck: 'Verify finalized channel status and presence of SettlementPosted / Settled events.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  }

  // ── Rule DIAG-TIME-001 / DIAG-TIME-002 / DIAG-TIME-003: Refund state ────────
  const normStatus = ch?.status?.toLowerCase() ?? null;
  const refundUnreconciled = ledger.escrowBalanceCheck.balanced === false;
  if (ledger.refundState === 'confirmed_partial') {
    findings.push({
      ruleId: 'DIAG-TIME-003',
      ruleVersion: '1.0.0',
      category: 'timeout_refund',
      severity: 'critical',
      title: 'Partial timeout refund confirmed — unreconciled escrow remainder UNKNOWN',
      confidence: 'CONFLICTING',
      observedCondition: `Finalized refund evidence confirms ${ledger.confirmedRefundsRaw?.toString() ?? 'UNKNOWN'} raw units returned against ${ledger.initialEscrowRaw?.toString() ?? 'UNKNOWN'} raw initial escrow (unreconciled difference: ${ledger.unreconciledDifferenceRaw?.toString() ?? 'UNKNOWN'} raw units).`,
      supportingEvidenceIds: idsOf(refundEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: [
        'Authoritative finalized event or storage read explaining the unreconciled difference (burn, fee deduction, or remaining locked escrow).',
      ],
      confirmedFacts: [
        'A partial refund amount was confirmed on-chain; full escrow return is NOT confirmed.',
        'The unreconciled difference is NOT assumed to remain locked without authoritative evidence.',
        'Remaining locked escrow is reported as UNKNOWN.',
      ],
      possibleExplanations: [
        'Protocol slash, burn, or deduction event missing from captured evidence.',
        'Incomplete or mismatched snapshot/event indexing.',
      ],
      attribution: 'unknown',
      attributionNote: 'Cannot classify remainder as locked, burned, or refunded without authoritative events.',
      recommendedReadOnlyCheck: 'Inspect all finalized events in the refund extrinsic and query ComputeChannel::Channels(id) storage.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  } else if (ledger.refundState === 'confirmed_positive' && !refundUnreconciled) {
    findings.push({
      ruleId: 'DIAG-TIME-001',
      ruleVersion: '1.3.0',
      category: 'timeout_refund',
      severity: 'info',
      title: 'Channel timed out and refunded (terminal state verified)',
      confidence: 'CONFIRMED',
      observedCondition: 'Finalized TimedOutRefunded evidence confirms full buyer escrow was returned after SLA timeout.',
      supportingEvidenceIds: idsOf(refundEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: inv.flags.daReconstructTimeouts
        ? []
        : ['Client/miner off-chain logs explaining why settlement did not land before expiry.'],
      confirmedFacts: [
        'Terminal escrow state is REFUNDED (full initial escrow returned).',
        'No miner payment or inference vouchers were earned on this refunded channel.',
      ],
      possibleExplanations: ['Miner did not submit valid settlement within maxDuration, or DA/close failed prior to expiry.'],
      attribution: 'unknown',
      attributionNote: 'A verified timeout refund confirms the outcome, not the underlying root cause of non-settlement.',
      recommendedReadOnlyCheck: 'Correlate with miner/agent logs around openedBlock + maxDuration.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  } else if (ledger.refundState === 'confirmed_zero_event') {
    findings.push({
      ruleId: 'DIAG-TIME-002',
      ruleVersion: '1.3.0',
      category: 'timeout_refund',
      severity: refundUnreconciled ? 'critical' : 'warning',
      title: refundUnreconciled
        ? 'Channel timed out with confirmed zero-value refund event (full escrow NOT returned)'
        : 'Channel timed out with confirmed zero-value refund event',
      confidence: refundUnreconciled ? 'CONFLICTING' : 'CONFIRMED',
      observedCondition: refundUnreconciled
        ? `Finalized TimedOutRefunded event reported 0 refund against ${ledger.initialEscrowRaw?.toString() ?? 'UNKNOWN'} raw initial escrow (unreconciled difference: ${ledger.unreconciledDifferenceRaw?.toString() ?? 'UNKNOWN'} raw units).`
        : 'Finalized TimedOutRefunded event explicitly reported refunded=0.',
      supportingEvidenceIds: idsOf(refundEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Protocol rule verification explaining why zero units were refunded on timeout.'],
      confirmedFacts: [
        'Authoritative event confirmed 0 refund; full escrow return is NOT confirmed.',
        'The unreconciled difference is NOT assumed to remain locked without authoritative evidence.',
      ],
      possibleExplanations: ['Burn, forfeiture, or zero-escrow timeout rule active at execution runtime.'],
      attribution: 'unknown',
      attributionNote: 'Cannot claim full escrow return when confirmed refund is 0.',
      recommendedReadOnlyCheck: 'Inspect all events in the timeout extrinsic and verify runtime timeout semantics.',
      relatedIssues: [AUTHORITATIVE_LINKS.issue3413],
    });
  } else if (normStatus === 'timedout' && channelFinalityVerified) {
    findings.push({
      ruleId: 'DIAG-TIME-002',
      ruleVersion: '1.3.0',
      category: 'timeout_refund',
      severity: ledger.refundState === 'conflicting' || refundUnreconciled ? 'critical' : 'warning',
      title:
        ledger.refundState === 'pending'
          ? 'Timeout observed — refund pending confirmation'
          : ledger.refundState === 'conflicting' || refundUnreconciled
            ? 'Timeout observed — conflicting refund evidence'
            : 'Timeout observed — refund status and escrow disposition UNKNOWN',
      confidence: ledger.refundState === 'conflicting' || refundUnreconciled ? 'CONFLICTING' : 'INCONCLUSIVE',
      observedCondition: 'Channel status is "timedout", but finalized full TimedOutRefunded confirmation is missing, pending, or conflicting.',
      supportingEvidenceIds: idsOf(relevant.filter((e) => e.stage === 'timeout_refund')),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Finalized computeChannel.TimedOutRefunded event and verified refunded amount.'],
      confirmedFacts: [
        'A bare non-null zero amount (`refundedRaw="0"`) is NOT sufficient proof that a refund occurred.',
        'Escrow remaining balance is NOT assumed to be 0 or equal to an unreconciled difference without authoritative terminal evidence.',
      ],
      possibleExplanations: ['Refund transaction has not yet finalized, indexer omitted refund event, or observation is pending.'],
      attribution: 'unknown',
      attributionNote: 'Cannot confirm refund completion without finalized TimedOutRefunded evidence.',
      recommendedReadOnlyCheck: 'Fetch finalized channel events and the timeout extrinsic hash to verify TimedOutRefunded.',
      relatedIssues: [],
    });
  } else if (inv.flags.timeoutTerminalStateUnverified === true && normStatus !== 'settled') {
    findings.push({
      ruleId: 'DIAG-TIME-002',
      ruleVersion: '1.3.0',
      category: 'timeout_refund',
      severity: 'warning',
      title: 'Timeout observed without verified terminal on-chain state',
      confidence: 'INCONCLUSIVE',
      observedCondition: 'Timeout was reported locally or in partial logs, but neither Settled nor TimedOutRefunded is verified on-chain.',
      supportingEvidenceIds: idsOf(relevant.filter((e) => e.stage === 'timeout_refund')),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Finalized computeChannel.channels(id) terminal state read.'],
      confirmedFacts: ['A timeout error is NOT classified as a confirmed failed or refunded session until terminal state is verified.'],
      possibleExplanations: ['Extrinsic landed after client wait timed out, or channel remains Open pending refund.'],
      attribution: 'unknown',
      attributionNote: 'Cannot attribute failure without finalized chain state.',
      recommendedReadOnlyCheck: 'Query computeChannel status at finalized head before retrying or reporting loss.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-SETTLE-001: Settlement finalized at anchor ────────────────────
  if (normStatus === 'settled' && settledEvents.length > 0 && channelFinalityVerified) {
    const modeLabel =
      ch?.cooperative === true
        ? 'Cooperative settlement finalized on-chain'
        : ch?.cooperative === false
          ? 'Forced settlement finalized on-chain'
          : 'Settlement finalized on-chain (cooperative mode UNKNOWN)';
    findings.push({
      ruleId: 'DIAG-SETTLE-001',
      ruleVersion: '1.2.0',
      category: 'settled_normal',
      severity: 'info',
      title: modeLabel,
      confidence: 'CONFIRMED',
      observedCondition: `Channel reached finalized status=settled at or before anchor #${anchorBlock?.toLocaleString('en-US')}.`,
      supportingEvidenceIds: idsOf([...settledEvents, ...ledgerIssuedEvents]),
      contradictoryEvidenceIds: [],
      missingEvidence: ledger.partialReasons,
      confirmedFacts: [
        ledger.escrowBalanceCheck.balanced === true
          ? 'Exact BigInt escrow conservation verified (zero discrepancy).'
          : 'Settled event observed; inspect financial panel for conservation completeness.',
        `Verified compute units: ${ledger.verifiedGnRaw !== null ? ledger.verifiedGnRaw.toLocaleString('en-US') + ' G_n' : 'UNKNOWN'}.`,
      ],
      possibleExplanations: [],
      attribution: 'protocol_rule',
      attributionNote: 'Session settled on finalized chain; verified compute is distinct from full delivery proof.',
      recommendedReadOnlyCheck: 'Verify ledger.Issued voucher units against the active runtime tariff rule.',
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-VOUCH-001: Voucher tariff cap evaluation ──────────────────────
  if (
    ledger.voucherRuleApplied.settlementSpecVersion !== null &&
    normStatus === 'settled' &&
    settledEvents.length > 0 &&
    channelFinalityVerified
  ) {
    const active = ledger.voucherRuleApplied.tariffCapActive;
    findings.push({
      ruleId: 'DIAG-VOUCH-001',
      ruleVersion: '1.2.0',
      category: 'voucher_accounting',
      severity: 'info',
      title: active
        ? `Inference voucher tariff cap applied (runtime ${ledger.voucherRuleApplied.settlementSpecVersion} ≥ 1014057)`
        : `Pre-tariff voucher regime applied (runtime ${ledger.voucherRuleApplied.settlementSpecVersion} < 1014057)`,
      confidence: ledgerIssuedEvents.length > 0 ? 'CONFIRMED' : 'INCONCLUSIVE',
      observedCondition: ledger.voucherRuleApplied.ruleCitation,
      supportingEvidenceIds: idsOf(ledgerIssuedEvents),
      contradictoryEvidenceIds: [],
      missingEvidence: ledgerIssuedEvents.length > 0 ? [] : ['Finalized, attributed ledger.Issued event(s) from the settlement extrinsic.'],
      confirmedFacts: ['Actual voucher issuance comes strictly from finalized ledger.Issued events, never raw escrow or inferred wallet deltas.'],
      possibleExplanations: ['If eligible settled spend exceeds tariff cap, excess spend mints no additional vouchers.'],
      attribution: 'protocol_rule',
      attributionNote: 'Tariff cap is a documented Testnet protocol rule, not an accounting bug.',
      recommendedReadOnlyCheck: `Cross-check tariff rules at ${AUTHORITATIVE_LINKS.docsVouchers}.`,
      relatedIssues: [],
    });
  }

  // ── Rule DIAG-DATA-003 / DIAG-UNK-001: Fallback ─────────────────────────────
  if (inv.missingData.length > 0 && findings.length === 0) {
    findings.push({
      ruleId: 'DIAG-DATA-003',
      ruleVersion: '1.0.0',
      category: 'data_integrity',
      severity: 'warning',
      title: 'Incomplete historical evidence prevents conclusive diagnosis',
      confidence: 'UNKNOWN',
      observedCondition: `${inv.missingData.length} required data point(s) are unavailable in this investigation.`,
      supportingEvidenceIds: idsOf(relevant),
      contradictoryEvidenceIds: [],
      missingEvidence: inv.missingData.map((m) => m.field),
      confirmedFacts: ['Missing fields remain UNKNOWN and are never coerced to zero or guessed.'],
      possibleExplanations: ['Indexer lag, pruned historical state, or partial offline bundle import.'],
      attribution: 'unknown',
      attributionNote: 'Insufficient evidence to assign attribution.',
      recommendedReadOnlyCheck: inv.missingData[0]?.recommendedReadOnlyCheck ?? 'Provide block+extrinsic index or import sanitized logs.',
      relatedIssues: [],
    });
  }

  if (findings.length === 0) {
    findings.push({
      ruleId: 'DIAG-UNK-001',
      ruleVersion: '1.0.0',
      category: 'unknown_cause',
      severity: 'info',
      title: 'Root cause UNKNOWN — insufficient authoritative evidence',
      confidence: 'UNKNOWN',
      observedCondition: 'No deterministic diagnostic rule matched the provided evidence.',
      supportingEvidenceIds: idsOf(relevant),
      contradictoryEvidenceIds: [],
      missingEvidence: ['Finalized channel state, settlement/timeout events, or sanitized SDK/worker diagnostic logs.'],
      confirmedFacts: ['Investigation avoided speculating beyond verified observations.'],
      possibleExplanations: [],
      attribution: 'unknown',
      attributionNote: 'No attribution made without supporting evidence.',
      recommendedReadOnlyCheck: 'Attach sanitized CLI/worker logs or verify channel events via FLOPScan/official archive RPC.',
      relatedIssues: [],
    });
  }

  // ── Multi-dimensional classification (strictly anchor & finality aware) ─────
  let channelLifecycleState: MultiDimensionalClassification['channelLifecycleState'] = 'UNKNOWN';
  if (failedOpenEvents.length > 0 && !ch) channelLifecycleState = 'OPEN_FAILED';
  else if (isExpiredOpen) channelLifecycleState = 'OPEN_EXPIRED_STALE';
  else if (isOpen && !hasMaxDuration) channelLifecycleState = 'OPEN_EXPIRY_UNKNOWN';
  else if (isOpen) channelLifecycleState = 'OPEN';
  else if (normStatus === 'settling' && channelFinalityVerified) channelLifecycleState = 'SETTLING';
  else if (normStatus === 'settled') {
    channelLifecycleState =
      channelFinalityVerified && settledEvents.length > 0
        ? 'SETTLED_FINALIZED'
        : 'SETTLED_UNFINALIZED';
  } else if (normStatus === 'timedout' && channelFinalityVerified) {
    if (ledger.refundState === 'confirmed_positive' && !refundUnreconciled) {
      channelLifecycleState = 'TIMED_OUT_REFUNDED';
    } else if (ledger.refundState === 'confirmed_partial') {
      channelLifecycleState = 'TIMED_OUT_PARTIAL_REFUND';
    } else if (ledger.refundState === 'pending') {
      channelLifecycleState = 'TIMEOUT_REFUND_PENDING';
    } else {
      channelLifecycleState = 'TIMEOUT_OBSERVED_REFUND_UNKNOWN';
    }
  }

  let inferenceExecutionOutcome: MultiDimensionalClassification['inferenceExecutionOutcome'] = 'UNKNOWN';
  if (failedOpenEvents.length > 0 && !ch) {
    inferenceExecutionOutcome = 'NOT_STARTED';
  } else if (
    normStatus === 'settled' &&
    channelFinalityVerified &&
    settledEvents.length > 0 &&
    ledger.verifiedGnRaw !== null &&
    ledger.verifiedGnRaw > 0n &&
    inv.flags.inferenceCompletedSignal === true
  ) {
    inferenceExecutionOutcome = 'COMPLETED_VERIFIED_ON_CHAIN';
  } else if (ledger.verifiedGnRaw !== null && ledger.verifiedGnRaw > 0n) {
    inferenceExecutionOutcome = 'COMPUTE_RECORDED_DELIVERY_UNVERIFIED';
  } else if (inv.flags.inferenceCompletedSignal === true) {
    inferenceExecutionOutcome = 'REPORTED_LOCAL_UNVERIFIED';
  } else if (daFailEvents.length > 0) {
    inferenceExecutionOutcome = 'PARTIAL_OR_INTERRUPTED';
  }

  let evidencePublicationState: MultiDimensionalClassification['evidencePublicationState'] = 'UNKNOWN';
  if (ch?.evidenceStatus === 'VERIFIER_REF' && channelFinalityVerified) evidencePublicationState = 'VERIFIER_REF';
  else if (toplocEvents.length > 0) evidencePublicationState = 'TOPLOC_SUBMITTED';
  else if (evidenceRegEvents.length > 0) evidencePublicationState = 'REGISTERED_ON_CHAIN';
  else if (daFailEvents.length > 0) evidencePublicationState = 'FAILED_OR_TIMED_OUT';
  else if (channelFinalityVerified && (ch?.evidenceStatus === 'NONE' || ch?.evidenceStatus === 'N_A')) {
    evidencePublicationState = 'NONE_OBSERVED';
  }

  let settlementState: MultiDimensionalClassification['settlementState'] = 'UNKNOWN';
  if (failedOpenEvents.length > 0 && !ch) {
    settlementState = 'NOT_APPLICABLE';
  } else if (normStatus === 'settled') {
    if (!channelFinalityVerified || settledEvents.length === 0) {
      settlementState = 'SETTLED_UNFINALIZED';
    } else if (ch?.cooperative === true) {
      settlementState = 'SETTLED_COOPERATIVE';
    } else if (ch?.cooperative === false) {
      settlementState = 'SETTLED_FORCED';
    } else {
      settlementState = 'SETTLED_MODE_UNKNOWN';
    }
  } else if (normStatus === 'settling' && channelFinalityVerified) {
    settlementState = 'SETTLING_CHALLENGE_WINDOW';
  } else if (normStatus === 'timedout' && channelFinalityVerified) {
    if (ledger.refundState === 'confirmed_positive' && !refundUnreconciled) {
      settlementState = 'REFUNDED_WITHOUT_SETTLEMENT';
    } else if (ledger.refundState === 'confirmed_partial') {
      settlementState = 'PARTIAL_REFUND_WITHOUT_SETTLEMENT';
    } else if (ledger.refundState === 'pending') {
      settlementState = 'TIMEOUT_REFUND_PENDING';
    } else {
      settlementState = 'REFUND_STATUS_UNKNOWN';
    }
  } else if (
    isExpiredOpen ||
    inv.flags.inferenceCompletedSignal === true ||
    evidenceRegEvents.length > 0 ||
    toplocEvents.length > 0
  ) {
    settlementState = 'UNRESOLVED';
  }

  let escrowState: MultiDimensionalClassification['escrowState'] = 'UNKNOWN';
  if (failedOpenEvents.length > 0 && !ch) {
    escrowState = 'NO_ESCROW_COMMITTED';
  } else if (inv.channelBeyondAnchor) {
    escrowState = 'ESCROW_DISPOSITION_UNKNOWN';
  } else if (normStatus === 'settled') {
    escrowState =
      channelFinalityVerified && settledEvents.length > 0
        ? 'RELEASED_SETTLED'
        : 'ESCROW_DISPOSITION_UNKNOWN';
  } else if (normStatus === 'timedout' && channelFinalityVerified) {
    if (ledger.refundState === 'confirmed_positive' && !refundUnreconciled) {
      escrowState = 'REFUNDED';
    } else if (ledger.refundState === 'confirmed_partial') {
      escrowState = 'PARTIALLY_REFUNDED_REMAINDER_UNKNOWN';
    } else if (ledger.refundState === 'pending') {
      escrowState = 'REFUND_PENDING';
    } else {
      escrowState = 'ESCROW_DISPOSITION_UNKNOWN';
    }
  } else if ((normStatus === 'open' || normStatus === 'settling') && channelFinalityVerified) {
    escrowState = 'LOCKED';
  } else if (normStatus === 'open' || normStatus === 'settling' || normStatus === 'timedout') {
    escrowState = 'ESCROW_DISPOSITION_UNKNOWN';
  }

  let voucherIssuanceState: MultiDimensionalClassification['voucherIssuanceState'] = 'UNKNOWN';
  if (ledgerIssuedEvents.length > 0 && channelFinalityVerified) {
    if (ledger.voucherRuleApplied.tariffCapActive === true) {
      voucherIssuanceState = 'ISSUED_ON_CHAIN_TARIFF_CAPPED';
    } else if (ledger.voucherRuleApplied.tariffCapActive === false) {
      voucherIssuanceState = 'ISSUED_ON_CHAIN_PRE_TARIFF';
    } else {
      voucherIssuanceState = 'ISSUED_ON_CHAIN';
    }
  } else if (
    (channelFinalityVerified &&
      ((ledger.refundState === 'confirmed_positive' && !refundUnreconciled) ||
        ledger.refundState === 'confirmed_partial' ||
        ledger.refundState === 'confirmed_zero_event')) ||
    (failedOpenEvents.length > 0 && !ch)
  ) {
    voucherIssuanceState = 'NONE_MINTED';
  } else if ((normStatus === 'open' || normStatus === 'settling') && channelFinalityVerified) {
    voucherIssuanceState = 'NOT_ISSUED_YET';
  }

  const severityRank: Record<DiagnosticFinding['severity'], number> = {
    critical: 3,
    warning: 2,
    info: 1,
  };
  const confidenceRank: Record<DiagnosticFinding['confidence'], number> = {
    CONFIRMED: 5,
    CONFLICTING: 4,
    SUPPORTED: 3,
    INCONCLUSIVE: 2,
    UNKNOWN: 1,
  };
  const primary =
    [...findings].sort(
      (a, b) =>
        severityRank[b.severity] - severityRank[a.severity] ||
        confidenceRank[b.confidence] - confidenceRank[a.confidence],
    )[0] ?? null;

  return {
    engineVersion: DIAGNOSTIC_ENGINE_VERSION,
    classifications: {
      channelLifecycleState,
      inferenceExecutionOutcome,
      evidencePublicationState,
      settlementState,
      escrowState,
      voucherIssuanceState,
      rootCauseAssessment: primary ? `${primary.ruleId}: ${primary.title} (${primary.confidence})` : 'UNKNOWN',
    },
    findings,
    primaryFindingRuleId: primary?.ruleId ?? null,
  };
}
