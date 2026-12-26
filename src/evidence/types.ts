/**
 * Core evidence, provenance, lookup outcome, and investigation data types.
 * Zero browser/DOM/React dependencies.
 */

export type Provenance =
  | 'finalized_chain'
  | 'best_chain_unfinalized'
  | 'indexer_api'
  | 'live_rpc_observation'
  | 'imported_log'
  | 'derived_conclusion'
  | 'synthetic_fixture';

export type LookupOutcomeKind =
  | 'found'
  | 'no_match_in_range'
  | 'historical_unavailable'
  | 'unsupported_lookup'
  | 'invalid_identifier'
  | 'rpc_unavailable'
  | 'confirmed_absence_at_block';

export type LifecycleStage =
  | 'preflight'
  | 'offer'
  | 'open'
  | 'activation'
  | 'inference'
  | 'evidence_registration'
  | 'settlement_attempt'
  | 'settlement_finalized'
  | 'timeout_refund'
  | 'repair_or_recovery'
  | 'transport_or_runtime'
  | 'unrelated';

export interface InvestigationAnchor {
  networkId: string;
  chainName: string;
  expectedGenesisHash: string;
  observedGenesisHash: string | null;
  genesisMatches: boolean | null;
  finalizedBlockNumber: number | null;
  finalizedBlockHash: string | null;
  runtimeSpecVersion: number | null;
  runtimeSpecName: string | null;
  transactionVersion: number | null;
  /** Registered static SHA-256 fingerprint for the runtime spec (does NOT prove retrieval or decoding). */
  metadataSha256: string | null;
  finalityTrustModel: 'rpc_reported_not_independently_verified' | 'synthetic' | 'offline_bundle';
  observedAtIso: string;
}

export interface EvidenceRecord {
  id: string;
  stage: LifecycleStage;
  title: string;
  summary: string;
  provenance: Provenance;
  source: string;
  sourceUrl?: string;
  blockNumber: number | null;
  blockHash: string | null;
  timestampMs: number | null;
  extrinsicIndex: number | null;
  /** Event index whose scope is explicitly declared by `eventIndexScope`. */
  eventIndex: number | null;
  /** Distinguishes canonical block-level event positions from tx-local event positions. */
  eventIndexScope?: 'block' | 'transaction' | 'unknown';
  extrinsicHash: string | null;
  runtimeSpecVersion: number | null;
  /** Execution-time parent block runtime (distinct from post-block state). */
  executionParentBlockNumber?: number | null;
  /** True only if the runtime spec has a SHA-256 registered in the static registry. */
  registeredFingerprintKnown?: boolean | null;
  /** True only if state_getMetadata was actually fetched for this execution runtime. */
  metadataRetrieved?: boolean | null;
  /** True only if SHA-256 of retrieved metadata matched the registered fingerprint. */
  metadataFingerprintVerified?: boolean | null;
  /** True only if full SCALE decoding actually succeeded with verified execution metadata. */
  historicalDecodeSucceeded?: boolean | null;
  /** @deprecated Legacy alias kept for v1.0.0 bundle backward compatibility only. */
  executionMetadataVerified?: boolean | null;
  observationHead: 'finalized' | 'best' | 'local' | 'unknown';
  section: string | null;
  method: string | null;
  eventName: string | null;
  success: boolean | null;
  /** True if the event belongs to a different channel or unrelated call. */
  unrelatedToTarget?: boolean;
  /** True for tx-level events whose attribution to the target channel is confirmed (e.g. single-channel settle tx). */
  attributionVerified?: boolean | null;
  /** True if identity fields are insufficient to distinguish this record safely from peers. */
  identityAmbiguous?: boolean;
  /** True if record falls after the investigation's finalized anchor or conflicts with anchor hash. */
  beyondAnchor?: boolean;
  /** Human-readable reason when excluded from finalized conclusions. */
  excludedReason?: string;
  /** True if this record duplicated an earlier record and was folded. */
  duplicateOf?: string;
  /** Arbitrary sanitized fields (all large integers stored as decimal strings). */
  fields: Record<string, string | number | boolean | null>;
}

