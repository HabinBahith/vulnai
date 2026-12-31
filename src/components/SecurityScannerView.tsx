import { useState } from 'react';
import { ShieldAlert, Sparkles } from 'lucide-react';
import { VULNERABILITY_LAB_TARGETS } from '../data/vulnLab';
import type { AiAssignments, FindingRecord, LocalModel, ScanRecord } from '../types/vulnai';
import { ConnectionStatusText, SectionHeader, SeverityText } from './StatusBadge';

interface SecurityScannerViewProps {
  allModels: LocalModel[];
  selectedModelUid: string | null;
  assignments: AiAssignments;
  findings: FindingRecord[];
  scans: ScanRecord[];
  onRunScan: (targetId: string, runAiAnalysis: boolean) => Promise<void>;
  onRunSecondOpinion: (findingId: string) => Promise<void>;
  onOpenControlCenter: () => void;
  isScanning: boolean;
  lastScanNotice: string | null;
}

export function SecurityScannerView({
  allModels,
  selectedModelUid,
  assignments,
  findings,
  scans,
  onRunScan,
  onRunSecondOpinion,
  onOpenControlCenter,
  isScanning,
  lastScanNotice,
}: SecurityScannerViewProps) {
  const [selectedTargetId, setSelectedTargetId] = useState(VULNERABILITY_LAB_TARGETS[0].id);
  const [includeAiAnalysis, setIncludeAiAnalysis] = useState(true);

  const analystUid = assignments.security_analyst ?? selectedModelUid;
  const analystModel = allModels.find((m) => m.uid === analystUid) ?? null;
  const secondOpinionUid = assignments.second_opinion;
  const secondOpinionModel = allModels.find((m) => m.uid === secondOpinionUid) ?? null;

  const targetFindings = findings.filter((f) => f.targetId === selectedTargetId);
  const selectedTarget = VULNERABILITY_LAB_TARGETS.find((t) => t.id === selectedTargetId) ?? VULNERABILITY_LAB_TARGETS[0];

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Security Scanner"
        description="Runs deterministic static rules against the authorized local Vulnerability Lab, then optionally forwards collected evidence to your assigned Security Analyst model."
        actions={
          <button
            type="button"
            onClick={onOpenControlCenter}
            className="px-3.5 py-2 border border-[#1A2E27] bg-[#0B110F] font-mono text-xs text-[#29E3F5] hover:border-[#29E3F5] whitespace-nowrap"
          >
            Configure AI Analyst
          </button>
        }
      />

      {/* Scan Runner Controls */}
      <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-5">
            <label htmlFor="scanner-target-select" className="block font-mono text-xs text-[#84A899] mb-1.5">
              Authorized Demo Target
            </label>
            <select
              id="scanner-target-select"
              value={selectedTargetId}
              onChange={(e) => setSelectedTargetId(e.target.value)}
              className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2.5 font-mono text-xs text-[#D9F2E6]"
            >
              {VULNERABILITY_LAB_TARGETS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} — {t.filename}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-4 border border-[#1A2E27] bg-[#060908] px-3.5 py-2 font-mono text-xs space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#84A899]">Assigned Analyst</span>
              <ConnectionStatusText
                state={analystModel ? 'online' : 'offline'}
                labelOverride={analystModel ? 'READY' : 'NONE'}
              />
            </div>
            <div className="text-[#D9F2E6] truncate">
              {analystModel ? `${analystModel.id} (${analystModel.providerName})` : 'Static scan only (no model)'}
            </div>
          </div>

          <div className="lg:col-span-3">
            <button
              type="button"
              disabled={isScanning}
              onClick={() => void onRunScan(selectedTargetId, includeAiAnalysis)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold hover:bg-[#57F8B6] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <ShieldAlert className="h-4 w-4" />
              {isScanning ? 'Scanning...' : 'Run Security Scan'}
            </button>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 font-mono text-xs text-[#D9F2E6] cursor-pointer">
          <input
            type="checkbox"
            checked={includeAiAnalysis}
            onChange={(e) => setIncludeAiAnalysis(e.target.checked)}
            className="accent-[#34F5A5]"
          />
          Request structured JSON hypothesis from assigned local AI model after static scan
        </label>

        {lastScanNotice ? (
          <div className="border border-[#29E3F5]/40 bg-[#081518] px-3.5 py-2.5 font-mono text-xs text-[#29E3F5]">
            {lastScanNotice}
          </div>
        ) : null}
      </section>

      {/* Side-by-side Confirmed Evidence vs AI Hypothesis */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
            Results for {selectedTarget.name}
          </h3>
          <span className="font-mono text-xs text-[#84A899]">
            {targetFindings.length} confirmed scanner findings
          </span>
        </div>

        {targetFindings.length === 0 ? (
          <div className="border border-[#1A2E27] bg-[#0B110F] p-8 text-center space-y-2">
            <div className="font-display text-base font-semibold text-[#D9F2E6]">
              No scan results for this target yet
            </div>
            <p className="text-xs text-[#84A899]">
              Click Run Security Scan above to collect confirmed static scanner evidence from {selectedTarget.filename}.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {targetFindings.map((finding) => (
              <div key={finding.id} className="grid grid-cols-1 xl:grid-cols-2 border border-[#1A2E27] bg-[#0B110F]">
                {/* Confirmed Scanner Evidence */}
                <div className="p-5 space-y-3 border-b xl:border-b-0 xl:border-r border-[#1A2E27]">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-[11px] text-[#34F5A5] uppercase tracking-wider">
                        Confirmed Scanner Evidence · {finding.ruleId}
                      </div>
                      <h4 className="mt-1 font-display text-base font-semibold text-[#D9F2E6]">
                        {finding.title}
                      </h4>
                    </div>
                    <SeverityText severity={finding.severity} />
                  </div>
                  <div className="font-mono text-xs text-[#84A899]">
                    {finding.filename}:{finding.lineNumber} · {finding.category}
                  </div>
                  <pre className="border border-[#1A2E27] bg-[#060908] p-3 font-mono text-xs text-[#F5B041] overflow-x-auto">
                    {finding.evidenceSnippet}
                  </pre>
                  <p className="text-xs text-[#D9F2E6]/90 leading-relaxed">{finding.explanation}</p>
                  <div className="text-xs text-[#84A899]">
                    <span className="font-mono text-[#34F5A5]">Recommended Fix:</span> {finding.recommendedFix}
                  </div>
                </div>

                {/* AI Hypothesis Column */}
                <div className="p-5 space-y-3 bg-[#080D0B]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#29E3F5] uppercase tracking-wider">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>AI-Generated Hypothesis</span>
                    </div>
                    {finding.aiAnalysis ? (
                      <span className="font-mono text-[11px] text-[#84A899]">
                        JSON: {finding.aiAnalysis.validatedJson ? 'Validated' : 'Unvalidated text'}
                      </span>
                    ) : null}
                  </div>

                  {!finding.aiAnalysis ? (
                    <p className="text-xs text-[#84A899] leading-relaxed">
                      No AI hypothesis attached yet. Connect a local model in the AI Control Center and re-run the scan with AI analysis enabled to generate a structured review beside the scanner evidence.
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-xs">
                      <div className="font-mono text-[11px] text-[#84A899]">
                        Model: {finding.aiAnalysis.analyzedByModel} · Confidence: {finding.aiAnalysis.confidence}
                      </div>
                      <p className="text-[#D9F2E6] leading-relaxed">{finding.aiAnalysis.summary}</p>
                      <div>
                        <div className="font-mono text-[11px] text-[#84A899]">Risk Hypothesis</div>
                        <p className="text-[#D9F2E6]/90 mt-0.5">{finding.aiAnalysis.riskHypothesis}</p>
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-[#84A899]">
                        {finding.aiAnalysis.remediationSteps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {secondOpinionModel && finding.aiAnalysis ? (
                    <div className="pt-3 border-t border-[#1A2E27]">
                      {finding.secondOpinion ? (
                        <div className="text-xs space-y-1">
                          <div className="font-mono text-[11px] text-[#F5B041]">
                            Second Opinion ({finding.secondOpinion.analyzedByModel})
                          </div>
                          <p className="text-[#D9F2E6]/90">{finding.secondOpinion.summary}</p>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onRunSecondOpinion(finding.id)}
                          className="px-3 py-1.5 border border-[#29E3F5]/50 font-mono text-[11px] text-[#29E3F5] hover:bg-[#29E3F5]/10"
                        >
                          Request Second Opinion ({secondOpinionModel.id})
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Scan History */}
      {scans.length > 0 ? (
        <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-3">
          <h3 className="font-display text-base font-semibold text-[#D9F2E6]">Scan History</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#1A2E27] text-[#84A899]">
                  <th className="py-2 pr-4 font-medium">Target</th>
                  <th className="py-2 pr-4 font-medium">Time</th>
                  <th className="py-2 pr-4 font-medium">Findings</th>
                  <th className="py-2 pr-4 font-medium">Model</th>
                  <th className="py-2 font-medium">AI Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A2E27]">
                {scans.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-4 text-[#D9F2E6]">{s.targetName}</td>
                    <td className="py-2 pr-4 text-[#84A899] tabular-nums">{new Date(s.scannedAt).toLocaleTimeString()}</td>
                    <td className="py-2 pr-4 text-[#F5B041] tabular-nums">{s.findingCount}</td>
                    <td className="py-2 pr-4 text-[#84A899]">{s.modelUsed ?? 'None'}</td>
                    <td className="py-2 text-[#29E3F5]">{s.aiStatus.replace('_', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
