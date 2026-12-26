import {
  APP_VERSION,
  AUTHORITATIVE_LINKS,
  DIAGNOSTIC_ENGINE_VERSION,
} from '../protocol/constants.ts';
import {
  formatFlop,
  formatGn,
  formatRawExact,
  maskAddress,
  shortHex,
} from '../protocol/identifiers.ts';
import type { FinancialLedger } from '../accounting/ledger.ts';
import type { DiagnosticReport } from '../diagnostics/types.ts';
import type { NormalizedInvestigation } from '../evidence/types.ts';

export interface MarkdownReportOptions {
  /** Public addresses are masked by default for safe sharing. */
  maskAddresses?: boolean;
}

function fmtAddr(addr: string | null | undefined, mask: boolean): string {
  if (!addr) return 'UNKNOWN';
  return mask ? maskAddress(addr) : addr;
}

function fmtTs(ts: number | null): string {
  if (ts === null) return 'UNKNOWN';
  return new Date(ts).toISOString().replace('.000Z', 'Z');
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll(/\r?\n/g, ' ');
}

/**
 * Generates an engineer-friendly, sanitized Markdown incident report suitable for
 * manual review/submission to FLOP Labs. Never submits or publishes automatically.
 * Raw imported logs are intentionally excluded by default.
 */