export interface ChannelSnapshot {
  channelId: string;
  agent: string | null;
  miner: string | null;
  escrowRaw: string | null;
  status: string | null;
  paymentStatus: string | null;
  evidenceStatus: string | null;
  timeoutPath: string | null;
  timeoutReason: string | null;
  observationHead: 'finalized' | 'best' | 'unknown';
  marketKind: string | null;
  assuranceTier: string | null;
  calibrationVersion: number | null;
  capGflopsPerSec: number | null;
  modelHash: string | null;
  measuredRoot: string | null;
  finalRoot: string | null;
  verifierRef: string | null;
  openedBlock: number | null;
  statusBlockNumber: number | null;
  maxDurationBlocks: number | null;
  maxDurationSource?: 'open_tx_sla' | 'channel_storage' | 'imported_evidence' | 'unknown';
  lastAttestedAtBlock: number | null;
  challengeEndBlock: number | null;
  openedAtMs: number | null;
  updatedAtMs: number | null;
  minerPaidRaw: string | null;
  burnedRaw: string | null;
  refundedRaw: string | null;
  aggregateGnRaw: string | null;
  cooperative: boolean | null;
}

export interface MissingDataItem {
  id: string;
  field: string;
  reason: string;
  impact: string;
  recommendedReadOnlyCheck: string;
}

export interface ConflictRecord {
  id: string;
  field: string;
  sourceA: string;
  valueA: string;
  sourceB: string;
  valueB: string;
  severity: 'critical' | 'warning';
}

export interface RedactionEntry {
  kind:
    | 'api_key'
    | 'auth_header'
    | 'private_key_or_seed'
    | 'password'
    | 'prompt_or_content'
    | 'address_masked'
    | 'email'
    | 'cookie'
    | 'url_token';
  count: number;
  note: string;
}

export interface RuntimeMetadataRef {
  specVersion: number;
  /** Parent block actually used for execution-time runtime resolution (null when unknown). */
  executionParentBlockNumber?: number | null;
  executionParentBlockHash?: string | null;
  /** Registry SHA-256 fingerprint, if known (does NOT imply metadata was retrieved or decoded). */
  metadataSha256: string | null;
  retrievedMetadataSha256?: string | null;
  metadataRetrieved?: boolean;
  metadataFingerprintVerified?: boolean | null;
  historicalDecodeSucceeded?: boolean;
  metadataRole: 'execution_parent_block' | 'event_block_state' | 'post_block_state' | 'unknown';
  verified: boolean;
  notes?: string;
}

export interface RawObservation {
  id: string;
  source: string;
  provenance: Provenance;
  capturedAtIso: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface LookupResultMeta {
  outcome: LookupOutcomeKind;
  queryDisplay: string;
  checkedSources: string[];
  checkedBlockRange?: { from: number | null; to: number | null };
  message: string;
}

export interface NormalizedInvestigation {
  id: string;
  isSynthetic: boolean;
  syntheticScenarioId?: string;
  syntheticLabel?: string;
  title: string;
  anchor: InvestigationAnchor;
  lookup: LookupResultMeta;
  channel: ChannelSnapshot | null;
  targetTxHash: string | null;
  runtimeRefs: RuntimeMetadataRef[];
  rawObservations: RawObservation[];
  evidence: EvidenceRecord[];
  conflicts: ConflictRecord[];
  missingData: MissingDataItem[];
  redactions: RedactionEntry[];
  /** Number of genuine duplicate records folded during normalization. */
  duplicateCount: number;
  /** Number of records preserved with ambiguous identity (excluded from unverified sums). */
  ambiguousCount?: number;
  /** Number of chain records preserved but excluded because they exceed/conflict with finalized anchor. */
  beyondAnchorCount?: number;
  /** True if channel.statusBlockNumber exceeds anchor.finalizedBlockNumber. */
  channelBeyondAnchor?: boolean;
  /** True if source timestamps/blocks arrived out of chronological order. */
  outOfOrderDetected: boolean;
  /** Optional flags supplied by structured/imported diagnostics (never fabricated). */
  flags: {
    sdkVersion?: string;
    cliVersion?: string;
    workerVersion?: string;
    sdkMaxSupportedSpec?: number;
    nextFeeMultiplier?: string;
    estimatedFeeRaw?: string;
    feeReserveRaw?: string;
    availableBalanceRaw?: string;
    dispatchErrorRaw?: string;
    dispatchErrorDecoded?: string;
    turnCountRaw?: string;
    inferenceCompletedSignal?: boolean;
    offerNonceUsed?: boolean;
    offerExpired?: boolean;
    signerFenced?: boolean;
    transportDisconnect?: boolean;
    daReconstructTimeouts?: number;
    timeoutTerminalStateUnverified?: boolean;
    voucherCampaignActiveOverride?: boolean;
  };
}
