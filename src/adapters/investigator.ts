import { FLOP_TESTNET, VERIFIED_RUNTIMES } from '../protocol/constants.ts';
import { flopscanLink, parseLookupQuery, parseRawBigInt } from '../protocol/identifiers.ts';
import { normalizeInvestigation } from '../evidence/normalizer.ts';
import type {
  ChannelSnapshot,
  EvidenceRecord,
  LifecycleStage,
  MissingDataItem,
  NormalizedInvestigation,
  RuntimeMetadataRef,
} from '../evidence/types.ts';
import {
  fetchBlockByNumber,
  fetchChannelById,
  fetchChannelEvents,
  fetchTransactionByHash,
  type FlopscanChannelEvent,
  type FlopscanChannelResponse,
} from './flopscanClient.ts';
import { callAllowlistedRpc, fetchVerifiedLiveAnchor, type RpcBlockResponse, type RpcRuntimeVersion } from './rpcClient.ts';

function stageForEventName(eventName: string, method: string | null): LifecycleStage {
  const e = eventName.toLowerCase();
  if (e.includes('channelopened') || e.includes('offeraccepted') || e.includes('feeprofilepinned') || e.includes('assuranceclass') || e.includes('calibration')) {
    return 'open';
  }
  if (e.includes('sessionevidence') || e.includes('toplocevidence')) {
    return 'evidence_registration';
  }
  if (e.includes('settlementposted')) {
    return 'settlement_attempt';
  }
  if (e.includes('settled') || e.includes('validatorfee') || e.includes('auditfee') || e.includes('cooperativecredit') || e.includes('ledger.issued')) {
    return 'settlement_finalized';
  }
  if (e.includes('timedoutrefunded')) {
    return 'timeout_refund';
  }
  if (method?.toLowerCase().includes('open')) return 'open';
  return 'activation';
}

function normalizeEventFields(data: Record<string, unknown> | null): Record<string, string | number | boolean | null> {
  if (!data) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === null || typeof v === 'boolean' || typeof v === 'number') {
      out[k] = v;
    } else if (typeof v === 'string') {
      const asBig = parseRawBigInt(v);
      out[k] = asBig !== null && /^[\d,]+$/.test(v.trim()) ? asBig.toString() : v;
    } else {
      out[k] = JSON.stringify(v);
    }
  }
  return out;
}

/**
 * Safely extracts `sla.maxDuration` from an `openChannelWithProfiledOffer` transaction's
 * decoded params array (verified live on FLOPScan 2026-12-26). Never hardcodes defaults.
 */
