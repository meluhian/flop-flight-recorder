import { Activity, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { LiveAnchorInfo } from '../adapters/rpcClient.ts';

interface HeaderProps {
  liveAnchor: LiveAnchorInfo | null;
  anchorLoading: boolean;
  anchorError: string | null;
  hasInvestigation: boolean;
  onRefreshAnchor: () => void;
  onClearInvestigation: () => void;
}

export function Header({
  liveAnchor,
  anchorLoading,
  anchorError,
  hasInvestigation,
  onRefreshAnchor,
  onClearInvestigation,
}: HeaderProps) {
  return (
    <header className="top-header">
      <div className="container top-header-inner">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <Activity size={17} />
          </div>
          <div>
            <h1 className="brand-title">FLOP Flight Recorder</h1>
            <div className="brand-sub">Read-only · Zero-cost · Session Diagnostics</div>
          </div>
        </div>

        <div className="header-telemetry">
          {liveAnchor ? (
            <>
              <span
                className={`telemetry-chip ${liveAnchor.genesisMatches ? 'ok' : 'crit'}`}
                title={`Genesis: ${liveAnchor.genesisHash}`}
              >
                <ShieldCheck size={12} />
                {liveAnchor.genesisMatches ? 'GENESIS OK' : 'GENESIS MISMATCH'}
              </span>
              <span className="telemetry-chip" title="RPC-reported finalized block (not independently verified GRANDPA proof)">
                FIN #{liveAnchor.finalizedBlockNumber.toLocaleString('en-US')}
              </span>
              <span className="telemetry-chip">
                RT {liveAnchor.runtimeVersion.specVersion}
              </span>
            </>
          ) : anchorError ? (
            <span className="telemetry-chip warn" title={anchorError}>
              RPC OFFLINE (LOCAL OK)
            </span>
          ) : (
            <span className="telemetry-chip">ANCHOR: ON-DEMAND</span>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={onRefreshAnchor}
            disabled={anchorLoading}
            id="btn-refresh-anchor"
            title="Fetch finalized block anchor from official FLOP Testnet RPC (via local/relay proxy)"
          >
            <RefreshCw size={12} className={anchorLoading ? 'spin' : undefined} />
            {anchorLoading ? 'Checking…' : 'Check Live Head'}
          </button>

          {hasInvestigation && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onClearInvestigation}
              id="btn-clear-investigation"
            >
              <Trash2 size={12} />
              Clear
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
