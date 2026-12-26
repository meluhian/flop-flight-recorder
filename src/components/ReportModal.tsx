import { Check, Copy, Download, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FinancialLedger } from '../accounting/ledger.ts';
import type { DiagnosticReport } from '../diagnostics/types.ts';
import type { NormalizedInvestigation } from '../evidence/types.ts';
import { generateMarkdownReport } from '../reports/markdown.ts';

interface ReportModalProps {
  investigation: NormalizedInvestigation;
  ledger: FinancialLedger;
  diagnostics: DiagnosticReport;
  onClose: () => void;
}

export function ReportModal({ investigation, ledger, diagnostics, onClose }: ReportModalProps) {
  const [maskAddresses, setMaskAddresses] = useState(true);
  const [copied, setCopied] = useState(false);

  const markdown = useMemo(
    () => generateMarkdownReport(investigation, ledger, diagnostics, { maskAddresses }),
    [investigation, ledger, diagnostics, maskAddresses],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${investigation.id}.incident-report.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Sanitized Markdown incident report preview">
      <div className="modal-card">
        <div className="panel-header">
          <h2 className="panel-title">Incident Report Preview (Manual Review Only)</h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close modal">
            <X size={14} />
          </button>
        </div>
        <div className="modal-body">
          <pre className="code-box" style={{ maxHeight: '60vh', whiteSpace: 'pre-wrap' }}>
            {markdown}
          </pre>
        </div>
        <div className="modal-footer">
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={maskAddresses}
              onChange={(e) => setMaskAddresses(e.target.checked)}
            />
            Mask public addresses in report (recommended)
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={handleCopy} id="btn-copy-md">
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? 'Copied' : 'Copy Markdown'}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={handleDownload} id="btn-download-md">
              <Download size={12} />
              Download .md
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