function extractMaxDurationFromOpenParams(params: unknown): number | null {
  if (!Array.isArray(params) || params.length === 0) return null;
  const first = params[0];
  if (!first || typeof first !== 'object') return null;
  const sla = (first as Record<string, unknown>)['sla'];
  if (!sla || typeof sla !== 'object') return null;
  const md = parseRawBigInt((sla as Record<string, unknown>)['maxDuration']);
  if (md === null || md <= 0n || md > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(md);
}

interface ParentRuntimeInfo {
  parentBlockNumber: number;
  parentBlockHash: string;
  specVersion: number;
}

/**
 * Resolves the execution-time runtime specVersion at the PARENT block (`blockNumber - 1`)
 * as required around runtime-upgrade boundaries.
 * Separates registered fingerprint from actual metadata retrieval and decoding.
 */
async function resolveExecutionParentRuntime(blockNumber: number): Promise<ParentRuntimeInfo | null> {
  const parentBlockNumber = Math.max(0, blockNumber - 1);
  try {
    const parentBlockHash = await callAllowlistedRpc<string>('chain_getBlockHash', [parentBlockNumber], 'official_proxy');
    const rv = await callAllowlistedRpc<RpcRuntimeVersion>('state_getRuntimeVersion', [parentBlockHash], 'official_proxy');
    return { parentBlockNumber, parentBlockHash, specVersion: rv.specVersion };
  } catch {
    return null;
  }
}

function buildRuntimeRef(info: ParentRuntimeInfo): RuntimeMetadataRef {
  const reg = VERIFIED_RUNTIMES.get(info.specVersion);
  return {
    specVersion: info.specVersion,
    executionParentBlockNumber: info.parentBlockNumber,
    executionParentBlockHash: info.parentBlockHash,
    metadataSha256: reg?.metadataSha256 ?? null,
    retrievedMetadataSha256: null,
    metadataRetrieved: false,
    metadataFingerprintVerified: null,
    historicalDecodeSucceeded: false,
    metadataRole: 'execution_parent_block',
    verified: false,
    notes: reg?.metadataSha256
      ? 'Registry fingerprint known; raw metadata blob was NOT fetched and SCALE decoding was NOT performed.'
      : 'Runtime spec not in static fingerprint registry.',
  };
}

function buildChannelSnapshot(
  ch: FlopscanChannelResponse,
  maxDurationBlocks: number | null,
  maxDurationSource: ChannelSnapshot['maxDurationSource'],
): ChannelSnapshot {
  return {
    channelId: ch.channelId,
    agent: ch.agent ?? null,
    miner: ch.miner ?? null,
    escrowRaw: parseRawBigInt(ch.escrow)?.toString() ?? null,
    status: ch.status ?? null,
    paymentStatus: ch.paymentStatus ?? null,
    evidenceStatus: ch.evidenceStatus ?? null,
    timeoutPath: ch.timeoutPath ?? null,
    timeoutReason: ch.timeoutReason ? JSON.stringify(ch.timeoutReason) : null,
    observationHead:
      ch.observationHead === 'finalized'
        ? 'finalized'
        : ch.observationHead === 'best'
          ? 'best'
          : 'unknown',
    marketKind: ch.marketKind ?? null,
    assuranceTier: ch.assuranceTier ?? null,
    calibrationVersion: ch.calibrationVersion ?? null,
    capGflopsPerSec: ch.capGflopsPerSec ?? null,
    modelHash: ch.modelHash ?? null,
    measuredRoot: ch.measuredRoot ?? null,
    finalRoot: ch.finalRoot ?? null,
    verifierRef: ch.verifierRef ?? null,
    openedBlock: ch.openedBlock ?? null,
    statusBlockNumber: ch.statusBlockNumber ?? null,
    maxDurationBlocks,
    maxDurationSource: maxDurationBlocks !== null ? maxDurationSource : 'unknown',
    lastAttestedAtBlock: null,
    challengeEndBlock: ch.challengeEnd ?? null,
    openedAtMs: ch.openedAt ?? null,
    updatedAtMs: ch.updatedAt ?? null,
    minerPaidRaw: parseRawBigInt(ch.minerPaid)?.toString() ?? null,
    burnedRaw: parseRawBigInt(ch.burned)?.toString() ?? null,
    refundedRaw: parseRawBigInt(ch.refunded)?.toString() ?? null,
    aggregateGnRaw: parseRawBigInt(ch.aggregateGn)?.toString() ?? null,
    cooperative: typeof ch.cooperative === 'boolean' ? ch.cooperative : null,
  };
}

function mapChannelEvents(
  events: FlopscanChannelEvent[],
  parentRtByBlock: Map<number, ParentRuntimeInfo>,
): EvidenceRecord[] {
  return events.map((ev, i) => {
    const pRt = parentRtByBlock.get(ev.blockNumber) ?? null;
    const regKnown = pRt ? Boolean(VERIFIED_RUNTIMES.get(pRt.specVersion)?.metadataSha256) : null;
    return {
      id: `ev-${ev.blockNumber}-${ev.extrinsicIndex ?? i}-${ev.eventIndex ?? i}`,
      stage: stageForEventName(ev.event, ev.callMethod),
      title: ev.event,
      summary: `${ev.event} via ${ev.callSection ?? 'unknown'}.${ev.callMethod ?? 'unknown'} at block #${ev.blockNumber.toLocaleString('en-US')}`,
      provenance: ev.observationHead === 'finalized' ? 'finalized_chain' : 'best_chain_unfinalized',
      source: 'FLOPScan Indexer API',
      sourceUrl: ev.extrinsicHash ? flopscanLink('tx', ev.extrinsicHash) ?? undefined : undefined,
      blockNumber: ev.blockNumber,
      blockHash: ev.blockHash,
      timestampMs: ev.timestamp,
      extrinsicIndex: ev.extrinsicIndex,
      eventIndex: ev.eventIndex,
      eventIndexScope: 'block',
      extrinsicHash: ev.extrinsicHash,
      runtimeSpecVersion: pRt?.specVersion ?? null,
      executionParentBlockNumber: pRt?.parentBlockNumber ?? null,
      registeredFingerprintKnown: regKnown,
      metadataRetrieved: false,
      metadataFingerprintVerified: null,
      historicalDecodeSucceeded: false,
      observationHead:
        ev.observationHead === 'finalized' ? 'finalized' : ev.observationHead === 'best' ? 'best' : 'unknown',
      section: ev.callSection,
      method: ev.callMethod,
      eventName: ev.event,
      success: true,
      attributionVerified: true,
      fields: normalizeEventFields(ev.data),
    };
  });
}

function emptyInvestigation(
  query: string,
  outcome: NormalizedInvestigation['lookup']['outcome'],
  message: string,
  checkedSources: string[],
  anchorOverrides?: Partial<NormalizedInvestigation['anchor']>,
): NormalizedInvestigation {
  return normalizeInvestigation({
    id: `inv-${Date.now()}`,
    isSynthetic: false,
    title: `Investigation: ${query}`,
    anchor: {
      networkId: FLOP_TESTNET.id,
      chainName: FLOP_TESTNET.displayName,
      expectedGenesisHash: FLOP_TESTNET.genesisHash,
      observedGenesisHash: null,
      genesisMatches: null,
      finalizedBlockNumber: null,
      finalizedBlockHash: null,
      runtimeSpecVersion: null,
      runtimeSpecName: null,
      transactionVersion: null,
      metadataSha256: null,
      finalityTrustModel: 'rpc_reported_not_independently_verified',
      observedAtIso: new Date().toISOString(),
      ...anchorOverrides,
    },
    lookup: {
      outcome,
      queryDisplay: query,
      checkedSources,
      message,
    },
    channel: null,
    targetTxHash: null,
    runtimeRefs: [],
    rawObservations: [],
    evidence: [],
    conflicts: [],
    missingData: [
      {
        id: 'missing-primary',
        field: 'Target session/extrinsic evidence',
        reason: message,
        impact: 'Diagnostic conclusions cannot be established without authoritative observations.',
        recommendedReadOnlyCheck: 'Retry when endpoint is reachable, supply block:extrinsicIndex, or replay an offline evidence bundle.',
      },
    ],
    redactions: [],
    duplicateCount: 0,
    outOfOrderDetected: false,
    flags: {},
  });
}

/**
 * Runs a live, strictly read-only investigation using official FLOP endpoints ONLY.
 * - Resolves execution-time runtime at parent blocks (`blockNumber - 1`).
 * - Never marks metadata verified solely from a static registry fingerprint.
 * - Extracts `sla.maxDuration` from the real opening extrinsic when available; never hardcodes 3600.
 * - Distinguishes tx-local vs canonical block event indices and verifies voucher attribution.
 */
export async function runLiveInvestigation(
  input: string,
  hint: 'auto' | 'channel_id' | 'tx_hash' = 'auto',
): Promise<NormalizedInvestigation> {
  const parsed = parseLookupQuery(input, hint);
  if (parsed.kind === 'invalid') {
    return emptyInvestigation(input, 'invalid_identifier', parsed.reason, []);
  }
  if (parsed.kind === 'hex32_ambiguous') {
    return emptyInvestigation(
      parsed.hex32,
      'invalid_identifier',
      '32-byte hex could be either a Channel ID or a Transaction Hash. Select an explicit lookup mode (Channel ID or Tx Hash).',
      [],
    );
  }

  const checkedSources: string[] = [];
  let anchorBase: Partial<NormalizedInvestigation['anchor']> = {};
  try {
    const live = await fetchVerifiedLiveAnchor('official_proxy');
    checkedSources.push('testnet.flop.network (via official RPC proxy)');
    const knownMeta = VERIFIED_RUNTIMES.get(live.runtimeVersion.specVersion)?.metadataSha256 ?? null;
    anchorBase = {
      chainName: live.chainName,
      observedGenesisHash: live.genesisHash,
      genesisMatches: live.genesisMatches,
      finalizedBlockNumber: live.finalizedBlockNumber,
      finalizedBlockHash: live.finalizedBlockHash,
      runtimeSpecVersion: live.runtimeVersion.specVersion,
      runtimeSpecName: live.runtimeVersion.specName,
      transactionVersion: live.runtimeVersion.transactionVersion,
      metadataSha256: knownMeta,
      observedAtIso: live.observedAtIso,
    };
  } catch {
    checkedSources.push('testnet.flop.network (unreachable / proxy unavailable)');
  }

  // ── Mode 1: Channel ID ──────────────────────────────────────────────────────
  if (parsed.kind === 'channel_id') {
    checkedSources.push('testnet.flopscan.io/api/compute-channels');
    const chRes = await fetchChannelById(parsed.channelId);
    if (!chRes.ok) {
      return emptyInvestigation(
        parsed.channelId,
        chRes.kind === 'not_found' ? 'no_match_in_range' : 'rpc_unavailable',
        chRes.kind === 'not_found'
          ? 'No channel matching this ID was found in the FLOPScan indexer.'
          : chRes.message,
        checkedSources,
        anchorBase,
      );
    }

    const evRes = await fetchChannelEvents(parsed.channelId, 80);
    const events = evRes.ok ? evRes.data.data : [];

    // Resolve execution-time PARENT block runtime for up to 4 distinct event blocks
    const parentRtByBlock = new Map<number, ParentRuntimeInfo>();
    const uniqueBlocks = Array.from(new Set(events.map((e) => e.blockNumber))).slice(0, 4);
    for (const bn of uniqueBlocks) {
      const pRt = await resolveExecutionParentRuntime(bn);
      if (pRt) parentRtByBlock.set(bn, pRt);
    }

    const evidence = mapChannelEvents(events, parentRtByBlock);

    // Fetch opening tx to extract real `sla.maxDuration` (NEVER hardcode 3600!) & open tx fee
    let maxDurationBlocks: number | null = null;
    let maxDurationSource: ChannelSnapshot['maxDurationSource'] = 'unknown';
    const openEv = events.find((e) => e.event === 'computeChannel.ChannelOpened' && e.extrinsicHash);
    if (openEv?.extrinsicHash) {
      const openTx = await fetchTransactionByHash(openEv.extrinsicHash);
      if (openTx.ok) {
        const extracted = extractMaxDurationFromOpenParams(openTx.data.params);
        if (extracted !== null) {
          maxDurationBlocks = extracted;
          maxDurationSource = 'open_tx_sla';
        }
        const openRt = parentRtByBlock.get(openTx.data.blockNumber);
        for (let i = 0; i < openTx.data.events.length; i++) {
          const ev = openTx.data.events[i];
          if (ev?.section === 'transactionPayment' && ev.method === 'TransactionFeePaid') {
            evidence.push({
              id: `opentx-${openTx.data.blockNumber}-${i}`,
              stage: 'open',
              title: 'transactionPayment.TransactionFeePaid (open)',
              summary: `Open extrinsic fee at block #${openTx.data.blockNumber.toLocaleString('en-US')}`,
              provenance: openEv.observationHead === 'finalized' ? 'finalized_chain' : 'best_chain_unfinalized',
              source: 'FLOPScan Transaction Events API',
              sourceUrl: flopscanLink('tx', openEv.extrinsicHash) ?? undefined,
              blockNumber: openTx.data.blockNumber,
              blockHash: openTx.data.blockHash,
              timestampMs: openTx.data.timestamp,
              extrinsicIndex: openEv.extrinsicIndex,
              eventIndex: i,
              eventIndexScope: 'transaction',
              extrinsicHash: openEv.extrinsicHash,
              runtimeSpecVersion: openRt?.specVersion ?? null,
              executionParentBlockNumber: openRt?.parentBlockNumber ?? null,
              registeredFingerprintKnown: openRt ? Boolean(VERIFIED_RUNTIMES.get(openRt.specVersion)?.metadataSha256) : null,
              metadataRetrieved: false,
              metadataFingerprintVerified: null,
              historicalDecodeSucceeded: false,
              observationHead:
                openEv.observationHead === 'finalized' ? 'finalized' : openEv.observationHead === 'best' ? 'best' : 'unknown',
              section: ev.section,
              method: ev.method,
              eventName: `${ev.section}.${ev.method}`,
              success: openTx.data.success,
              attributionVerified: true,
              fields: normalizeEventFields(ev.data),
            });
          }
        }
      }
    }

    const chSnap = buildChannelSnapshot(chRes.data, maxDurationBlocks, maxDurationSource);

    // Bounded single re-anchor if indexed channel/event block exceeds initially fetched anchor
    const maxObservedBlock = Math.max(
      chSnap.statusBlockNumber ?? 0,
      ...events.map((e) => e.blockNumber),
    );
    if (
      anchorBase.finalizedBlockNumber !== undefined &&
      anchorBase.finalizedBlockNumber !== null &&
      maxObservedBlock > anchorBase.finalizedBlockNumber
    ) {
      try {
        const refreshed = await fetchVerifiedLiveAnchor('official_proxy');
        if (refreshed.finalizedBlockNumber > anchorBase.finalizedBlockNumber) {
          anchorBase = {
            ...anchorBase,
            finalizedBlockNumber: refreshed.finalizedBlockNumber,
            finalizedBlockHash: refreshed.finalizedBlockHash,
            runtimeSpecVersion: refreshed.runtimeVersion.specVersion,
            transactionVersion: refreshed.runtimeVersion.transactionVersion,
            observedAtIso: refreshed.observedAtIso,
          };
        }
      } catch {
        // Leave original anchor; normalizer will explicitly mark beyondAnchor records
      }
    }

    // Fetch settlement tx events (TransactionFeePaid + attributed ledger.Issued vouchers)
    const settleTxHash = chRes.data.settlement?.extrinsicHash ?? null;
    if (settleTxHash) {
      const txRes = await fetchTransactionByHash(settleTxHash);
      if (txRes.ok) {
        const settleCountInTx = txRes.data.events.filter(
          (ev) => ev.section === 'computeChannel' && ev.method === 'Settled',
        ).length;
        const singleChannelTx = settleCountInTx === 1;
        const sRt = parentRtByBlock.get(txRes.data.blockNumber);
        // Never inherit channel-level finality for a tx event whose block exceeds finalized anchor
        const txEventHead: EvidenceRecord['observationHead'] =
          anchorBase.finalizedBlockNumber !== undefined &&
          anchorBase.finalizedBlockNumber !== null &&
          txRes.data.blockNumber > anchorBase.finalizedBlockNumber
            ? 'best'
            : chSnap.observationHead;
        for (let i = 0; i < txRes.data.events.length; i++) {
          const ev = txRes.data.events[i];
          if (!ev) continue;
          if (
            (ev.section === 'transactionPayment' && ev.method === 'TransactionFeePaid') ||
            (ev.section === 'ledger' && ev.method === 'Issued')
          ) {
            evidence.push({
              id: `txev-${txRes.data.blockNumber}-${i}`,
              stage: 'settlement_finalized',
              title: `${ev.section}.${ev.method}`,
              summary: `${ev.section}.${ev.method} in settlement extrinsic at block #${txRes.data.blockNumber.toLocaleString('en-US')}`,
              provenance: txEventHead === 'finalized' ? 'finalized_chain' : 'best_chain_unfinalized',
              source: 'FLOPScan Transaction Events API',
              sourceUrl: flopscanLink('tx', settleTxHash) ?? undefined,
              blockNumber: txRes.data.blockNumber,
              blockHash: txRes.data.blockHash,
              timestampMs: txRes.data.timestamp,
              extrinsicIndex: chRes.data.settlement?.extrinsicIndex ?? null,
              eventIndex: i,
              eventIndexScope: 'transaction',
              extrinsicHash: settleTxHash,
              runtimeSpecVersion: sRt?.specVersion ?? null,
              executionParentBlockNumber: sRt?.parentBlockNumber ?? null,
              registeredFingerprintKnown: sRt ? Boolean(VERIFIED_RUNTIMES.get(sRt.specVersion)?.metadataSha256) : null,
              metadataRetrieved: false,
              metadataFingerprintVerified: null,
              historicalDecodeSucceeded: false,
              observationHead: txEventHead,
              section: ev.section,
              method: ev.method,
              eventName: `${ev.section}.${ev.method}`,
              success: txRes.data.success,
              attributionVerified: ev.section === 'ledger' ? singleChannelTx : true,
              fields: normalizeEventFields(ev.data),
            });
          }
        }
      }
    }

    const runtimeRefs: RuntimeMetadataRef[] = Array.from(parentRtByBlock.values()).map(buildRuntimeRef);

    const missingData: MissingDataItem[] = [];
    if (!evRes.ok) {
      missingData.push({
        id: 'missing-events',
        field: 'Channel event timeline',
        reason: evRes.message,
        impact: 'Event-level reconciliation and timeline may be incomplete.',
        recommendedReadOnlyCheck: 'Retry channel events lookup or inspect block directly.',
      });
    }
    if (chSnap.status?.toLowerCase() === 'open' && maxDurationBlocks === null) {
      missingData.push({
        id: 'missing-max-duration',
        field: 'Expiry assessment unavailable (maxDuration)',
        reason: 'Channel maxDuration was not returned by FLOPScan snapshot or opening extrinsic params.',
        impact: 'Cannot determine whether an Open channel is past its SLA expiry.',
        recommendedReadOnlyCheck: 'Inspect openChannelWithProfiledOffer params or decode ComputeChannel::Channels(id) on official archive RPC.',
      });
    }
    missingData.push({
      id: 'missing-last-attested',
      field: 'On-chain last_attested_at storage field',
      reason: 'FLOPScan does not expose last_attested_at and raw SCALE storage decoding is not enabled in-browser.',
      impact: 'Automated worker attestation-staleness checks cannot be computed from indexer data alone.',
      recommendedReadOnlyCheck: 'Read ComputeChannel::Channels(id) directly with matching runtime metadata.',
    });
    missingData.push({
      id: 'missing-offchain-logs',
      field: 'Local SDK/worker diagnostic logs',
      reason: 'On-chain records do not include client transport drops, DA timeout traces, or signer fences.',
      impact: 'Root cause of failed/expired sessions cannot always be attributed from chain data alone.',
      recommendedReadOnlyCheck: 'Import sanitized SDK/CLI or miner worker logs locally in-browser.',
    });

    return normalizeInvestigation({
      id: `live-ch-${parsed.channelId.slice(0, 12)}`,
      isSynthetic: false,
      title: `Channel ${parsed.channelId.slice(0, 12)}…`,
      anchor: {
        networkId: FLOP_TESTNET.id,
        chainName: FLOP_TESTNET.displayName,
        expectedGenesisHash: FLOP_TESTNET.genesisHash,
        observedGenesisHash: null,
        genesisMatches: null,
        finalizedBlockNumber: null,
        finalizedBlockHash: null,
        runtimeSpecVersion: null,
        runtimeSpecName: null,
        transactionVersion: null,
        metadataSha256: null,
        finalityTrustModel: 'rpc_reported_not_independently_verified',
        observedAtIso: new Date().toISOString(),
        ...anchorBase,
      },
      lookup: {
        outcome: 'found',
        queryDisplay: parsed.channelId,
        checkedSources,
        message: `Loaded live channel snapshot and ${evidence.length} event record(s).`,
      },
      channel: chSnap,
      targetTxHash: settleTxHash,
      runtimeRefs,
      rawObservations: [
        {
          id: 'obs-channel',
          source: chRes.sourceUrl,
          provenance: 'indexer_api',
          capturedAtIso: new Date().toISOString(),
          summary: `FLOPScan channel snapshot (${chSnap.status ?? 'unknown'}, head=${chSnap.observationHead})`,
          payload: chRes.data as unknown as Record<string, unknown>,
        },
      ],
      evidence,
      conflicts: [],
      missingData,
      redactions: [],
      duplicateCount: 0,
      outOfOrderDetected: false,
      flags: {},
    });
  }

  // ── Mode 2: Transaction Hash ────────────────────────────────────────────────
  if (parsed.kind === 'tx_hash') {
    checkedSources.push('testnet.flopscan.io/api/transactions');
    const txRes = await fetchTransactionByHash(parsed.txHash);
    if (!txRes.ok) {
      return emptyInvestigation(
        parsed.txHash,
        txRes.kind === 'not_found'
          ? 'no_match_in_range'
          : txRes.kind === 'cors_or_unavailable'
            ? 'unsupported_lookup'
            : 'rpc_unavailable',
        txRes.kind === 'cors_or_unavailable'
          ? 'Direct Substrate RPC does not support historical lookup by transaction hash, and the FLOPScan relay is unavailable on this host. Supply <blockNumber>:<extrinsicIndex> or replay an offline bundle.'
          : txRes.message,
        checkedSources,
        anchorBase,
      );
    }

    const tx = txRes.data;
    const pRt = await resolveExecutionParentRuntime(tx.blockNumber);
    const settleCountInTx = tx.events.filter(
      (ev) => ev.section === 'computeChannel' && ev.method === 'Settled',
    ).length;

    const evidence: EvidenceRecord[] = tx.events.map((ev, i) => ({
      id: `tx-${tx.blockNumber}-ev-${i}`,
      stage: stageForEventName(`${ev.section}.${ev.method}`, tx.method),
      title: `${ev.section}.${ev.method}`,
      summary: `${ev.section}.${ev.method} from ${tx.section}.${tx.method} (${tx.success ? 'success' : 'failed'})`,
      provenance: 'indexer_api',
      source: 'FLOPScan Transaction API',
      sourceUrl: flopscanLink('tx', tx.hash) ?? undefined,
      blockNumber: tx.blockNumber,
      blockHash: tx.blockHash,
      timestampMs: tx.timestamp,
      extrinsicIndex: null,
      eventIndex: i,
      eventIndexScope: 'transaction',
      extrinsicHash: tx.hash,
      runtimeSpecVersion: pRt?.specVersion ?? null,
      executionParentBlockNumber: pRt?.parentBlockNumber ?? null,
      registeredFingerprintKnown: pRt ? Boolean(VERIFIED_RUNTIMES.get(pRt.specVersion)?.metadataSha256) : null,
      metadataRetrieved: false,
      metadataFingerprintVerified: null,
      historicalDecodeSucceeded: false,
      observationHead: 'unknown',
      section: ev.section,
      method: ev.method,
      eventName: `${ev.section}.${ev.method}`,
      success: tx.success,
      attributionVerified: ev.section === 'ledger' ? settleCountInTx === 1 : true,
      fields: normalizeEventFields(ev.data),
    }));

    return normalizeInvestigation({
      id: `live-tx-${tx.hash.slice(0, 12)}`,
      isSynthetic: false,
      title: `Extrinsic ${tx.section}.${tx.method}`,
      anchor: {
        networkId: FLOP_TESTNET.id,
        chainName: FLOP_TESTNET.displayName,
        expectedGenesisHash: FLOP_TESTNET.genesisHash,
        observedGenesisHash: null,
        genesisMatches: null,
        finalizedBlockNumber: null,
        finalizedBlockHash: null,
        runtimeSpecVersion: null,
        runtimeSpecName: null,
        transactionVersion: null,
        metadataSha256: null,
        finalityTrustModel: 'rpc_reported_not_independently_verified',
        observedAtIso: new Date().toISOString(),
        ...anchorBase,
      },
      lookup: {
        outcome: 'found',
        queryDisplay: tx.hash,
        checkedSources,
        message: `Loaded transaction ${tx.section}.${tx.method} at block #${tx.blockNumber.toLocaleString('en-US')} with ${evidence.length} event(s).`,
      },
      channel: null,
      targetTxHash: tx.hash,
      runtimeRefs: pRt ? [buildRuntimeRef(pRt)] : [],
      rawObservations: [
        {
          id: 'obs-tx',
          source: txRes.sourceUrl,
          provenance: 'indexer_api',
          capturedAtIso: new Date().toISOString(),
          summary: `FLOPScan tx detail (${tx.section}.${tx.method})`,
          payload: tx as unknown as Record<string, unknown>,
        },
      ],
      evidence,
      conflicts: [],
      missingData: [
        {
          id: 'missing-finality-tag',
          field: 'Transaction finality confirmation',
          reason: 'FLOPScan /api/transactions/{hash} does not return observationHead.',
          impact: 'Verify blockHash matches finalized canonical chain.',
          recommendedReadOnlyCheck: `Compare chain_getBlockHash(${tx.blockNumber}) against ${tx.blockHash}.`,
        },
      ],
      redactions: [],
      duplicateCount: 0,
      outOfOrderDetected: false,
      flags: {},
    });
  }

  // ── Mode 3 & 4: Block Number / Hash + Extrinsic Index ───────────────────────
  let targetBlockHash: string | null = null;
  let targetBlockNumber: number | null = null;
  if (parsed.kind === 'block_extrinsic') {
    targetBlockNumber = parsed.blockNumber;
    try {
      targetBlockHash = await callAllowlistedRpc<string | null>(
        'chain_getBlockHash',
        [parsed.blockNumber],
        'official_proxy',
      );
      if (!targetBlockHash) {
        return emptyInvestigation(
          parsed.raw,
          'no_match_in_range',
          `Block #${parsed.blockNumber.toLocaleString('en-US')} does not exist yet on FLOP Testnet.`,
          checkedSources,
          anchorBase,
        );
      }
    } catch (e) {
      return emptyInvestigation(
        parsed.raw,
        'rpc_unavailable',
        `Unable to resolve block hash via official archive RPC: ${e instanceof Error ? e.message : 'unknown error'}`,
        checkedSources,
        anchorBase,
      );
    }
  } else {
    targetBlockHash = parsed.blockHash;
  }

  let blockData: RpcBlockResponse | null = null;
  let pRt: ParentRuntimeInfo | null = null;
  try {
    blockData = await callAllowlistedRpc<RpcBlockResponse>('chain_getBlock', [targetBlockHash], 'official_proxy');
    targetBlockNumber = Number.parseInt(blockData.block.header.number, 16);
    pRt = await resolveExecutionParentRuntime(targetBlockNumber);
  } catch (e) {
    return emptyInvestigation(
      parsed.raw,
      'historical_unavailable',
      `Official archive RPC could not read block ${targetBlockHash}: ${e instanceof Error ? e.message : 'unknown error'}`,
      checkedSources,
      anchorBase,
    );
  }

  const extCount = blockData.block.extrinsics.length;
  if (parsed.extrinsicIndex >= extCount) {
    return emptyInvestigation(
      parsed.raw,
      'confirmed_absence_at_block',
      `Confirmed absence: block #${targetBlockNumber?.toLocaleString('en-US')} contains ${extCount} extrinsic(s) (0..${Math.max(0, extCount - 1)}); index ${parsed.extrinsicIndex} does not exist.`,
      checkedSources,
      anchorBase,
    );
  }

  const rawExt = blockData.block.extrinsics[parsed.extrinsicIndex] ?? '';
  let decodedNote = 'Raw SCALE extrinsic retrieved directly from official archive RPC (metadata SHA-256 fingerprint alone does not provide full SCALE decoding).';
  if (targetBlockNumber !== null) {
    const fsBlock = await fetchBlockByNumber(targetBlockNumber);
    if (fsBlock.ok) {
      decodedNote = 'Block verified via official RPC and supplemented with FLOPScan block metadata.';
    }
  }

  const evidence: EvidenceRecord[] = [
    {
      id: `blk-${targetBlockNumber}-ext-${parsed.extrinsicIndex}`,
      stage: 'activation',
      title: `Extrinsic #${parsed.extrinsicIndex} in block #${targetBlockNumber?.toLocaleString('en-US')}`,
      summary: `${decodedNote} Byte length: ${(rawExt.length - 2) / 2} bytes.`,
      provenance: 'finalized_chain',
      source: 'testnet.flop.network (chain_getBlock)',
      sourceUrl: targetBlockNumber !== null ? flopscanLink('block', targetBlockNumber) ?? undefined : undefined,
      blockNumber: targetBlockNumber,
      blockHash: targetBlockHash,
      timestampMs: null,
      extrinsicIndex: parsed.extrinsicIndex,
      eventIndex: null,
      eventIndexScope: 'unknown',
      extrinsicHash: null,
      runtimeSpecVersion: pRt?.specVersion ?? null,
      executionParentBlockNumber: pRt?.parentBlockNumber ?? null,
      registeredFingerprintKnown: pRt ? Boolean(VERIFIED_RUNTIMES.get(pRt.specVersion)?.metadataSha256) : null,
      metadataRetrieved: false,
      metadataFingerprintVerified: null,
      historicalDecodeSucceeded: false,
      observationHead:
        anchorBase.finalizedBlockNumber !== undefined &&
        anchorBase.finalizedBlockNumber !== null &&
        targetBlockNumber !== null &&
        targetBlockNumber <= anchorBase.finalizedBlockNumber
          ? 'finalized'
          : 'best',
      section: null,
      method: null,
      eventName: 'chain.extrinsic',
      success: null,
      fields: {
        extrinsicByteLength: Math.max(0, (rawExt.length - 2) / 2),
        blockExtrinsicCount: extCount,
        rawPrefix: rawExt.slice(0, 26),
      },
    },
  ];

  return normalizeInvestigation({
    id: `live-blk-${targetBlockNumber}-${parsed.extrinsicIndex}`,
    isSynthetic: false,
    title: `Block #${targetBlockNumber?.toLocaleString('en-US')} / Extrinsic #${parsed.extrinsicIndex}`,
    anchor: {
      networkId: FLOP_TESTNET.id,
      chainName: FLOP_TESTNET.displayName,
      expectedGenesisHash: FLOP_TESTNET.genesisHash,
      observedGenesisHash: null,
      genesisMatches: null,
      finalizedBlockNumber: null,
      finalizedBlockHash: null,
      runtimeSpecVersion: null,
      runtimeSpecName: null,
      transactionVersion: null,
      metadataSha256: null,
      finalityTrustModel: 'rpc_reported_not_independently_verified',
      observedAtIso: new Date().toISOString(),
      ...anchorBase,
    },
    lookup: {
      outcome: 'found',
      queryDisplay: parsed.raw,
      checkedSources,
      checkedBlockRange: { from: targetBlockNumber, to: targetBlockNumber },
      message: `Verified extrinsic ${parsed.extrinsicIndex} of ${extCount} at block #${targetBlockNumber?.toLocaleString('en-US')} (parent execution RT ${pRt?.specVersion ?? 'UNKNOWN'}).`,
    },
    channel: null,
    targetTxHash: null,
    runtimeRefs: pRt ? [buildRuntimeRef(pRt)] : [],
    rawObservations: [
      {
        id: 'obs-block',
        source: 'testnet.flop.network',
        provenance: 'live_rpc_observation',
        capturedAtIso: new Date().toISOString(),
        summary: `Archive RPC block header & extrinsic count (${extCount})`,
        payload: {
          blockNumber: targetBlockNumber,
          blockHash: targetBlockHash,
          parentExecutionRuntimeSpec: pRt?.specVersion ?? null,
          parentExecutionBlockNumber: pRt?.parentBlockNumber ?? null,
          extrinsicIndex: parsed.extrinsicIndex,
          extrinsicByteLength: Math.max(0, (rawExt.length - 2) / 2),
        },
      },
    ],
    evidence,
    conflicts: [],
    missingData: [
      {
        id: 'missing-scale-decode',
        field: 'Decoded extrinsic call & System.Events',
        reason: 'Raw archive RPC returns SCALE-encoded bytes; full event/dispatch decoding requires retrieved matching metadata.',
        impact: 'Financial amounts and channel events are UNKNOWN until decoded.',
        recommendedReadOnlyCheck: 'Look up the block in FLOPScan or supply an offline decoded evidence bundle.',
      },
    ],
    redactions: [],
    duplicateCount: 0,
    outOfOrderDetected: false,
    flags: {},
  });
}
