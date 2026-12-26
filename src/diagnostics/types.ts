/**
 * Deterministic diagnostic engine output contracts.
 * No invented numerical confidence percentages — only discrete evidence-backed labels.
 */

export type ConfidenceLabel = 'CONFIRMED' | 'SUPPORTED' | 'INCONCLUSIVE' | 'CONFLICTING' | 'UNKNOWN';

export type DiagnosticCategory =
  | 'opening_failure'
  | 'unavailable_offer'
  | 'runtime_mismatch'
  | 'local_transport_error'
  | 'miner_refusal'
  | 'evidence_publication_failure'
  | 'unresolved_settlement'
  | 'timeout_refund'
  | 'data_integrity'
  | 'fee_condition'
  | 'voucher_accounting'
  | 'settled_normal'
  | 'unknown_cause';

export type AttributionTarget =
  | 'network'
  | 'miner'
  | 'sdk'
  | 'client'
  | 'rpc_or_indexer'
  | 'protocol_rule'
  | 'unknown';

export interface DiagnosticFinding {
  ruleId: string;
  ruleVersion: string;
  category: DiagnosticCategory;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  confidence: ConfidenceLabel;
  observedCondition: string;
  supportingEvidenceIds: string[];
  contradictoryEvidenceIds: string[];
  missingEvidence: string[];
  confirmedFacts: string[];
  possibleExplanations: string[];
  attribution: AttributionTarget;
  attributionNote: string;
  recommendedReadOnlyCheck: string;
  relatedIssues: string[];
}

export interface MultiDimensionalClassification {
  channelLifecycleState:
    | 'OPEN'
    | 'OPEN_EXPIRED_STALE'
    | 'OPEN_EXPIRY_UNKNOWN'
    | 'SETTLING'
    | 'SETTLED_FINALIZED'
    | 'SETTLED_UNFINALIZED'
    | 'TIMEOUT_OBSERVED_REFUND_UNKNOWN'
    | 'TIMEOUT_REFUND_PENDING'
    | 'TIMED_OUT_PARTIAL_REFUND'
    | 'TIMED_OUT_REFUNDED'
    | 'OPEN_FAILED'
    | 'UNKNOWN';
  inferenceExecutionOutcome:
    | 'COMPLETED_VERIFIED_ON_CHAIN'
    | 'COMPUTE_RECORDED_DELIVERY_UNVERIFIED'
    | 'REPORTED_LOCAL_UNVERIFIED'
    | 'PARTIAL_OR_INTERRUPTED'
    | 'NOT_STARTED'
    | 'UNKNOWN';
  evidencePublicationState:
    | 'REGISTERED_ON_CHAIN'
    | 'TOPLOC_SUBMITTED'
    | 'VERIFIER_REF'
    | 'FAILED_OR_TIMED_OUT'
    | 'NONE_OBSERVED'
    | 'UNKNOWN';
  settlementState:
    | 'SETTLED_COOPERATIVE'
    | 'SETTLED_FORCED'
    | 'SETTLED_MODE_UNKNOWN'
    | 'SETTLED_UNFINALIZED'
    | 'SETTLING_CHALLENGE_WINDOW'
    | 'UNRESOLVED'
    | 'TIMEOUT_REFUND_PENDING'
    | 'REFUND_STATUS_UNKNOWN'
    | 'PARTIAL_REFUND_WITHOUT_SETTLEMENT'
    | 'REFUNDED_WITHOUT_SETTLEMENT'
    | 'NOT_APPLICABLE'
    | 'UNKNOWN';
  escrowState:
    | 'LOCKED'
    | 'RELEASED_SETTLED'
    | 'REFUNDED'
    | 'PARTIALLY_REFUNDED_REMAINDER_UNKNOWN'
    | 'REFUND_PENDING'
    | 'ESCROW_DISPOSITION_UNKNOWN'
    | 'NO_ESCROW_COMMITTED'
    | 'UNKNOWN';
  voucherIssuanceState:
    | 'ISSUED_ON_CHAIN_TARIFF_CAPPED'
    | 'ISSUED_ON_CHAIN_PRE_TARIFF'
    | 'ISSUED_ON_CHAIN'
    | 'NONE_MINTED'
    | 'NOT_ISSUED_YET'
    | 'UNKNOWN';
  rootCauseAssessment: string;
}

export interface DiagnosticReport {
  engineVersion: string;
  classifications: MultiDimensionalClassification;
  findings: DiagnosticFinding[];
  primaryFindingRuleId: string | null;
}
