import { useMemo, useState } from 'react';
import type { FindingRecord, SeverityLevel } from '../types/vulnai';
import { SectionHeader, SeverityText } from './StatusBadge';

interface FindingsViewProps {
  findings: FindingRecord[];
  onUpdateStatus: (id: string, status: FindingRecord['status']) => void;
  onGoToScanner: () => void;
  onInvestigate: (id: string) => void;
}

export function FindingsView({ findings, onUpdateStatus, onGoToScanner, onInvestigate }: FindingsViewProps) {
  const [severityFilter, setSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | FindingRecord['status']>('all');

  const filtered = useMemo(() => {
    return findings.filter((f) => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      return true;
    });
  }, [findings, severityFilter, statusFilter]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Findings Register"
        description="Track confirmed static scanner findings separately from AI-generated hypotheses across authorized assessment runs."
        actions={
          <button
            type="button"
            onClick={onGoToScanner}
            className="px-3.5 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold hover:bg-[#57F8B6] whitespace-nowrap"
          >
            Run New Scan
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'Critical', 'High', 'Medium', 'Low'] as const).map((sev) => (
          <button
            key={sev}
            type="button"
            onClick={() => setSeverityFilter(sev)}
            className={`px-3 py-1.5 font-mono text-xs border transition-colors ${
              severityFilter === sev
                ? 'bg-[#29E3F5]/15 text-[#29E3F5] border-[#29E3F5]/60'
                : 'border-[#1A2E27] bg-[#0B110F] text-[#84A899] hover:text-[#D9F2E6]'
            }`}
          >
            {sev === 'all' ? 'All Severities' : sev}
          </button>
        ))}

        <select
          aria-label="Filter findings by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | FindingRecord['status'])}
          className="ml-auto bg-[#060908] border border-[#1A2E27] px-3 py-1.5 font-mono text-xs text-[#D9F2E6]"
        >
          <option value="all">Status: All</option>
          <option value="open">Open</option>
          <option value="reviewing">Reviewing</option>
          <option value="resolved">Resolved</option>
          <option value="false_positive">False Positive</option>
        </select>
      </div>

      <div className="border border-[#1A2E27] bg-[#0B110F] overflow-x-auto">
        <table className="w-full text-left border-collapse font-mono text-xs">
          <thead>
            <tr className="border-b border-[#1A2E27] text-[#84A899] text-[11px] uppercase">
              <th className="py-3 px-4 font-medium">Severity</th>
              <th className="py-3 px-4 font-medium">Finding</th>
              <th className="py-3 px-4 font-medium">Location</th>
              <th className="py-3 px-4 font-medium">AI Review</th>
              <th className="py-3 px-4 font-medium">OpenCode</th>
              <th className="py-3 px-4 font-medium text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1A2E27]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 px-4 text-center text-[#84A899]">
                  No findings recorded matching the active filters. Run the Security Scanner against the Vulnerability Lab to populate this register.
                </td>
              </tr>
            ) : (
              filtered.map((f) => (
                <tr key={f.id} className="hover:bg-[#0F1714] transition-colors">
                  <td className="py-3 px-4">
                    <SeverityText severity={f.severity} />
                  </td>
                  <td className="py-3 px-4">
                    <div className="text-[#D9F2E6] font-sans font-medium">{f.title}</div>
                    <div className="text-[11px] text-[#84A899] mt-0.5">{f.ruleId} · Confirmed scanner rule</div>
                  </td>
                  <td className="py-3 px-4 text-[#84A899] whitespace-nowrap">
                    {f.filename}:{f.lineNumber}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {f.aiAnalysis ? (
                      <span className="text-[#29E3F5]">
                        {f.aiAnalysis.validatedJson ? 'Validated JSON' : 'Raw text'}
                      </span>
                    ) : (
                      <span className="text-[#84A899]">Not analyzed</span>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onInvestigate(f.id)}
                      className="px-2.5 py-1 border border-[#29E3F5]/50 text-[#29E3F5] hover:bg-[#29E3F5]/10"
                    >
                      Investigate
                    </button>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <select
                      aria-label={`Status for ${f.title}`}
                      value={f.status}
                      onChange={(e) => onUpdateStatus(f.id, e.target.value as FindingRecord['status'])}
                      className="bg-[#060908] border border-[#1A2E27] px-2 py-1 text-xs text-[#D9F2E6]"
                    >
                      <option value="open">Open</option>
                      <option value="reviewing">Reviewing</option>
                      <option value="resolved">Resolved</option>
                      <option value="false_positive">False Positive</option>
                    </select>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
