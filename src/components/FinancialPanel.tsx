import { Calculator } from 'lucide-react';
import type { FinancialLedger } from '../accounting/ledger.ts';
import { formatFlop, formatGn, formatRawExact } from '../protocol/identifiers.ts';

interface FinancialPanelProps {
  ledger: FinancialLedger;
}

export function FinancialPanel({ ledger }: FinancialPanelProps) {
  const statusClass =
    ledger.status === 'VERIFIED_EXACT'
      ? 'badge-ok'
      : ledger.status === 'CONFLICTING'
        ? 'badge-crit'
        : 'badge-warn';

  const flopCell = (v: bigint | null, decimals = 6) =>
    v === null ? 'UNKNOWN' : `${formatFlop(v, decimals)} FLOP`;

  const rows: Array<{ section?: string; label?: string; display?: string; raw?: string }> = [
    { section: 'Escrow & Settlement Outflows' },
    { label: 'Initial escrow', display: flopCell(ledger.initialEscrowRaw), raw: formatRawExact(ledger.initialEscrowRaw) },
    { label: 'Remaining locked escrow', display: flopCell(ledger.remainingLockedEscrowRaw), raw: formatRawExact(ledger.remainingLockedEscrowRaw) },
    { label: 'Miner payment', display: flopCell(ledger.minerPaymentsRaw), raw: formatRawExact(ledger.minerPaymentsRaw) },
    { label: 'Validator fee accrued', display: flopCell(ledger.validatorFeeAccruedRaw), raw: formatRawExact(ledger.validatorFeeAccruedRaw) },
    { label: 'Audit fee earmarked', display: flopCell(ledger.auditFeeEarmarkedRaw), raw: formatRawExact(ledger.auditFeeEarmarkedRaw) },
    { label: 'Eligible settled spend', display: flopCell(ledger.eligibleSettledSpendRaw), raw: formatRawExact(ledger.eligibleSettledSpendRaw) },
    { label: 'Burned', display: flopCell(ledger.burnedRaw), raw: formatRawExact(ledger.burnedRaw) },
    {
      label: ledger.refundState === 'confirmed_partial' ? 'Confirmed refund (partial)' : 'Confirmed refund',
      display: flopCell(ledger.confirmedRefundsRaw),
      raw: formatRawExact(ledger.confirmedRefundsRaw),
    },
    ...(ledger.unreconciledDifferenceRaw !== null && ledger.unreconciledDifferenceRaw !== 0n
      ? [
          {
            label: 'Unreconciled difference (not assumed locked)',
            display: flopCell(ledger.unreconciledDifferenceRaw),
            raw: formatRawExact(ledger.unreconciledDifferenceRaw),
          },
        ]
      : []),
    { section: 'Transaction Fees (Separate from Escrow)' },
    { label: 'Actual tx fees paid', display: flopCell(ledger.actualTxFeesPaidRaw), raw: formatRawExact(ledger.actualTxFeesPaidRaw) },
    { label: 'Actual tips included', display: flopCell(ledger.actualTxTipsRaw), raw: formatRawExact(ledger.actualTxTipsRaw) },
    { label: 'Estimated tx fee (preflight)', display: flopCell(ledger.estimatedTxFeesRaw), raw: formatRawExact(ledger.estimatedTxFeesRaw) },
    { label: 'App fee reserve (policy)', display: flopCell(ledger.feeReservesRaw), raw: formatRawExact(ledger.feeReservesRaw) },
    { section: 'Compute & Voucher Issuance (ledger.Issued)' },
    { label: 'Verified compute units', display: formatGn(ledger.verifiedGnRaw), raw: formatRawExact(ledger.verifiedGnRaw) },
    { label: 'Agent vouchers issued', display: formatFlop(ledger.agentVouchersRaw, 18), raw: formatRawExact(ledger.agentVouchersRaw) },
    { label: 'MinerInferenceFee vouchers', display: formatFlop(ledger.minerInferenceVouchersRaw, 18), raw: formatRawExact(ledger.minerInferenceVouchersRaw) },
    { label: 'Other voucher instruments', display: formatFlop(ledger.otherVouchersRaw, 18), raw: formatRawExact(ledger.otherVouchersRaw) },
    ...(ledger.unattributedVouchersRaw !== null
      ? [{ label: 'Unattributed vouchers (excluded)', display: formatFlop(ledger.unattributedVouchersRaw, 18), raw: formatRawExact(ledger.unattributedVouchersRaw) }]
      : []),
  ];

  return (
    <details className="panel" id="financial-panel" open aria-label="Financial reconciliation ledger">
      <summary className="panel-header">
        <h2 className="panel-title">
          <Calculator size={14} />
          Financial Reconciliation (Exact BigInt)
        </h2>
        <span className={`badge ${statusClass}`}>{ledger.status}</span>
      </summary>

      <div className="panel-body">
        <table className="ledger-table">
          <thead>
            <tr>
              <th>Line Item</th>
              <th style={{ textAlign: 'right' }}>Display</th>
              <th className="col-raw">Raw Integer (10⁻¹⁸)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) =>
              row.section ? (
                <tr className="divider" key={`sec-${idx}`}>
                  <td colSpan={3}>{row.section}</td>
                </tr>
              ) : (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td className="num">{row.display}</td>
                  <td className="raw col-raw">{row.raw}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>

        <div
          className={`ledger-callout ${
            ledger.escrowBalanceCheck.balanced === true
              ? 'ok'
              : ledger.escrowBalanceCheck.balanced === false
                ? 'crit'
                : ''
          }`}
        >
          <strong>Escrow Check:</strong> {ledger.escrowBalanceCheck.note}
        </div>

        <div className="ledger-callout">
          <strong>Active Voucher Rule (Protocol):</strong> {ledger.voucherRuleApplied.ruleCitation}
          {ledger.voucherRuleApplied.expectedAgentTariffCapRaw !== null && (
            <div className="mono" style={{ marginTop: 4, fontSize: 11, color: '#b4c2d6' }}>
              {ledger.voucherRuleApplied.tariffBoundKind === 'partial_lower_bound_missing_turns'
                ? 'Partial Agent tariff (excludes unknown turns): '
                : 'Inferred Agent cap: '}
              {formatFlop(ledger.voucherRuleApplied.expectedAgentTariffCapRaw, 18)} ·{' '}
              {ledger.voucherRuleApplied.tariffBoundKind === 'partial_lower_bound_missing_turns'
                ? 'Partial Miner tariff: '
                : 'Inferred Miner cap: '}
              {formatFlop(ledger.voucherRuleApplied.expectedMinerTariffCapRaw, 18)} (not substituted for ledger.Issued)
            </div>
          )}
        </div>

        <div className="ledger-callout" style={{ fontSize: 11.5 }}>
          <strong>Rule vs Observation:</strong> Docs specify D-0545 85/15 spot split (protocol rule). Live runtime 1014058 sample emitted 85% minerPaid, 14% ValidatorFeeAccrued, 1% AuditFeeEarmarked (observed distribution). Actual event amounts are displayed above verbatim.
        </div>

        {ledger.partialReasons.length > 0 && (
          <div className="ledger-callout">
            <strong>Partial / Missing Evidence:</strong> {ledger.partialReasons.join(' ')}
          </div>
        )}
      </div>
    </details>
  );
}