export function generateMarkdownReport(
  inv: NormalizedInvestigation,
  ledger: FinancialLedger,
  diagnostics: DiagnosticReport,
  options: MarkdownReportOptions = {},
): string {
  const mask = options.maskAddresses !== false;
  const primary = diagnostics.findings.find((f) => f.ruleId === diagnostics.primaryFindingRuleId);
  const relatedIssues = Array.from(
    new Set(diagnostics.findings.flatMap((f) => f.relatedIssues)),
  );
  const prefix = inv.isSynthetic ? '[SYNTHETIC DEMO] ' : '';
  const suggestedTitle = `${prefix}incident(${inv.anchor.networkId}): ${primary ? primary.title : inv.title}`;

  const lines: string[] = [];
  lines.push(`# ${suggestedTitle}`);
  lines.push('');
  if (inv.isSynthetic) {
    lines.push(
      '> **SYNTHETIC DEMO DATA** — Generated from synthetic fixtures inspired by documented FLOP failure modes. No real user addresses, logs, or live chain incidents are represented.',
    );
    lines.push('');
  }

  lines.push('## Summary');
  lines.push('');
  lines.push(`- **Suggested issue title:** ${suggestedTitle}`);
  lines.push(`- **Investigation ID:** \`${inv.id}\``);
  lines.push(`- **Root-cause assessment:** ${diagnostics.classifications.rootCauseAssessment}`);
  lines.push(`- **Channel lifecycle:** \`${diagnostics.classifications.channelLifecycleState}\``);
  lines.push(`- **Inference outcome:** \`${diagnostics.classifications.inferenceExecutionOutcome}\``);
  lines.push(`- **Evidence publication:** \`${diagnostics.classifications.evidencePublicationState}\``);
  lines.push(`- **Settlement state:** \`${diagnostics.classifications.settlementState}\``);
  lines.push(`- **Escrow state:** \`${diagnostics.classifications.escrowState}\``);
  lines.push(`- **Voucher issuance:** \`${diagnostics.classifications.voucherIssuanceState}\``);
  lines.push('');

  lines.push('## Network, Runtime & Tool Versions');
  lines.push('');
  lines.push('| Field | Value |');
  lines.push('| --- | --- |');
  lines.push(`| Network | \`${inv.anchor.networkId}\` (${inv.anchor.chainName}) |`);
  lines.push(`| Observed genesis hash | \`${inv.anchor.observedGenesisHash ?? 'UNKNOWN'}\` |`);
  lines.push(`| Genesis match | ${inv.anchor.genesisMatches === null ? 'UNKNOWN' : inv.anchor.genesisMatches ? 'MATCH' : 'MISMATCH'} |`);
  lines.push(
    `| Finalized anchor | ${inv.anchor.finalizedBlockNumber !== null ? `#${inv.anchor.finalizedBlockNumber.toLocaleString('en-US')}` : 'UNKNOWN'} (\`${shortHex(inv.anchor.finalizedBlockHash, 14, 10)}\`) |`,
  );
  lines.push(`| Finality trust model | \`${inv.anchor.finalityTrustModel}\` |`);
  lines.push(`| Runtime spec / txVersion | \`${inv.anchor.runtimeSpecVersion ?? 'UNKNOWN'}\` / \`${inv.anchor.transactionVersion ?? 'UNKNOWN'}\` |`);
  lines.push(`| Metadata SHA-256 | \`${inv.anchor.metadataSha256 ?? 'UNKNOWN'}\` |`);
  lines.push(`| Flight Recorder / Engine | v${APP_VERSION} / engine v${DIAGNOSTIC_ENGINE_VERSION} |`);
  lines.push(
    `| Client SDK / CLI / Worker | ${inv.flags.sdkVersion ?? 'UNKNOWN'} / ${inv.flags.cliVersion ?? 'UNKNOWN'} / ${inv.flags.workerVersion ?? 'UNKNOWN'} |`,
  );
  lines.push(`| Channel ID | \`${inv.channel ? shortHex(inv.channel.channelId, 14, 10) : 'UNKNOWN'}\` |`);
  lines.push(`| Agent / Miner | \`${fmtAddr(inv.channel?.agent, mask)}\` / \`${fmtAddr(inv.channel?.miner, mask)}\` |`);
  lines.push('');

  lines.push('## Expected vs Observed Behaviour');
  lines.push('');
  lines.push(
    `**Expected (authoritative references):** Compute channel lifecycle, fee splits, and voucher tariff caps should follow the rules active at the execution runtime ([Testnet docs](${AUTHORITATIVE_LINKS.docsTestnet}), [Vouchers](${AUTHORITATIVE_LINKS.docsVouchers}), [Yellowpaper](${AUTHORITATIVE_LINKS.githubYellowpaper})).`,
  );
  lines.push('');
  lines.push('**Observed facts (strictly separated from hypotheses):**');
  for (const fact of primary?.confirmedFacts ?? ['See chronological evidence table below.']) {
    lines.push(`- ${fact}`);
  }
  lines.push('');
  if ((primary?.possibleExplanations.length ?? 0) > 0) {
    lines.push('**Hypotheses / possible explanations (NOT confirmed facts):**');
    for (const exp of primary?.possibleExplanations ?? []) {
      lines.push(`- ${exp}`);
    }
    lines.push('');
  }

  lines.push('## Chronological Evidence');
  lines.push('');
  lines.push('| Block | Ext / Ev | Timestamp (UTC) | Head | Provenance | Event / Stage | Summary |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const e of inv.evidence.filter((x) => !x.unrelatedToTarget)) {
    const idx =
      e.extrinsicIndex !== null || e.eventIndex !== null
        ? `${e.extrinsicIndex ?? '—'} / ${e.eventIndex ?? '—'}`
        : '—';
    const summaryCell = e.beyondAnchor
      ? `[BEYOND ANCHOR — excluded] ${e.summary}`
      : e.summary;
    lines.push(
      `| ${e.blockNumber !== null ? `#${e.blockNumber}` : '—'} | ${idx} | ${fmtTs(e.timestampMs)} | ${e.observationHead} | \`${e.provenance}\` | \`${escapeCell(e.eventName ?? e.stage)}\` | ${escapeCell(summaryCell)} |`,
    );
  }
  lines.push('');

  lines.push('## Financial Impact (Exact Native Units, 18 Decimals)');
  lines.push('');
  lines.push(`Ledger status: \`${ledger.status}\``);
  if (inv.channelBeyondAnchor) {
    lines.push(
      `- **Excluded future channel snapshot:** Channel observation exceeds finalized anchor #${inv.anchor.finalizedBlockNumber?.toLocaleString('en-US') ?? 'UNKNOWN'} — snapshot-derived financial conclusions are reported as \`UNKNOWN\`.`,
    );
  }
  if (ledger.refundState !== 'not_applicable') {
    lines.push(`- **Refund state:** \`${ledger.refundState}\``);
  }
  lines.push('');
  lines.push('| Line Item | Display (FLOP / Units) | Exact Raw Integer |');
  lines.push('| --- | --- | --- |');
  lines.push(`| Initial escrow | ${formatFlop(ledger.initialEscrowRaw)} | \`${formatRawExact(ledger.initialEscrowRaw)}\` |`);
  lines.push(`| Remaining locked escrow | ${formatFlop(ledger.remainingLockedEscrowRaw)} | \`${formatRawExact(ledger.remainingLockedEscrowRaw)}\` |`);
  lines.push(`| Miner payment | ${formatFlop(ledger.minerPaymentsRaw)} | \`${formatRawExact(ledger.minerPaymentsRaw)}\` |`);
  lines.push(`| Validator fee accrued | ${formatFlop(ledger.validatorFeeAccruedRaw)} | \`${formatRawExact(ledger.validatorFeeAccruedRaw)}\` |`);
  lines.push(`| Audit fee earmarked | ${formatFlop(ledger.auditFeeEarmarkedRaw)} | \`${formatRawExact(ledger.auditFeeEarmarkedRaw)}\` |`);
  lines.push(`| Burned | ${formatFlop(ledger.burnedRaw)} | \`${formatRawExact(ledger.burnedRaw)}\` |`);
  lines.push(`| Confirmed refund | ${formatFlop(ledger.confirmedRefundsRaw)} | \`${formatRawExact(ledger.confirmedRefundsRaw)}\` |`);
  if (ledger.unreconciledDifferenceRaw !== null && ledger.unreconciledDifferenceRaw !== 0n) {
    lines.push(`| Unreconciled difference (not assumed locked) | ${formatFlop(ledger.unreconciledDifferenceRaw)} | \`${formatRawExact(ledger.unreconciledDifferenceRaw)}\` |`);
  }
  lines.push(`| Actual tx fees paid (signer balance) | ${formatFlop(ledger.actualTxFeesPaidRaw)} | \`${formatRawExact(ledger.actualTxFeesPaidRaw)}\` |`);
  lines.push(`| Verified compute units | ${formatGn(ledger.verifiedGnRaw)} | \`${formatRawExact(ledger.verifiedGnRaw)}\` |`);
  lines.push(`| Agent vouchers (ledger.Issued) | ${formatFlop(ledger.agentVouchersRaw, 18)} | \`${formatRawExact(ledger.agentVouchersRaw)}\` |`);
  lines.push(`| MinerInferenceFee vouchers (ledger.Issued) | ${formatFlop(ledger.minerInferenceVouchersRaw, 18)} | \`${formatRawExact(ledger.minerInferenceVouchersRaw)}\` |`);
  lines.push('');
  lines.push(`- **Voucher rule:** ${ledger.voucherRuleApplied.ruleCitation}`);
  lines.push(`- **Escrow balance check:** ${ledger.escrowBalanceCheck.note}`);
  lines.push('');

  lines.push('## Diagnostic Findings');
  lines.push('');
  for (const f of diagnostics.findings) {
    lines.push(`### \`${f.ruleId}\` (v${f.ruleVersion}) — ${f.title}`);
    lines.push(`- **Confidence:** \`${f.confidence}\` | **Attribution:** \`${f.attribution}\` (${f.attributionNote})`);
    lines.push(`- **Observed condition:** ${f.observedCondition}`);
    lines.push(`- **Supporting evidence IDs:** ${f.supportingEvidenceIds.length ? f.supportingEvidenceIds.map((id) => `\`${id}\``).join(', ') : 'none'}`);
    if (f.contradictoryEvidenceIds.length > 0) {
      lines.push(`- **Contradictory evidence IDs:** ${f.contradictoryEvidenceIds.map((id) => `\`${id}\``).join(', ')}`);
    }
    if (f.missingEvidence.length > 0) {
      lines.push(`- **Missing evidence:** ${f.missingEvidence.join('; ')}`);
    }
    lines.push(`- **Recommended read-only check:** ${f.recommendedReadOnlyCheck}`);
    lines.push('');
  }

  lines.push('## Missing Information & Coverage Gaps');
  lines.push('');
  if (inv.missingData.length === 0) {
    lines.push('- No additional missing-data gaps flagged beyond the findings above.');
  } else {
    for (const m of inv.missingData) {
      lines.push(`- **${m.field}:** ${m.reason} *(Check: ${m.recommendedReadOnlyCheck})*`);
    }
  }
  lines.push('');

  lines.push('## Offline Reproduction Instructions');
  lines.push('');
  lines.push('1. Download the paired `*.evidence-bundle.json` file from FLOP Flight Recorder.');
  lines.push('2. Open FLOP Flight Recorder locally (`npm run dev` or `npm run preview`).');
  lines.push('3. Drop the JSON bundle into **Replay Incident** — no network access or wallet is required.');
  lines.push('4. Confirm the SHA-256 integrity status and verify the recomputed diagnostic rule IDs match this report.');
  lines.push('');

  if (relatedIssues.length > 0) {
    lines.push('## Related Existing GitHub Issues');
    lines.push('');
    for (const url of relatedIssues) {
      lines.push(`- ${url}`);
    }
    lines.push('');
  }

  lines.push('## Limitations & Redactions');
  lines.push('');
  lines.push('- Public addresses are masked by default in this report.');
  lines.push('- Raw imported logs are excluded by default.');
  lines.push('- RPC-reported finality is NOT independently verified via GRANDPA consensus proofs.');
  lines.push('- Evidence bundle SHA-256 checksums verify consistency, NOT origin authenticity.');
  if (inv.redactions.length > 0) {
    for (const r of inv.redactions) {
      lines.push(`- Redacted \`${r.kind}\` (${r.count}): ${r.note}`);
    }
  } else {
    lines.push('- No secrets or sensitive log tokens required redaction during this export.');
  }
  lines.push('');

  return lines.join('\n');
}
