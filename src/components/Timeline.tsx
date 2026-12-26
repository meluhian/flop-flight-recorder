import { Clock, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { EvidenceRecord } from '../evidence/types.ts';

interface TimelineProps {
  evidence: EvidenceRecord[];
  highlightedId: string | null;
  duplicateCount: number;
  outOfOrderDetected: boolean;
}

function provenanceClass(p: EvidenceRecord['provenance']): string {
  if (p === 'finalized_chain') return 'badge-ok';
  if (p === 'best_chain_unfinalized') return 'badge-warn';
  if (p === 'synthetic_fixture') return 'badge-warn';
  if (p === 'imported_log') return 'badge-info';
  return 'badge-neutral';
}

export function Timeline({
  evidence,
  highlightedId,
  duplicateCount,
  outOfOrderDetected,
}: TimelineProps) {
  const [showUnrelated, setShowUnrelated] = useState(false);
  const [useUtc, setUseUtc] = useState(true);

  const unrelatedCount = evidence.filter((e) => e.unrelatedToTarget).length;
  const visible = showUnrelated ? evidence : evidence.filter((e) => !e.unrelatedToTarget);

  const formatTs = (ts: number | null) => {
    if (ts === null) return '—';
    const d = new Date(ts);
    return useUtc
      ? d.toISOString().replace('T', ' ').replace('.000Z', ' UTC')
      : d.toLocaleString();
  };

  return (
    <details className="panel" open aria-label="Chronological session timeline">
      <summary className="panel-header">
        <h2 className="panel-title">
          <Clock size={14} />
          Session Timeline ({visible.length} events)
        </h2>
        <div className="filter-row">
          {duplicateCount > 0 && (
            <span className="badge badge-warn">{duplicateCount} dup folded</span>
          )}
          {outOfOrderDetected && (
            <span className="badge badge-info">re-ordered</span>
          )}
          {unrelatedCount > 0 && (
            <button
              type="button"
              className={`filter-btn ${showUnrelated ? 'active' : ''}`}
              onClick={(e) => {
                e.preventDefault();
                setShowUnrelated((v) => !v);
              }}
            >
              {showUnrelated ? 'Hide' : 'Show'} unrelated ({unrelatedCount})
            </button>
          )}
          <button
            type="button"
            className="filter-btn"
            onClick={(e) => {
              e.preventDefault();
              setUseUtc((v) => !v);
            }}
            id="btn-toggle-tz"
          >
            {useUtc ? 'UTC' : 'LOCAL'}
          </button>
        </div>
      </summary>

      <div className="panel-body">
        {visible.length === 0 ? (
          <p className="timeline-summary">No matching timeline records were captured for this investigation.</p>
        ) : (
          <div className="timeline">
            {visible.map((ev) => (
              <div
                key={ev.id}
                id={`evidence-${ev.id}`}
                className={`timeline-item ${highlightedId === ev.id ? 'highlighted' : ''} ${ev.unrelatedToTarget ? 'unrelated' : ''}`}
              >
                <div className="timeline-head">
                  <span className="timeline-title">{ev.title}</span>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <span className={`badge ${provenanceClass(ev.provenance)}`}>{ev.provenance}</span>
                    {ev.success === false && <span className="badge badge-crit">FAILED</span>}
                    {ev.identityAmbiguous && <span className="badge badge-warn">AMBIGUOUS ID</span>}
                    {ev.beyondAnchor && (
                      <span className="badge badge-crit" title={ev.excludedReason ?? 'Excluded from finalized anchor conclusions'}>
                        BEYOND ANCHOR
                      </span>
                    )}
                    {ev.unrelatedToTarget && <span className="badge badge-neutral">UNRELATED</span>}
                    {ev.metadataFingerprintVerified === false && (
                      <span className="badge badge-warn" title="Metadata SHA-256 fingerprint not verified for this runtime (full SCALE decode not performed)">
                        META FP UNKNOWN
                      </span>
                    )}
                  </div>
                </div>
                <div className="timeline-summary">{ev.summary}</div>
                <div className="timeline-meta">
                  <span>ID: {ev.id}</span>
                  <span>
                    Block: {ev.blockNumber !== null ? `#${ev.blockNumber.toLocaleString('en-US')}` : 'local'}
                  </span>
                  {(ev.extrinsicIndex !== null || ev.eventIndex !== null) && (
                    <span>
                      Ext/Ev: {ev.extrinsicIndex ?? '—'}/{ev.eventIndex ?? '—'}
                      {ev.eventIndexScope === 'transaction' ? ' (tx-local)' : ''}
                    </span>
                  )}
                  {ev.runtimeSpecVersion !== null && <span>RT {ev.runtimeSpecVersion}</span>}
                  <span>{formatTs(ev.timestampMs)}</span>
                  {ev.sourceUrl && (
                    <a href={ev.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      Explorer <ExternalLink size={10} />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
