import { FLOP_TESTNET } from '../protocol/constants.ts';
import type {
  ChannelSnapshot,
  ConflictRecord,
  EvidenceRecord,
  InvestigationAnchor,
  NormalizedInvestigation,
} from './types.ts';

/**
 * Single authoritative check for whether an individual evidence record is
 * finalized and consistent with the investigation's finalized anchor.
 * Never inherits channel-level finality for individual unfinalized records.
 */
export function isRecordFinalizedAtAnchor(
  rec: EvidenceRecord,
  anchor: InvestigationAnchor,
): { eligible: boolean; reason?: string } {
  if (rec.provenance === 'imported_log' || rec.provenance === 'derived_conclusion') {
    return { eligible: false, reason: 'Off-chain/derived record cannot serve as finalized chain evidence.' };
  }
  if (anchor.genesisMatches !== true) {
    return { eligible: false, reason: 'Network genesis hash is unverified or mismatched.' };
  }
  if (anchor.finalizedBlockNumber === null || !anchor.finalizedBlockHash) {
    return { eligible: false, reason: 'Investigation lacks a verified finalized block anchor.' };
  }
  if (rec.observationHead !== 'finalized') {
    return {
      eligible: false,
      reason: `Event observationHead is "${rec.observationHead}" (not finalized).`,
    };
  }
  if (rec.blockNumber === null) {
    return { eligible: false, reason: 'Event is missing canonical blockNumber.' };
  }
  if (rec.blockNumber > anchor.finalizedBlockNumber) {
    return {
      eligible: false,
      reason: `Event block #${rec.blockNumber.toLocaleString('en-US')} exceeds investigation finalized anchor #${anchor.finalizedBlockNumber.toLocaleString('en-US')}.`,
    };
  }
  if (
    rec.blockNumber === anchor.finalizedBlockNumber &&
    rec.blockHash !== null &&
    rec.blockHash.toLowerCase() !== anchor.finalizedBlockHash.toLowerCase()
  ) {
    return {
      eligible: false,
      reason: `Event blockHash at anchor #${anchor.finalizedBlockNumber.toLocaleString('en-US')} conflicts with finalized anchor blockHash.`,
    };
  }
  return { eligible: true };
}

/**
 * Checks whether a channel snapshot itself is finalized and consistent with the anchor.
 */
export function isChannelFinalizedAtAnchor(
  channel: ChannelSnapshot | null,
  anchor: InvestigationAnchor,
  conflicts: ConflictRecord[],
): boolean {
  if (!channel) return false;
  if (conflicts.some((c) => c.severity === 'critical')) return false;
  if (anchor.genesisMatches !== true) return false;
  if (anchor.finalizedBlockNumber === null || !anchor.finalizedBlockHash) return false;
  if (channel.observationHead !== 'finalized') return false;
  if (channel.openedBlock !== null && channel.openedBlock > anchor.finalizedBlockNumber) {
    return false;
  }
  if (channel.statusBlockNumber !== null && channel.statusBlockNumber > anchor.finalizedBlockNumber) {
    return false;
  }
  return true;
}

/**
 * Extracts a canonical semantic payload signature for event types where two
 * distinct records can share the same block, extrinsic, and timestamp.
 */
function semanticPayloadKey(e: EvidenceRecord): string {
  const f = e.fields;
  const pick = (k: string) => (f[k] === undefined || f[k] === null ? '' : String(f[k]).toLowerCase());
  switch (e.eventName) {
    case 'ledger.Issued':
      return `inst=${pick('instrument')}|ben=${pick('beneficiary')}|units=${pick('units')}`;
    case 'assets.Issued':
      return `asset=${pick('assetId')}|owner=${pick('owner')}|amt=${pick('amount')}`;
    case 'computeChannel.ValidatorFeeAccrued':
      return `ch=${pick('channelId')}|acct=${pick('feeAccount')}|src=${pick('source')}|amt=${pick('amount')}`;
    case 'computeChannel.AuditFeeEarmarked':
      return `ch=${pick('channelId')}|amt=${pick('amount')}`;
    case 'computeChannel.Settled':
      return `ch=${pick('channelId')}|paid=${pick('minerPaid')}|burn=${pick('burned')}|gn=${pick('aggregateGn')}`;
    case 'computeChannel.TimedOutRefunded':
      return `ch=${pick('channelId')}|ref=${pick('refunded')}`;
    case 'transactionPayment.TransactionFeePaid':
      return `who=${pick('who')}|fee=${pick('actualFee')}|tip=${pick('tip')}`;
    case 'computeChannel.SessionEvidenceRegistered':
      return `ch=${pick('channelId')}|slot=${pick('slot')}|comm=${pick('commitment')}`;
    case 'computeChannel.ToplocEvidenceSubmitted':
      return `ch=${pick('channelId')}|ref=${pick('commitmentRef')}|turns=${pick('turnsCommitted')}`;
    default:
      return `${e.title}|${e.summary}`;
  }
}

