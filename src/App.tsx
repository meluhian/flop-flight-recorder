import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  FileText,
  FlaskConical,
  Layers,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { useCallback, useMemo, useState, type DragEvent } from 'react';
import { runLiveInvestigation } from './adapters/investigator.ts';
import { fetchVerifiedLiveAnchor, type LiveAnchorInfo } from './adapters/rpcClient.ts';
import { computeFinancialLedger } from './accounting/ledger.ts';
import { DiagnosticsPanel } from './components/DiagnosticsPanel.tsx';
import { FinancialPanel } from './components/FinancialPanel.tsx';
import { Header } from './components/Header.tsx';
import { ReportModal } from './components/ReportModal.tsx';
import { SearchBar } from './components/SearchBar.tsx';
import { Timeline } from './components/Timeline.tsx';
import { runDiagnosticEngine } from './diagnostics/engine.ts';
import { normalizeInvestigation } from './evidence/normalizer.ts';
import { parseAndSanitizeDiagnosticLog } from './evidence/sanitizer.ts';
import type { NormalizedInvestigation } from './evidence/types.ts';
import { SYNTHETIC_SCENARIOS } from './fixtures/scenarios.ts';
import { LIMITS } from './protocol/constants.ts';
import { maskAddress, shortHex } from './protocol/identifiers.ts';
import { createEvidenceBundle, importAndReplayBundle } from './replay/bundle.ts';

interface ReplayBannerState {
  checksumVerified: boolean;
  expectedChecksum: string;
  computedChecksum: string;
  exportedEngineVersion: string;
  conclusionMismatch: boolean;
  warnings: string[];
}

