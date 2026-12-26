import { ExternalLink, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import type { DiagnosticFinding, DiagnosticReport } from '../diagnostics/types.ts';

interface DiagnosticsPanelProps {
  diagnostics: DiagnosticReport;
  onJumpToEvidence: (evidenceId: string) => void;
}

function confidenceBadgeClass(conf: DiagnosticFinding['confidence']): string {
  switch (conf) {
    case 'CONFIRMED':
      return 'badge-ok';
    case 'SUPPORTED':
      return 'badge-info';
    case 'CONFLICTING':
      return 'badge-crit';
    case 'INCONCLUSIVE':
      return 'badge-warn';
    default:
      return 'badge-neutral';
  }
}

function severityBadgeClass(sev: DiagnosticFinding['severity']): string {
  if (sev === 'critical') return 'badge-crit';
  if (sev === 'warning') return 'badge-warn';
  return 'badge-info';
}

export function DiagnosticsPanel({ diagnostics, onJumpToEvidence }: DiagnosticsPanelProps) {
  const [filter, setFilter] = useState<'all' | 'critical' | 'warning' | 'info'>('all');

  const visible =
    filter === 'all'
      ? diagnostics.findings
      : diagnostics.findings.filter((f) => f.severity === filter);

  return (
    <section className="panel" aria-label="Deterministic diagnostic findings">
      <div className="panel-header">
        <h2 className="panel-title">
          <ShieldAlert size={14} />
          Diagnostic Findings (engine v{diagnostics.engineVersion})
        </h2>
        <div className="filter-row" role="tablist" aria-label="Filter findings by severity">
          {(['all', 'critical', 'warning', 'info'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className={`filter-btn ${filter === k ? 'active' : ''}`}
              onClick={() => setFilter(k)}
              id={`filter-finding-${k}`}
            >
              {k.toUpperCase()} ({k === 'all' ? diagnostics.findings.length : diagnostics.findings.filter((f) => f.severity === k).length})
            </button>
          ))}
        </div>
      </div>

      <div className="panel-body">
        {visible.length === 0 ? (
          <p className="finding-detail">No findings match the selected severity filter.</p>
        ) : (
          visible.map((f) => (
            <article className="finding-card" key={f.ruleId}>
              <div className="finding-top">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span className="mono" style={{ fontSize: 11.5, fontWeight: 600, color: '#cbd5e1' }}>
                    {f.ruleId}
                  </span>
                  <span className="badge badge-neutral">v{f.ruleVersion}</span>
                  <span className={`badge ${severityBadgeClass(f.severity)}`}>{f.severity}</span>
                  <span className={`badge ${confidenceBadgeClass(f.confidence)}`}>{f.confidence}</span>
                </div>
                <span className="badge badge-neutral">ATTRIB: {f.attribution}</span>
              </div>

              <h3 className="finding-title">{f.title}</h3>
              <p className="finding-detail">{f.observedCondition}</p>

              {f.confirmedFacts.length > 0 && (
                <>
                  <div className="finding-section-title">Confirmed Facts</div>
                  <ul className="finding-list">
                    {f.confirmedFacts.map((fact, idx) => (
                      <li key={idx}>{fact}</li>
                    ))}
                  </ul>
                </>
              )}

              {f.possibleExplanations.length > 0 && (
                <>
                  <div className="finding-section-title">Possible Explanations (NOT proven)</div>
                  <ul className="finding-list">
                    {f.possibleExplanations.map((exp, idx) => (
                      <li key={idx}>{exp}</li>
                    ))}
                  </ul>
                </>
              )}

              {f.missingEvidence.length > 0 && (
                <>
                  <div className="finding-section-title">Missing Evidence</div>
                  <ul className="finding-list">
                    {f.missingEvidence.map((m, idx) => (
                      <li key={idx}>{m}</li>
                    ))}
                  </ul>
                </>
              )}

              <div className="finding-section-title">Recommended Read-Only Check</div>
              <p className="finding-detail" style={{ color: '#bae6fd' }}>
                {f.recommendedReadOnlyCheck}
              </p>

              {(f.supportingEvidenceIds.length > 0 || f.relatedIssues.length > 0) && (
                <div className="ev-chip-row">
                  {f.supportingEvidenceIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="ev-chip"
                      onClick={() => onJumpToEvidence(id)}
                      title={`Highlight evidence record ${id} in timeline`}
                    >
                      ↳ {id}
                    </button>
                  ))}
                  {f.relatedIssues.map((url) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ev-chip"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      Issue #{url.split('/').pop()} <ExternalLink size={10} />
                    </a>
                  ))}
                </div>
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}