interface DedupIdentity {
  key: string | null;
  positionKey: string | null;
  ambiguous: boolean;
}

/**
 * Builds a reliable deduplication identity incorporating block identity,
 * extrinsic hash, event index scope (`block` vs `transaction`), and semantic payload.
 *
 * Returns `key: null` (with `ambiguous: true`) when identity is insufficient so
 * distinct events sharing a timestamp are NEVER collapsed.
 */
function buildEvidenceIdentity(e: EvidenceRecord): DedupIdentity {
  const scope = e.eventIndexScope ?? (e.extrinsicIndex !== null ? 'block' : 'unknown');
  const sem = semanticPayloadKey(e);
  const evName = e.eventName ?? e.stage;

  // 1. Canonical block-level event index + block hash (strongest cross-source identity)
  if (e.blockHash && scope === 'block' && e.eventIndex !== null && e.eventName) {
    const pos = `blk:${e.blockHash.toLowerCase()}:ev:${e.eventIndex}:${evName}`;
    return { key: `${pos}|${sem}`, positionKey: pos, ambiguous: false };
  }

  // 2. Canonical block-level event index + block number + extrinsic index
  if (
    e.blockNumber !== null &&
    e.extrinsicIndex !== null &&
    e.eventIndex !== null &&
    scope === 'block' &&
    e.eventName
  ) {
    const pos = `blknum:${e.blockNumber}:ext:${e.extrinsicIndex}:ev:${e.eventIndex}:${evName}`;
    return { key: `${pos}|${sem}`, positionKey: pos, ambiguous: false };
  }

  // 3. Transaction-local event index + extrinsic hash (unambiguous within one tx)
  if (e.extrinsicHash && e.eventIndex !== null && e.eventName) {
    const pos = `tx:${e.extrinsicHash.toLowerCase()}:txev:${e.eventIndex}:${evName}`;
    return { key: `${pos}|${sem}`, positionKey: pos, ambiguous: false };
  }

  // 4. Imported log with explicit source + lineNumber (local file identity)
  if (e.provenance === 'imported_log') {
    return {
      key: `log:${e.source}:${e.timestampMs ?? 'na'}:${e.title}:${e.summary}`,
      positionKey: null,
      ambiguous: false,
    };
  }

  // 5. Missing extrinsic/event index -> DO NOT collapse by timestamp + eventName!
  //    Only fold if exact same semantic payload AND same block/tx hash from a DIFFERENT source
  //    (true cross-source duplicate); otherwise preserve as ambiguous.
  const hasRealSem =
    sem.length > 0 &&
    !sem.endsWith('||') &&
    sem !== 'inst=|ben=|units=' &&
    sem !== 'ch=|acct=|src=|amt=';

  if (hasRealSem && (e.blockHash || e.extrinsicHash)) {
    const anchor = (e.blockHash ?? e.extrinsicHash ?? '').toLowerCase();
    return {
      key: `sem:${anchor}:${evName}|${sem}`,
      positionKey: null,
      ambiguous: true,
    };
  }

  return { key: null, positionKey: null, ambiguous: true };
}

/**
 * Sorts evidence deterministically in chronological order:
 * blockNumber asc -> extrinsicIndex asc -> eventIndex asc -> timestampMs asc -> id asc.
 */
export function sortEvidenceChronologically(records: EvidenceRecord[]): {
  sorted: EvidenceRecord[];
  outOfOrderDetected: boolean;
} {
  let outOfOrderDetected = false;
  let lastBlock: number | null = null;
  let lastTs: number | null = null;

  for (const r of records) {
    if (r.unrelatedToTarget) continue;
    if (r.blockNumber !== null) {
      if (lastBlock !== null && r.blockNumber < lastBlock) {
        outOfOrderDetected = true;
      }
      lastBlock = r.blockNumber;
    } else if (r.timestampMs !== null) {
      if (lastTs !== null && r.timestampMs < lastTs) {
        outOfOrderDetected = true;
      }
      lastTs = r.timestampMs;
    }
  }

  const sorted = [...records].sort((a, b) => {
    if (a.blockNumber !== null && b.blockNumber !== null && a.blockNumber !== b.blockNumber) {
      return a.blockNumber - b.blockNumber;
    }
    if (
      a.blockNumber !== null &&
      b.blockNumber !== null &&
      a.extrinsicIndex !== null &&
      b.extrinsicIndex !== null &&
      a.extrinsicIndex !== b.extrinsicIndex
    ) {
      return a.extrinsicIndex - b.extrinsicIndex;
    }
    if (
      a.blockNumber !== null &&
      b.blockNumber !== null &&
      a.eventIndex !== null &&
      b.eventIndex !== null &&
      a.eventIndexScope === b.eventIndexScope &&
      a.eventIndex !== b.eventIndex
    ) {
      return a.eventIndex - b.eventIndex;
    }
    if (a.timestampMs !== null && b.timestampMs !== null && a.timestampMs !== b.timestampMs) {
      return a.timestampMs - b.timestampMs;
    }
    if (a.blockNumber !== null && b.blockNumber === null) return -1;
    if (a.blockNumber === null && b.blockNumber !== null) return 1;
    return a.id.localeCompare(b.id);
  });

  return { sorted, outOfOrderDetected };
}

