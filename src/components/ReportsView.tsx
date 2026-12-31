import { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { FindingRecord } from '../types/vulnai';
import { generateMarkdownReport } from '../utils/scanner';
import { SectionHeader } from './StatusBadge';

interface ReportsViewProps {
  findings: FindingRecord[];
  selectedModelLabel: string;
}

export function ReportsView({ findings, selectedModelLabel }: ReportsViewProps) {
  const [copied, setCopied] = useState(false);

  const markdown = useMemo(
    () => generateMarkdownReport(findings, selectedModelLabel),
    [findings, selectedModelLabel]
  );

  const handleCopy = () => {
    navigator.clipboard?.writeText(markdown).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vulnai-assessment-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Security Reports"
        description="Export structured assessment reports separating deterministic scanner evidence from AI-generated hypotheses."
        actions={
          <>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#1A2E27] bg-[#0B110F] font-mono text-xs text-[#D9F2E6] hover:border-[#29E3F5] whitespace-nowrap"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#34F5A5]" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied Markdown' : 'Copy Markdown'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold hover:bg-[#57F8B6] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export .md Report
            </button>
          </>
        }
      />

      <div className="border border-[#1A2E27] bg-[#0B110F] p-5">
        <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-[#D9F2E6] max-h-[68vh] overflow-y-auto">
          {markdown}
        </pre>
      </div>
    </div>
  );
}