export function App() {
  const [liveAnchor, setLiveAnchor] = useState<LiveAnchorInfo | null>(null);
  const [anchorLoading, setAnchorLoading] = useState(false);
  const [anchorError, setAnchorError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [hint, setHint] = useState<'auto' | 'channel_id' | 'tx_hash'>('auto');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'warn' | 'crit'; message: string } | null>(null);

  const [investigation, setInvestigation] = useState<NormalizedInvestigation | null>(null);
  const [replayBanner, setReplayBanner] = useState<ReplayBannerState | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [rawExpanded, setRawExpanded] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  const ledger = useMemo(
    () => (investigation ? computeFinancialLedger(investigation) : null),
    [investigation],
  );

  const diagnostics = useMemo(
    () => (investigation && ledger ? runDiagnosticEngine(investigation, ledger) : null),
    [investigation, ledger],
  );

  const handleRefreshAnchor = useCallback(async () => {
    setAnchorLoading(true);
    setAnchorError(null);
    try {
      const info = await fetchVerifiedLiveAnchor('official_proxy');
      setLiveAnchor(info);
    } catch (e) {
      setAnchorError(e instanceof Error ? e.message : 'Unable to reach official RPC proxy');
    } finally {
      setAnchorLoading(false);
    }
  }, []);

  const handleClear = useCallback(() => {
    setInvestigation(null);
    setReplayBanner(null);
    setNotice(null);
    setHighlightedId(null);
    setRawExpanded(false);
    setReportOpen(false);
    setQuery('');
  }, []);

  const handleInvestigate = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    setReplayBanner(null);
    setHighlightedId(null);
    try {
      const inv = await runLiveInvestigation(query, hint);
      setInvestigation(inv);
      if (inv.anchor.observedGenesisHash && inv.anchor.finalizedBlockNumber !== null) {
        setLiveAnchor({
          chainName: inv.anchor.chainName,
          genesisHash: inv.anchor.observedGenesisHash,
          genesisMatches: Boolean(inv.anchor.genesisMatches),
          finalizedBlockNumber: inv.anchor.finalizedBlockNumber,
          finalizedBlockHash: inv.anchor.finalizedBlockHash ?? '',
          runtimeVersion: {
            specName: inv.anchor.runtimeSpecName ?? 'flop-testnet',
            implName: 'flop-node',
            specVersion: inv.anchor.runtimeSpecVersion ?? 0,
            transactionVersion: inv.anchor.transactionVersion ?? 0,
          },
          systemVersion: null,
          endpointUsed: 'https://testnet.flop.network/',
          observedAtIso: inv.anchor.observedAtIso,
        });
      }
      if (inv.lookup.outcome !== 'found') {
        setNotice({
          kind: inv.lookup.outcome === 'invalid_identifier' ? 'warn' : 'crit',
          message: `[${inv.lookup.outcome.toUpperCase()}] ${inv.lookup.message}`,
        });
      }
    } catch (e) {
      setNotice({
        kind: 'crit',
        message: `Investigation failed: ${e instanceof Error ? e.message : 'Unknown error'}. Synthetic demo data is never substituted automatically.`,
      });
    } finally {
      setLoading(false);
    }
  }, [query, hint]);

  const handleLoadScenario = useCallback((scenarioId: string) => {
    const found = SYNTHETIC_SCENARIOS.find((s) => s.id === scenarioId);
    if (!found) return;
    setNotice(null);
    setReplayBanner(null);
    setHighlightedId(null);
    setRawExpanded(false);
    const inv = found.build();
    setInvestigation(inv);
    setQuery(inv.channel?.channelId ?? inv.targetTxHash ?? '');
  }, []);

  const handleImportBundleFile = useCallback(async (file: File) => {
    if (file.size > LIMITS.maxImportFileBytes) {
      setNotice({
        kind: 'crit',
        message: `Bundle rejected: file size (${file.size.toLocaleString('en-US')} bytes) exceeds ${LIMITS.maxImportFileBytes.toLocaleString('en-US')} byte limit.`,
      });
      return;
    }
    const text = await file.text();
    const res = await importAndReplayBundle(text);
    if (!res.ok) {
      setNotice({ kind: 'crit', message: `Bundle replay rejected: ${res.error}` });
      return;
    }
    setNotice(null);
    setHighlightedId(null);
    setRawExpanded(false);
    setInvestigation(res.investigation);
    setReplayBanner({
      checksumVerified: res.checksumVerified,
      expectedChecksum: res.expectedChecksum,
      computedChecksum: res.computedChecksum,
      exportedEngineVersion: res.exportedEngineVersion,
      conclusionMismatch: res.conclusionMismatch,
      warnings: res.warnings,
    });
  }, []);

  const handleImportLogFile = useCallback(
    async (file: File) => {
      if (file.size > LIMITS.maxImportFileBytes) {
        setNotice({
          kind: 'crit',
          message: `Log rejected: file size exceeds ${LIMITS.maxImportFileBytes.toLocaleString('en-US')} byte limit.`,
        });
        return;
      }
      const text = await file.text();
      const parsed = parseAndSanitizeDiagnosticLog(text, file.name);
      setNotice(
        parsed.truncated
          ? {
              kind: 'warn',
              message: `Imported log truncated to ${LIMITS.maxImportRecords} lines. Sensitive fields were redacted in-memory.`,
            }
          : null,
      );

      setInvestigation((prev) => {
        if (prev) {
          return normalizeInvestigation({
            ...prev,
            evidence: [...prev.evidence, ...parsed.extractedEvidence],
            redactions: [...prev.redactions, ...parsed.redactions],
            flags: {
              ...prev.flags,
              workerVersion: parsed.detectedFlags.workerVersion ?? prev.flags.workerVersion,
              cliVersion: parsed.detectedFlags.cliVersion ?? prev.flags.cliVersion,
              sdkVersion: parsed.detectedFlags.sdkVersion ?? prev.flags.sdkVersion,
              sdkMaxSupportedSpec:
                parsed.detectedFlags.sdkMaxSupportedSpec ?? prev.flags.sdkMaxSupportedSpec,
              nextFeeMultiplier:
                parsed.detectedFlags.nextFeeMultiplier ?? prev.flags.nextFeeMultiplier,
              daReconstructTimeouts:
                (prev.flags.daReconstructTimeouts ?? 0) +
                parsed.detectedFlags.daReconstructTimeouts,
              transportDisconnect:
                Boolean(prev.flags.transportDisconnect) ||
                parsed.detectedFlags.transportDisconnect,
              signerFenced:
                Boolean(prev.flags.signerFenced) || parsed.detectedFlags.signerFenced,
              offerNonceUsed:
                Boolean(prev.flags.offerNonceUsed) || parsed.detectedFlags.offerNonceUsed,
              offerExpired:
                Boolean(prev.flags.offerExpired) || parsed.detectedFlags.offerExpired,
            },
          });
        }
        return normalizeInvestigation({
          id: `local-log-${Date.now()}`,
          isSynthetic: false,
          title: `Sanitized Log Analysis (${file.name})`,
          anchor: {
            networkId: 'flop_testnet',
            chainName: 'Local Imported Log (No RPC Anchor)',
            expectedGenesisHash:
              '0x918abd58fb16306b30ef3886514cfaebffecb4de43e82b6f8ec4795c43cfd800',
            observedGenesisHash: null,
            genesisMatches: null,
            finalizedBlockNumber: null,
            finalizedBlockHash: null,
            runtimeSpecVersion: null,
            runtimeSpecName: null,
            transactionVersion: null,
            metadataSha256: null,
            finalityTrustModel: 'offline_bundle',
            observedAtIso: new Date().toISOString(),
          },
          lookup: {
            outcome: 'found',
            queryDisplay: file.name,
            checkedSources: ['local_browser_memory'],
            message: `Sanitized ${parsed.sanitizedLines.length} lines locally (${parsed.extractedEvidence.length} diagnostic events extracted).`,
          },
          channel: null,
          targetTxHash: parsed.detectedFlags.txHashes[0] ?? null,
          runtimeRefs: [],
          rawObservations: [],
          evidence: parsed.extractedEvidence,
          conflicts: [],
          missingData: [
            {
              id: 'missing-onchain',
              field: 'Authoritative finalized chain state',
              reason: 'Only a local diagnostic log was imported.',
              impact: 'Off-chain logs alone cannot verify escrow, settlement, or fees.',
              recommendedReadOnlyCheck: 'Look up the associated channel ID or tx hash on FLOP Testnet.',
            },
          ],
          redactions: parsed.redactions,
          duplicateCount: 0,
          outOfOrderDetected: false,
          flags: {
            workerVersion: parsed.detectedFlags.workerVersion,
            cliVersion: parsed.detectedFlags.cliVersion,
            sdkVersion: parsed.detectedFlags.sdkVersion,
            sdkMaxSupportedSpec: parsed.detectedFlags.sdkMaxSupportedSpec,
            nextFeeMultiplier: parsed.detectedFlags.nextFeeMultiplier,
            daReconstructTimeouts: parsed.detectedFlags.daReconstructTimeouts,
            transportDisconnect: parsed.detectedFlags.transportDisconnect,
            signerFenced: parsed.detectedFlags.signerFenced,
            offerNonceUsed: parsed.detectedFlags.offerNonceUsed,
            offerExpired: parsed.detectedFlags.offerExpired,
          },
        });
      });
    },
    [],
  );

  const handleExportBundle = useCallback(async () => {
    if (!investigation || !ledger || !diagnostics) return;
    const bundle = await createEvidenceBundle(investigation, ledger, diagnostics);
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${investigation.id}.evidence-bundle.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [investigation, ledger, diagnostics]);

  const handleJumpToEvidence = useCallback((id: string) => {
    setHighlightedId(id);
    const el = document.getElementById(`evidence-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer.files?.[0];
      if (!file) return;
      if (file.name.toLowerCase().endsWith('.json')) {
        void handleImportBundleFile(file);
      } else {
        void handleImportLogFile(file);
      }
    },
    [handleImportBundleFile, handleImportLogFile],
  );

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <Header
        liveAnchor={liveAnchor}
        anchorLoading={anchorLoading}
        anchorError={anchorError}
        hasInvestigation={investigation !== null}
        onRefreshAnchor={() => void handleRefreshAnchor()}
        onClearInvestigation={handleClear}
      />

      {investigation?.isSynthetic && (
        <div className="synthetic-banner" role="status" id="synthetic-demo-banner">
          <div className="container synthetic-banner-inner">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
              <FlaskConical size={14} />
              {investigation.syntheticLabel ?? 'SYNTHETIC DEMO — Synthetic Fixture Data'}
            </span>
            <span className="mono" style={{ fontSize: 11 }}>
              No real addresses, private logs, or live chain incidents are shown.
            </span>
          </div>
        </div>
      )}

      <main className="container main-content">
        <SearchBar
          query={query}
          hint={hint}
          loading={loading}
          onQueryChange={setQuery}
          onHintChange={setHint}
          onSubmit={() => void handleInvestigate()}
          onImportBundle={(f) => void handleImportBundleFile(f)}
          onImportLog={(f) => void handleImportLogFile(f)}
        />

        {notice && (
          <div className={`status-box ${notice.kind}`} role="alert">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>{notice.message}</div>
          </div>
        )}

        {replayBanner && (
          <div
            className={`replay-banner ${replayBanner.checksumVerified ? '' : 'tampered'}`}
            role="status"
            id="replay-integrity-banner"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <ShieldCheck size={15} />
              {replayBanner.checksumVerified
                ? 'OFFLINE REPLAY — SHA-256 INTEGRITY VERIFIED (recomputed from evidence)'
                : 'WARNING — SHA-256 CHECKSUM MISMATCH (BUNDLE MAY BE ALTERED)'}
            </div>
            <div className="mono" style={{ fontSize: 11, color: '#cbd5e1' }}>
              Expected: {shortHex(`0x${replayBanner.expectedChecksum}`, 12, 10)} · Computed:{' '}
              {shortHex(`0x${replayBanner.computedChecksum}`, 12, 10)} · Exported engine: v
              {replayBanner.exportedEngineVersion}
            </div>
            {replayBanner.warnings.map((w, idx) => (
              <div key={idx} style={{ fontSize: 12 }}>
                • {w}
              </div>
            ))}
          </div>
        )}

        {!investigation || !ledger || !diagnostics ? (
          <>
            <section className="hero-panel">
              <div className="hero-eyebrow">Deterministic Incident Diagnostics</div>
              <h2 className="hero-title">Reconstruct FLOP inference sessions from verifiable evidence.</h2>
              <p className="hero-desc">
                Paste a channel ID, transaction hash, or <code>block:extrinsicIndex</code> above to investigate
                live finalized state, drop a reproducible <code>.evidence-bundle.json</code> to replay offline,
                or inspect one of the synthetic incident scenarios below.
              </p>

              <div className="scenario-grid">
                {SYNTHETIC_SCENARIOS.filter((s) => s.featured).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="scenario-card"
                    id={`demo-scenario-${s.id}`}
                    onClick={() => handleLoadScenario(s.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                      <span className="badge badge-warn">SYNTHETIC</span>
                      <span
                        className={`badge ${
                          s.badge === 'CONFIRMED' ? 'badge-ok' : s.badge === 'CRITICAL' ? 'badge-crit' : 'badge-info'
                        }`}
                      >
                        {s.badge}
                      </span>
                    </div>
                    <div className="scenario-card-title">{s.shortLabel}</div>
                    <div className="scenario-card-desc">{s.description}</div>
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  MORE REGRESSION FIXTURES:
                </span>
                {SYNTHETIC_SCENARIOS.filter((s) => !s.featured).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="btn btn-sm"
                    id={`demo-scenario-${s.id}`}
                    onClick={() => handleLoadScenario(s.id)}
                  >
                    {s.shortLabel}
                  </button>
                ))}
              </div>
            </section>

            <div className={`dropzone ${dragging ? 'dragging' : ''}`} id="replay-dropzone">
              <Upload size={20} style={{ marginBottom: 6 }} />
              <div style={{ fontWeight: 600, marginBottom: 2 }}>
                Drop an Evidence Bundle (.json) to Replay Incident Offline
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Also accepts sanitized CLI/SDK/worker logs (.log, .txt). Zero network requests · In-memory only.
              </div>
            </div>
          </>
        ) : (
          <>
            <section className="inv-bar">
              <div>
                <h2 className="inv-title">{investigation.title}</h2>
                <div className="inv-sub">
                  ID: {investigation.id} · Network: {investigation.anchor.networkId} · Anchor:{' '}
                  {investigation.anchor.finalizedBlockNumber !== null
                    ? `#${investigation.anchor.finalizedBlockNumber.toLocaleString('en-US')}`
                    : 'UNKNOWN'}{' '}
                  · RT: {investigation.anchor.runtimeSpecVersion ?? 'UNKNOWN'}
                  {investigation.channel && (
                    <>
                      {' '}
                      · Agent: {maskAddress(investigation.channel.agent)} · Miner:{' '}
                      {maskAddress(investigation.channel.miner)}
                    </>
                  )}
                </div>
                <div className="primary-callout" id="primary-conclusion-callout">
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {diagnostics.classifications.rootCauseAssessment}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(() => {
                      const p = diagnostics.findings.find(
                        (f) => f.ruleId === diagnostics.primaryFindingRuleId,
                      );
                      const conf = p?.confidence ?? 'UNKNOWN';
                      const cls =
                        conf === 'CONFIRMED'
                          ? 'badge-ok'
                          : conf === 'CONFLICTING'
                            ? 'badge-crit'
                            : conf === 'SUPPORTED'
                              ? 'badge-info'
                              : 'badge-warn';
                      return <span className={`badge ${cls}`}>CONFIDENCE: {conf}</span>;
                    })()}
                    <span className="badge badge-neutral">
                      MISSING: {investigation.missingData.length}
                    </span>
                  </div>
                </div>
              </div>
              <div className="inv-controls">
                <button
                  type="button"
                  className="btn btn-sm"
                  id="btn-export-bundle"
                  onClick={() => void handleExportBundle()}
                >
                  <Download size={12} />
                  Export Evidence (.json)
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  id="btn-open-report"
                  onClick={() => setReportOpen(true)}
                >
                  <FileText size={12} />
                  Incident Report (.md)
                </button>
              </div>
            </section>

            <section className="panel" aria-label="Multi-dimensional session classification">
              <div className="panel-header">
                <h2 className="panel-title">
                  <Layers size={14} />
                  Session Classification Summary (7 Independent Axes)
                </h2>
                <span className="badge badge-neutral">
                  FINALITY: {investigation.anchor.finalityTrustModel}
                </span>
              </div>
              <div className="panel-body">
                <div className="dim-grid">
                  <div className="dim-cell">
                    <div className="dim-label">Channel Lifecycle</div>
                    <div className="dim-value">{diagnostics.classifications.channelLifecycleState}</div>
                  </div>
                  <div className="dim-cell">
                    <div className="dim-label">Inference Outcome</div>
                    <div className="dim-value">{diagnostics.classifications.inferenceExecutionOutcome}</div>
                  </div>
                  <div className="dim-cell">
                    <div className="dim-label">Evidence Publication</div>
                    <div className="dim-value">{diagnostics.classifications.evidencePublicationState}</div>
                  </div>
                  <div className="dim-cell">
                    <div className="dim-label">Settlement State</div>
                    <div className="dim-value">{diagnostics.classifications.settlementState}</div>
                  </div>
                  <div className="dim-cell">
                    <div className="dim-label">Escrow State</div>
                    <div className="dim-value">{diagnostics.classifications.escrowState}</div>
                  </div>
                  <div className="dim-cell">
                    <div className="dim-label">Voucher Issuance</div>
                    <div className="dim-value">{diagnostics.classifications.voucherIssuanceState}</div>
                  </div>
                  <div className="dim-cell dim-root">
                    <div className="dim-label">Primary Root-Cause Assessment</div>
                    <div className="dim-value">{diagnostics.classifications.rootCauseAssessment}</div>
                  </div>
                </div>
              </div>
            </section>

            <div className="two-col">
              <div>
                <DiagnosticsPanel
                  diagnostics={diagnostics}
                  onJumpToEvidence={handleJumpToEvidence}
                />
                <Timeline
                  evidence={investigation.evidence}
                  highlightedId={highlightedId}
                  duplicateCount={investigation.duplicateCount}
                  outOfOrderDetected={investigation.outOfOrderDetected}
                />
              </div>
              <div>
                <FinancialPanel ledger={ledger} />

                <details className="panel" open aria-label="Coverage, conflicts, and redactions">
                  <summary className="panel-header">
                    <h2 className="panel-title">
                      <Database size={14} />
                      Coverage, Gaps & Redactions
                    </h2>
                    <span className="badge badge-neutral">
                      {investigation.lookup.outcome.toUpperCase()}
                    </span>
                  </summary>
                  <div className="panel-body">
                    <p className="finding-detail">
                      <strong>Lookup status:</strong> {investigation.lookup.message}
                    </p>
                    <p className="finding-detail">
                      <strong>Checked sources:</strong>{' '}
                      <span className="mono">
                        {investigation.lookup.checkedSources.join(', ') || 'none'}
                      </span>
                    </p>

                    {investigation.conflicts.length > 0 && (
                      <>
                        <div className="finding-section-title">Detected Conflicts</div>
                        <ul className="finding-list">
                          {investigation.conflicts.map((c) => (
                            <li key={c.id} style={{ color: '#fca5a5' }}>
                              <strong>{c.field}</strong>: {c.sourceA}=&quot;{c.valueA}&quot; vs{' '}
                              {c.sourceB}=&quot;{c.valueB}&quot;
                            </li>
                          ))}
                        </ul>
                      </>
                    )}

                    {investigation.missingData.length > 0 && (
                      <>
                        <div className="finding-section-title">Missing Data</div>
                        <ul className="finding-list">
                          {investigation.missingData.map((m) => (
                            <li key={m.id}>
                              <strong>{m.field}:</strong> {m.reason}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}

                    {investigation.redactions.length > 0 && (
                      <>
                        <div className="finding-section-title">Redaction Manifest</div>
                        <ul className="finding-list">
                          {investigation.redactions.map((r) => (
                            <li key={r.kind}>
                              <code>{r.kind}</code> ({r.count}): {r.note}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}

                    <div style={{ marginTop: 12 }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        id="btn-toggle-raw"
                        onClick={() => setRawExpanded((v) => !v)}
                      >
                        {rawExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        {rawExpanded ? 'Hide' : 'Inspect'} Sanitized Raw Evidence
                      </button>
                    </div>
                    {rawExpanded && (
                      <pre className="code-box" style={{ marginTop: 10 }}>
                        {JSON.stringify(
                          {
                            anchor: investigation.anchor,
                            runtimeRefs: investigation.runtimeRefs,
                            observations: investigation.rawObservations,
                            evidenceCount: investigation.evidence.length,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    )}
                  </div>
                </details>
              </div>
            </div>
          </>
        )}
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <span>
            FLOP Flight Recorder v1.0.3 · MIT License · Strictly read-only, no wallet, no telemetry,
            ₹0 recurring cost architecture.
          </span>
          <span>
            RPC-reported finality is not independently verified GRANDPA consensus proof.
          </span>
        </div>
      </footer>

      {reportOpen && investigation && ledger && diagnostics && (
        <ReportModal
          investigation={investigation}
          ledger={ledger}
          diagnostics={diagnostics}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}
