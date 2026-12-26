import { FileUp, Lock, Search, Upload } from 'lucide-react';
import { useRef, type FormEvent } from 'react';

interface SearchBarProps {
  query: string;
  hint: 'auto' | 'channel_id' | 'tx_hash';
  loading: boolean;
  onQueryChange: (value: string) => void;
  onHintChange: (hint: 'auto' | 'channel_id' | 'tx_hash') => void;
  onSubmit: () => void;
  onImportBundle: (file: File) => void;
  onImportLog: (file: File) => void;
}

export function SearchBar({
  query,
  hint,
  loading,
  onQueryChange,
  onHintChange,
  onSubmit,
  onImportBundle,
  onImportLog,
}: SearchBarProps) {
  const bundleInputRef = useRef<HTMLInputElement>(null);
  const logInputRef = useRef<HTMLInputElement>(null);

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  return (
    <section className="search-panel" aria-label="Investigation search">
      <form className="search-row" onSubmit={handleFormSubmit}>
        <select
          id="lookup-mode-select"
          className="search-select"
          value={hint}
          onChange={(e) => onHintChange(e.target.value as 'auto' | 'channel_id' | 'tx_hash')}
          aria-label="Lookup mode"
        >
          <option value="auto">Auto detect</option>
          <option value="channel_id">Channel ID</option>
          <option value="tx_hash">Tx Hash</option>
        </select>

        <div className="search-input-wrap">
          <Search size={14} className="search-input-icon" aria-hidden="true" />
          <input
            id="lookup-input"
            type="text"
            className="search-input"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="0x… channel ID, tx hash, or <blockNumber>:<extrinsicIndex> (e.g. 2013231:176)"
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={loading} id="btn-investigate">
          {loading ? 'Investigating…' : 'Investigate'}
        </button>
      </form>

      <div className="search-meta-row">
        <span className="privacy-note">
          <Lock size={12} aria-hidden="true" />
          Queries run on demand only. Public RPC/indexer endpoints can observe lookup identifiers. Imported files stay strictly in browser memory.
        </span>

        <div className="search-actions">
          <input
            ref={bundleInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            id="file-import-bundle"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportBundle(file);
              e.target.value = '';
            }}
          />
          <input
            ref={logInputRef}
            type="file"
            accept=".log,.txt,.json,text/plain,application/json"
            hidden
            id="file-import-log"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportLog(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => bundleInputRef.current?.click()}
            id="btn-replay-bundle"
          >
            <Upload size={12} />
            Replay Bundle (.json)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => logInputRef.current?.click()}
            id="btn-import-log"
          >
            <FileUp size={12} />
            Import Sanitized Log
          </button>
        </div>
      </div>
    </section>
  );
}