/**
 * Normalizes an investigation:
 * 1. Deduplicates genuine duplicates using block/tx/scope + semantic payload keys.
 * 2. Never collapses distinct events sharing a timestamp when extrinsicIndex is null.
 * 3. Flags ambiguous records (`identityAmbiguous: true`) so accounting avoids double-counting.
 * 4. Detects conflicting duplicate evidence at the exact same canonical position.
 * 5. Checks genesis hash consistency and cross-source status conflicts.
 */
export function normalizeInvestigation(input: NormalizedInvestigation): NormalizedInvestigation {
  const seenKeys = new Map<string, EvidenceRecord>();
  const seenPositions = new Map<string, { rec: EvidenceRecord; sem: string }>();
  const deduped: EvidenceRecord[] = [];
  const conflicts: ConflictRecord[] = [...input.conflicts];
  let duplicateCount = input.duplicateCount;
  let ambiguousCount = 0;

  for (const rec of input.evidence) {
    const idInfo = buildEvidenceIdentity(rec);
    const sem = semanticPayloadKey(rec);

    // Check for conflicting duplicate evidence occupying the exact same canonical position
    if (idInfo.positionKey) {
      const priorPos = seenPositions.get(idInfo.positionKey);
      if (priorPos && priorPos.sem !== sem) {
        conflicts.push({
          id: `conflict-dup-${conflicts.length + 1}`,
          field: `event:${rec.eventName ?? rec.id}`,
          sourceA: priorPos.rec.source,
          valueA: priorPos.sem,
          sourceB: rec.source,
          valueB: sem,
          severity: 'critical',
        });
        deduped.push({ ...rec, identityAmbiguous: true });
        ambiguousCount++;
        continue;
      }
      if (!priorPos) {
        seenPositions.set(idInfo.positionKey, { rec, sem });
      }
    }

    // If identity key is null (insufficient identity), ALWAYS preserve and flag ambiguous
    if (idInfo.key === null) {
      deduped.push({ ...rec, identityAmbiguous: true });
      ambiguousCount++;
      continue;
    }

    const existing = seenKeys.get(idInfo.key);
    if (existing && !rec.duplicateOf) {
      // Only fold ambiguous semantic-only matches if from a DIFFERENT source (true cross-source copy)
      if (!idInfo.ambiguous || existing.source !== rec.source) {
        duplicateCount++;
        continue;
      }
      // Same source emitted two identical-looking records without event indices -> preserve & flag!
      deduped.push({ ...rec, identityAmbiguous: true });
      ambiguousCount++;
      continue;
    }

    seenKeys.set(idInfo.key, rec);
    if (idInfo.ambiguous) {
      deduped.push({ ...rec, identityAmbiguous: true });
      ambiguousCount++;
    } else {
      deduped.push(rec);
    }
  }

  const { sorted, outOfOrderDetected } = sortEvidenceChronologically(deduped);

  const hasGenesisConflict = conflicts.some((c) => c.field === 'genesisHash');
  const observedGenesis = input.anchor.observedGenesisHash;
  const genesisMatches =
    observedGenesis === null
      ? null
      : observedGenesis.toLowerCase() === FLOP_TESTNET.genesisHash.toLowerCase();

  if (genesisMatches === false && !hasGenesisConflict) {
    conflicts.push({
      id: 'conflict-genesis-mismatch',
      field: 'genesisHash',
      sourceA: 'official_spec',
      valueA: FLOP_TESTNET.genesisHash,
      sourceB: input.anchor.chainName || 'rpc_observation',
      valueB: observedGenesis ?? 'null',
      severity: 'critical',
    });
  }

  // Detect conflicting channel state reports across distinct evidence records
  const stateBySource = new Map<string, { id: string; source: string; status: string }>();
  for (const rec of sorted) {
    if (rec.unrelatedToTarget) continue;
    const reportedStatus = rec.fields['channelStatus'];
    if (typeof reportedStatus === 'string' && reportedStatus.length > 0) {
      const normalized = reportedStatus.toLowerCase();
      for (const [, prev] of stateBySource) {
        if (prev.status !== normalized && prev.source !== rec.source) {
          const already = conflicts.some(
            (c) =>
              c.field === 'channel.status' &&
              ((c.sourceA === prev.source && c.sourceB === rec.source) ||
                (c.sourceA === rec.source && c.sourceB === prev.source)),
          );
          if (!already) {
            conflicts.push({
              id: `conflict-status-${conflicts.length + 1}`,
              field: 'channel.status',
              sourceA: prev.source,
              valueA: prev.status,
              sourceB: rec.source,
              valueB: normalized,
              severity: 'critical',
            });
          }
        }
      }
      if (!stateBySource.has(rec.source)) {
        stateBySource.set(rec.source, { id: rec.id, source: rec.source, status: normalized });
      }
    }
  }

  // Detect conflicting blockHash references for the same blockNumber
  const hashByBlock = new Map<number, { hash: string; source: string }>();
  for (const rec of sorted) {
    if (rec.blockNumber === null || !rec.blockHash) continue;
    const normHash = rec.blockHash.toLowerCase();
    const prev = hashByBlock.get(rec.blockNumber);
    if (prev && prev.hash !== normHash) {
      const field = `blockHash@#${rec.blockNumber}`;
      if (!conflicts.some((c) => c.field === field)) {
        conflicts.push({
          id: `conflict-blkhash-${rec.blockNumber}`,
          field,
          sourceA: prev.source,
          valueA: prev.hash,
          sourceB: rec.source,
          valueB: normHash,
          severity: 'critical',
        });
      }
    } else if (!prev) {
      hashByBlock.set(rec.blockNumber, { hash: normHash, source: rec.source });
    }
    if (
      input.anchor.finalizedBlockNumber !== null &&
      input.anchor.finalizedBlockHash &&
      rec.blockNumber === input.anchor.finalizedBlockNumber &&
      normHash !== input.anchor.finalizedBlockHash.toLowerCase()
    ) {
      const field = `anchorBlockHash@#${rec.blockNumber}`;
      if (!conflicts.some((c) => c.field === field)) {
        conflicts.push({
          id: `conflict-anchor-hash-${rec.blockNumber}`,
          field,
          sourceA: 'finalized_anchor',
          valueA: input.anchor.finalizedBlockHash.toLowerCase(),
          sourceB: rec.source,
          valueB: normHash,
          severity: 'critical',
        });
      }
    }
  }

  const resolvedAnchor = {
    ...input.anchor,
    genesisMatches,
  };

  // Mark individual chain records that exceed or conflict with the finalized anchor
  let beyondAnchorCount = 0;
  const annotated = sorted.map((rec) => {
    if (rec.unrelatedToTarget || rec.provenance === 'imported_log' || rec.provenance === 'derived_conclusion') {
      return rec;
    }
    if (
      resolvedAnchor.finalizedBlockNumber !== null &&
      rec.blockNumber !== null &&
      rec.blockNumber > resolvedAnchor.finalizedBlockNumber
    ) {
      beyondAnchorCount++;
      return {
        ...rec,
        beyondAnchor: true,
        excludedReason: `Block #${rec.blockNumber.toLocaleString('en-US')} exceeds finalized anchor #${resolvedAnchor.finalizedBlockNumber.toLocaleString('en-US')}.`,
      };
    }
    if (
      resolvedAnchor.finalizedBlockNumber !== null &&
      resolvedAnchor.finalizedBlockHash &&
      rec.blockNumber === resolvedAnchor.finalizedBlockNumber &&
      rec.blockHash !== null &&
      rec.blockHash.toLowerCase() !== resolvedAnchor.finalizedBlockHash.toLowerCase()
    ) {
      beyondAnchorCount++;
      return {
        ...rec,
        beyondAnchor: true,
        excludedReason: `Block hash at anchor #${resolvedAnchor.finalizedBlockNumber.toLocaleString('en-US')} conflicts with finalized anchor.`,
      };
    }
    return rec;
  });

  const channelBeyondAnchor =
    input.channel !== null &&
    resolvedAnchor.finalizedBlockNumber !== null &&
    ((input.channel.statusBlockNumber !== null &&
      input.channel.statusBlockNumber > resolvedAnchor.finalizedBlockNumber) ||
      (input.channel.openedBlock !== null &&
        input.channel.openedBlock > resolvedAnchor.finalizedBlockNumber));

  return {
    ...input,
    anchor: resolvedAnchor,
    evidence: annotated,
    conflicts,
    duplicateCount,
    ambiguousCount,
    beyondAnchorCount,
    channelBeyondAnchor,
    outOfOrderDetected: input.outOfOrderDetected || outOfOrderDetected,
  };
}
