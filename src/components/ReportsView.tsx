import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileJson, FileText } from 'lucide-react';
import type { ProjectFindingRecord, ProjectScanResult, UploadedProject } from '../types/vulnai';
import {
  buildProjectReportJson,
  buildProjectReportMarkdown,
  exportProjectReportPdf,
} from '../utils/projectReport';
import { SectionHeader, SeverityText } from './StatusBadge';

interface ReportsViewProps {
  project: UploadedProject | null;
  scanResult: ProjectScanResult | null;
  findings: ProjectFindingRecord[];
  selectedModelLabel: string;
  onGoToScanner: () => void;
}

export function ReportsView({
  project,
  scanResult,
  findings,
  selectedModelLabel,
  onGoToScanner,
}: ReportsViewProps) {
  const [copied, setCopied] = useState(false);

  const markdown = useMemo(
    () => buildProjectReportMarkdown(project, scanResult, findings, selectedModelLabel),
    [project, scanResult, findings, selectedModelLabel]
  );

  const counts = scanResult?.severityCounts ?? {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
    Info: 0,
  };
  const maxBar = Math.max(1, counts.Critical, counts.High, counts.Medium, counts.Low, counts.Info);
  const aiReviewedCount = findings.filter((f) => Boolean(f.aiReview)).length;

  const slug =
    (project?.name ?? 'vulnai-project').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) ||
    'vulnai-project';

  const handleCopy = () => {
    navigator.clipboard?.writeText(markdown).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadJson = () => {
    const payload = buildProjectReportJson(project, scanResult, findings, selectedModelLabel);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-security-report.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadMarkdown = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-security-report.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPdf = () => {
    exportProjectReportPdf(project, scanResult, findings, selectedModelLabel);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Security Reports"
        description="Project summary, severity distribution, scanner provenance, redacted evidence, and AI review notes ready for PDF, JSON, or Markdown export."
        actions={
          <>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#1A2E27] bg-[#0B110F] font-mono text-xs text-[#D9F2E6] hover:border-[#29E3F5] whitespace-nowrap"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#34F5A5]" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy MD'}
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#29E3F5]/50 bg-[#0B110F] font-mono text-xs text-[#29E3F5] hover:bg-[#29E3F5]/10 whitespace-nowrap"
            >
              <FileJson className="h-3.5 w-3.5" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={handleDownloadMarkdown}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#1A2E27] bg-[#0B110F] font-mono text-xs text-[#D9F2E6] hover:border-[#34F5A5] whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5" />
              Export .md
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold hover:bg-[#57F8B6] whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </button>
          </>
        }
      />

      {!project ? (
        <div className="border border-[#1A2E27] bg-[#0B110F] p-10 text-center space-y-3">
          <div className="font-display text-lg font-semibold text-[#D9F2E6]">
            No project report available yet
          </div>
          <p className="text-sm text-[#84A899] max-w-lg mx-auto">
            Upload a software project in Project Scanner and run an analysis to populate the security summary, language breakdown, and exportable reports.
          </p>
          <button
            type="button"
            onClick={onGoToScanner}
            className="mt-2 px-5 py-2.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold hover:bg-[#57F8B6]"
          >
            Go to Project Scanner
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Summary */}
            <section className="xl:col-span-7 border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-[11px] text-[#34F5A5] uppercase tracking-wider">
                    Project Audit Summary {project.isDemoSample ? '· DEMO SAMPLE' : ''}
                  </div>
                  <h3 className="mt-0.5 font-display text-xl font-semibold text-[#D9F2E6]">
                    {project.name}
                  </h3>
                </div>
                <span className="font-mono text-xs text-[#84A899]">
                  {scanResult ? new Date(scanResult.scannedAt).toLocaleString() : 'Not scanned yet'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
                <div className="border border-[#1A2E27] bg-[#060908] p-3">
                  <div className="text-[#84A899]">Files</div>
                  <div className="mt-1 text-lg text-[#D9F2E6] tabular-nums">{project.fileCount}</div>
                </div>
                <div className="border border-[#1A2E27] bg-[#060908] p-3">
                  <div className="text-[#84A899]">Findings</div>
                  <div className="mt-1 text-lg text-[#F5B041] tabular-nums">{findings.length}</div>
                </div>
                <div className="border border-[#1A2E27] bg-[#060908] p-3">
                  <div className="text-[#84A899]">AI Reviewed</div>
                  <div className="mt-1 text-lg text-[#29E3F5] tabular-nums">{aiReviewedCount}</div>
                </div>
                <div className="border border-[#1A2E27] bg-[#060908] p-3">
                  <div className="text-[#84A899]">Status</div>
                  <div className="mt-1 text-xs text-[#34F5A5]">
                    {scanResult ? (scanResult.complete ? 'COMPLETE' : 'PARTIAL') : 'PENDING'}
                  </div>
                </div>
              </div>

              {project.languages.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-mono text-xs text-[#84A899]">Language Breakdown</div>
                  <div className="flex flex-wrap gap-2">
                    {project.languages.map((l) => (
                      <span
                        key={l.name}
                        className="font-mono text-[11px] px-2.5 py-1 border border-[#1A2E27] bg-[#060908] text-[#D9F2E6]"
                      >
                        {l.name}: {l.files} ({l.percentage}%)
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="text-xs font-mono text-[#84A899]">
                AI Model: <span className="text-[#D9F2E6]">{selectedModelLabel}</span>
              </div>
            </section>

            {/* Severity distribution */}
            <section className="xl:col-span-5 border border-[#1A2E27] bg-[#0B110F] p-5 space-y-3">
              <h3 className="font-display text-base font-semibold text-[#D9F2E6]">
                Severity Distribution
              </h3>
              <div className="space-y-2.5 font-mono text-xs">
                {(['Critical', 'High', 'Medium', 'Low', 'Info'] as const).map((sev) => {
                  const val = counts[sev];
                  const pct = Math.round((val / maxBar) * 100);
                  const barColor =
                    sev === 'Critical'
                      ? 'bg-[#FF5470]'
                      : sev === 'High'
                        ? 'bg-[#F5B041]'
                        : sev === 'Medium'
                          ? 'bg-[#29E3F5]'
                          : sev === 'Low'
                            ? 'bg-[#34F5A5]'
                            : 'bg-[#84A899]';
                  return (
                    <div key={sev} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <SeverityText severity={sev} />
                        <span className="text-[#D9F2E6] tabular-nums">{val}</span>
                      </div>
                      <div className="h-2 bg-[#060908] border border-[#1A2E27]">
                        <div className={`h-full ${barColor}`} style={{ width: `${val === 0 ? 0 : Math.max(4, pct)}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Markdown Preview */}
          <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#D9F2E6]">
                Report Preview
              </h3>
              <span className="font-mono text-[11px] text-[#84A899]">
                Secrets automatically redacted
              </span>
            </div>
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-6 text-[#D9F2E6] bg-[#060908] border border-[#1A2E27] p-4 max-h-[56vh] overflow-y-auto">
              {markdown}
            </pre>
          </section>
        </>
      )}
    </div>
  );
}
