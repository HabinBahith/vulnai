import {
  ArrowRight,
  Cpu,
  FileCode2,
  FolderSearch,
  ShieldCheck,
  Terminal,
  Upload,
} from 'lucide-react';
import type {
  CompanionStatus,
  ConnectionState,
  ExperienceMode,
  InferenceEvent,
  LocalModel,
  NavSection,
  OpenCodeStatus,
  ProjectFindingRecord,
  ProjectScanResult,
  ProviderStatus,
  ScannerAvailability,
  UploadedProject,
} from '../types/vulnai';
import { formatBytes } from '../utils/scanner';
import { ConnectionStatusText, SeverityText } from './StatusBadge';

interface OverviewViewProps {
  mode: ExperienceMode;
  companion: CompanionStatus;
  openCode: OpenCodeStatus;
  providers: ProviderStatus[];
  allModels: LocalModel[];
  selectedModel: LocalModel | null;
  hfState: ConnectionState;
  scannerAvailability: ScannerAvailability[];
  uploadedProject: UploadedProject | null;
  projectScan: ProjectScanResult | null;
  projectFindings: ProjectFindingRecord[];
  inferenceHistory: InferenceEvent[];
  onNavigate: (section: NavSection) => void;
  onRefreshProviders: () => void;
}

export function OverviewView({
  mode,
  companion,
  openCode,
  providers,
  allModels,
  selectedModel,
  hfState,
  scannerAvailability,
  uploadedProject,
  projectScan,
  projectFindings,
  inferenceHistory,
  onNavigate,
  onRefreshProviders,
}: OverviewViewProps) {
  const magnitude = providers.find((p) => p.kind === 'magnitude');
  const connectedCount =
    (magnitude?.state === 'online' ? 1 : 0) + (openCode.state === 'online' ? 1 : 0);
  const availableScannerCount = scannerAvailability.filter((s) => s.available).length;

  const criticalCount = projectFindings.filter((f) => f.severity === 'Critical').length;
  const highCount = projectFindings.filter((f) => f.severity === 'High').length;

  const statusRows = [
    {
      label: 'FASTAPI LOCAL BRIDGE',
      state: companion.state,
      detail: companion.state === 'online' ? companion.url : `Unreachable (${companion.url})`,
    },
    {
      label: 'MAGNITUDE ENGINE (PRIMARY AI)',
      state: magnitude?.state ?? 'offline',
      detail:
        magnitude?.state === 'online'
          ? `${magnitude.models.length} models · ${magnitude.magnitudeHealth?.gpu ?? 'local GPU'}`
          : magnitude?.baseUrl ?? '127.0.0.1:10100',
    },
    {
      label: 'OPENCODE AGENT (OPTIONAL)',
      state: openCode.state,
      detail:
        openCode.state === 'online'
          ? `${openCode.version ? `v${openCode.version} · ` : ''}${openCode.url}`
          : openCode.url,
    },
    {
      label: 'HUGGING FACE HUB',
      state: hfState,
      detail: hfState === 'online' ? 'Model discovery feed reachable' : 'Hub API unavailable',
    },
    {
      label: 'ACTIVE ANALYSIS MODEL',
      state: selectedModel ? ('online' as ConnectionState) : ('offline' as ConnectionState),
      stateLabel: selectedModel ? 'SELECTED' : 'NONE',
      detail: selectedModel ? `${selectedModel.id} (${selectedModel.providerName})` : 'Select in AI Models',
    },
    {
      label: 'STATIC SCANNERS',
      state: availableScannerCount > 0 ? ('online' as ConnectionState) : ('checking' as ConnectionState),
      stateLabel: `${availableScannerCount} / ${scannerAvailability.length || 5} READY`,
      detail:
        scannerAvailability.length > 0
          ? scannerAvailability
              .filter((s) => s.available)
              .map((s) => s.name)
              .join(', ') || 'Checking host tools...'
          : 'Built-in static rules active',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Primary Hero Call-to-Action */}
      <section className="border border-[#34F5A5]/40 bg-[#0A1310] p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="space-y-2.5 max-w-2xl">
          <div className="font-mono text-xs text-[#34F5A5] uppercase tracking-[0.16em]">
            Local AI Software Security Auditor
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#D9F2E6]">
            Audit Your Software Project Locally
          </h2>
          <p className="text-sm text-[#84A899] leading-relaxed">
            Upload a ZIP project archive or individual source, dependency, and configuration files. VULNAI runs static security checks with redacted secrets, explains findings with Magnitude, and optionally investigates and proposes fixes via OpenCode.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('scanner')}
            className="inline-flex items-center gap-2.5 px-5 py-3 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold tracking-wider hover:bg-[#57F8B6] transition-colors whitespace-nowrap"
          >
            <Upload className="h-4 w-4" />
            ANALYZE YOUR PROJECT
          </button>
          <button
            type="button"
            onClick={() => onNavigate('ai-control-center')}
            className="inline-flex items-center gap-2 px-4 py-3 border border-[#274A3E] bg-[#060908] text-[#29E3F5] font-mono text-xs hover:border-[#29E3F5] transition-colors whitespace-nowrap"
          >
            <Cpu className="h-4 w-4" />
            AI Models
          </button>
        </div>
      </section>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 border border-[#1A2E27] bg-[#0B110F] divide-y xl:divide-y-0 xl:divide-x divide-[#1A2E27]">
        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Project Status</div>
          <div className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#D9F2E6]">
            {uploadedProject ? `${uploadedProject.fileCount} files` : 'No project'}
          </div>
          <div className="mt-1 text-xs text-[#84A899] truncate">
            {uploadedProject
              ? `${uploadedProject.name} · ${formatBytes(uploadedProject.totalSizeBytes)}`
              : 'Upload ZIP or files to begin'}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Total Vulnerabilities</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#F5B041]">
            {projectFindings.length}
          </div>
          <div className="mt-1 text-xs text-[#84A899]">
            {projectScan ? `${criticalCount} critical · ${highCount} high` : 'Run scan to inspect'}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Local AI Services</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#34F5A5]">
            {connectedCount}
            <span className="text-base text-[#84A899] font-normal"> / 2</span>
          </div>
          <div className="mt-1 text-xs text-[#84A899] tabular-nums">
            {allModels.length} Magnitude model{allModels.length === 1 ? '' : 's'} discovered
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Scanners Ready</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#29E3F5]">
            {availableScannerCount}
            <span className="text-base text-[#84A899] font-normal"> / {scannerAvailability.length || 5}</span>
          </div>
          <div className="mt-1 text-xs text-[#84A899]">
            Built-in rules + installed CLI tools
          </div>
        </div>
      </div>

      {/* Main Grid: System Status Console + Active Project Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-7 border border-[#1A2E27] bg-[#0B110F] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#1A2E27] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-display text-base font-semibold text-[#D9F2E6]">
              <Terminal className="h-4 w-4 text-[#34F5A5]" />
              <span>Local AI & Scanner Status</span>
            </div>
            <button
              type="button"
              onClick={onRefreshProviders}
              className="font-mono text-[11px] text-[#29E3F5] hover:underline whitespace-nowrap"
            >
              Re-check all
            </button>
          </div>

          <div className="divide-y divide-[#1A2E27] flex-1">
            {statusRows.map((row) => (
              <div
                key={row.label}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium text-[#D9F2E6] tracking-wide">
                    {row.label}
                  </div>
                  <div className="font-mono text-[11px] text-[#84A899] truncate">
                    {row.detail}
                  </div>
                </div>
                <div className="shrink-0">
                  <ConnectionStatusText state={row.state} labelOverride={row.stateLabel} />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="xl:col-span-5 border border-[#1A2E27] bg-[#0B110F] p-5 flex flex-col justify-between gap-5">
          {uploadedProject ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-[11px] text-[#34F5A5] uppercase tracking-wider">
                    Active Workspace {uploadedProject.isDemoSample ? '· DEMO SAMPLE' : ''}
                  </div>
                  <h3 className="mt-1 font-display text-lg font-semibold text-[#D9F2E6]">
                    {uploadedProject.name}
                  </h3>
                </div>
                <FileCode2 className="h-5 w-5 text-[#29E3F5] shrink-0" />
              </div>

              <div className="grid grid-cols-2 gap-3 font-mono text-xs">
                <div className="border border-[#1A2E27] bg-[#060908] p-3">
                  <div className="text-[#84A899]">Files</div>
                  <div className="mt-1 text-lg text-[#D9F2E6] tabular-nums">{uploadedProject.fileCount}</div>
                </div>
                <div className="border border-[#1A2E27] bg-[#060908] p-3">
                  <div className="text-[#84A899]">Manifests / Configs</div>
                  <div className="mt-1 text-lg text-[#D9F2E6] tabular-nums">
                    {uploadedProject.manifests.length} / {uploadedProject.configFiles.length}
                  </div>
                </div>
              </div>

              {uploadedProject.languages.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="font-mono text-[11px] text-[#84A899]">Detected Languages</div>
                  <div className="flex flex-wrap gap-1.5">
                    {uploadedProject.languages.slice(0, 6).map((l) => (
                      <span
                        key={l.name}
                        className="font-mono text-[11px] px-2 py-1 border border-[#1A2E27] bg-[#060908] text-[#D9F2E6]"
                      >
                        {l.name} {l.percentage}%
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {projectFindings.length > 0 ? (
                <div className="space-y-1.5 pt-2 border-t border-[#1A2E27]">
                  <div className="font-mono text-[11px] text-[#84A899]">Top Findings</div>
                  {projectFindings.slice(0, 3).map((f) => (
                    <div key={f.id} className="flex items-center justify-between gap-2 text-xs font-mono">
                      <span className="truncate text-[#D9F2E6]">{f.filePath}:{f.lineNumber}</span>
                      <SeverityText severity={f.severity} />
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 font-display text-base font-semibold text-[#D9F2E6]">
                <ShieldCheck className="h-4 w-4 text-[#34F5A5]" />
                <span>Quick Start Workflow</span>
              </div>
              <ol className="space-y-2.5 text-xs text-[#84A899] list-decimal pl-4 leading-relaxed">
                <li>Upload a software project ZIP (Python, JS/TS, Java, C/C++, PHP, Go, Rust, Docker) or load the demo sample archive.</li>
                <li>VULNAI extracts files safely without running uploaded code, detects languages, and executes available security scanners.</li>
                <li>Review findings with syntax-highlighted code, redacted secrets, Magnitude analysis, and optional OpenCode patch review.</li>
                <li>Download a complete PDF, JSON, or Markdown audit report.</li>
              </ol>
              <div className="text-[11px] font-mono text-[#84A899] pt-1">
                Mode: <span className="text-[#D9F2E6]">{mode === 'simple' ? 'Simple' : 'Advanced'}</span> · Source code is never sent to Hugging Face or external AI APIs.
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('scanner')}
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border border-[#34F5A5]/60 bg-[#34F5A5]/10 text-xs font-mono text-[#34F5A5] hover:bg-[#34F5A5]/20 transition-colors"
            >
              <span className="flex items-center gap-2 whitespace-nowrap">
                <FolderSearch className="h-3.5 w-3.5" />
                {uploadedProject ? 'Open Scanner' : 'Upload Project'}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border border-[#29E3F5]/50 bg-[#29E3F5]/10 text-xs font-mono text-[#29E3F5] hover:bg-[#29E3F5]/20 transition-colors"
            >
              <span className="whitespace-nowrap">View Reports</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      </div>

      {/* Recent Local AI Activity */}
      {inferenceHistory.length > 0 ? (
        <section className="border border-[#1A2E27] bg-[#0B110F]">
          <div className="px-5 py-3.5 border-b border-[#1A2E27] flex items-center justify-between">
            <div className="font-display text-base font-semibold text-[#D9F2E6]">
              Recent Local AI Reviews
            </div>
            <span className="font-mono text-[11px] text-[#84A899]">
              Latest {Math.min(inferenceHistory.length, 4)} events
            </span>
          </div>
          <div className="divide-y divide-[#1A2E27]">
            {inferenceHistory.slice(0, 4).map((ev) => (
              <div key={ev.id} className="px-5 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="font-mono text-xs text-[#D9F2E6] truncate">
                    {ev.purpose} · {ev.modelId}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#84A899]">
                    {ev.providerName} · {ev.latencyMs !== null ? `${ev.latencyMs} ms` : 'no latency'}
                  </div>
                </div>
                <ConnectionStatusText state={ev.ok ? 'online' : 'error'} labelOverride={ev.ok ? 'OK' : 'FAILED'} />
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
