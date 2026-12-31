import {
  ArrowRight,
  Cpu,
  ExternalLink,
  Globe,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import type {
  AiAssignments,
  CompanionStatus,
  ConnectionState,
  ExperienceMode,
  FindingRecord,
  HfModelSummary,
  InferenceEvent,
  LocalModel,
  NavSection,
  ProviderStatus,
  ScanRecord,
} from '../types/vulnai';
import { formatCompactNumber, safeExternalUrl } from '../utils/scanner';
import { ConnectionStatusText, SectionHeader, SeverityText } from './StatusBadge';

interface OverviewViewProps {
  mode: ExperienceMode;
  companion: CompanionStatus;
  providers: ProviderStatus[];
  allModels: LocalModel[];
  selectedModel: LocalModel | null;
  assignments: AiAssignments;
  hfState: ConnectionState;
  hfModels: HfModelSummary[];
  inferenceHistory: InferenceEvent[];
  scans: ScanRecord[];
  findings: FindingRecord[];
  onNavigate: (section: NavSection) => void;
  onRefreshProviders: () => void;
}

export function OverviewView({
  mode,
  companion,
  providers,
  allModels,
  selectedModel,
  assignments,
  hfState,
  hfModels,
  inferenceHistory,
  scans,
  findings,
  onNavigate,
  onRefreshProviders,
}: OverviewViewProps) {
  const ollama = providers.find((p) => p.kind === 'ollama');
  const magnitude = providers.find((p) => p.kind === 'magnitude');
  const connectedCount = providers.filter((p) => p.state === 'online').length;
  const analystModel = allModels.find((m) => m.uid === assignments.security_analyst) ?? selectedModel;

  const statusRows = [
    {
      label: 'LOCAL AI COMPANION',
      state: companion.state,
      detail: companion.state === 'online' ? companion.url : `Unreachable (${companion.url})`,
    },
    {
      label: 'OLLAMA (ALPACA-COMPATIBLE)',
      state: ollama?.state ?? 'offline',
      detail: ollama?.state === 'online' ? `${ollama.models.length} models` : ollama?.baseUrl ?? '127.0.0.1:11434',
    },
    {
      label: 'MAGNITUDE ENGINE',
      state: magnitude?.state ?? 'offline',
      detail: magnitude?.state === 'online' ? `${magnitude.models.length} models` : magnitude?.baseUrl ?? '127.0.0.1:10100',
    },
    {
      label: 'HUGGING FACE HUB',
      state: hfState,
      detail: hfState === 'online' ? `${hfModels.length} live results loaded` : 'Hub API unavailable',
    },
    {
      label: 'ACTIVE MODEL',
      state: selectedModel ? ('online' as ConnectionState) : ('offline' as ConnectionState),
      stateLabel: selectedModel ? 'SELECTED' : 'NONE',
      detail: selectedModel ? `${selectedModel.id} (${selectedModel.providerName})` : 'Connect a local provider to select',
    },
    {
      label: 'SECURITY ANALYST',
      state: analystModel ? ('online' as ConnectionState) : ('offline' as ConnectionState),
      stateLabel: analystModel ? 'READY' : 'UNASSIGNED',
      detail: analystModel ? analystModel.id : 'Assign a model in AI Control Center',
    },
  ];

  const criticalCount = findings.filter((f) => f.severity === 'Critical').length;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Workstation Overview"
        description="Unified status for local AI inference engines, Hugging Face Hub discovery, and authorized vulnerability assessments."
        actions={
          <>
            <button
              type="button"
              onClick={onRefreshProviders}
              className="px-3.5 py-2 border border-[#1A2E27] bg-[#0B110F] text-xs font-mono text-[#D9F2E6] hover:border-[#274A3E] transition-colors whitespace-nowrap"
            >
              Re-check Providers
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ai-control-center')}
              className="px-4 py-2 bg-[#34F5A5] text-[#04100B] text-xs font-mono font-semibold hover:bg-[#57F8B6] transition-colors whitespace-nowrap"
            >
              Open AI Control Center
            </button>
          </>
        }
      />

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-4 border border-[#1A2E27] bg-[#0B110F] divide-y xl:divide-y-0 xl:divide-x divide-[#1A2E27]">
        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Connected Providers</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#34F5A5]">
            {connectedCount}
            <span className="text-base text-[#84A899] font-normal"> / {providers.length}</span>
          </div>
          <div className="mt-1 text-xs text-[#84A899]">Verified via companion API</div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Local Models Discovered</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#29E3F5]">
            {allModels.length}
          </div>
          <div className="mt-1 text-xs text-[#84A899]">Across Ollama, Magnitude & custom</div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">HF Hub Discoveries</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#D9F2E6]">
            {hfModels.length}
          </div>
          <div className="mt-1 text-xs text-[#84A899]">
            {hfState === 'online' ? 'Live Hub API feed' : 'Connect to load feed'}
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="font-mono text-xs text-[#84A899]">Confirmed Findings</div>
          <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-[#F5B041]">
            {findings.length}
          </div>
          <div className="mt-1 text-xs text-[#84A899]">
            {criticalCount} critical · static scanner evidence
          </div>
        </div>
      </div>

      {/* Prominent AI STATUS Panel + Quick Start */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-7 border border-[#1A2E27] bg-[#0B110F] flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#1A2E27] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-display text-base font-semibold text-[#D9F2E6]">
              <Terminal className="h-4 w-4 text-[#34F5A5]" />
              <span>AI Status Console</span>
            </div>
            <span className="font-mono text-[11px] text-[#84A899]">
              Live probe results only
            </span>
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

        {/* Actionable Onboarding / Companion Notice */}
        <section className="xl:col-span-5 border border-[#1A2E27] bg-[#0B110F] p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="font-display text-base font-semibold text-[#D9F2E6]">
              {companion.state === 'online'
                ? 'Local Inference Workstation Ready'
                : 'Connect Your Local AI Engines'}
            </div>
            <p className="mt-2 text-sm text-[#84A899] leading-relaxed">
              {companion.state === 'online'
                ? 'The Python FastAPI companion service is active on loopback. Manage providers, benchmark models, and run AI-assisted vulnerability analysis.'
                : 'Browsers cannot directly inspect desktop applications. Start the included Python FastAPI companion service on 127.0.0.1:8765 to discover Ollama (Alpaca-compatible), Magnitude, and custom local endpoints honestly.'}
            </p>

            {companion.state !== 'online' ? (
              <div className="mt-4 border border-[#1A2E27] bg-[#060908] p-3 font-mono text-xs text-[#34F5A5] overflow-x-auto">
                <div>pip install -r companion/requirements.txt</div>
                <div>uvicorn main:app --host 127.0.0.1 --port 8765</div>
              </div>
            ) : null}

            <div className="mt-4 space-y-2 text-xs text-[#84A899]">
              <div>Mode: <span className="font-mono text-[#D9F2E6]">{mode === 'simple' ? 'Simple (guided defaults)' : 'Advanced (full controls)'}</span></div>
              <div>Local security lab & Hugging Face Hub Explorer work immediately without a local GPU.</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('ai-control-center')}
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border border-[#34F5A5]/60 bg-[#34F5A5]/10 text-xs font-mono text-[#34F5A5] hover:bg-[#34F5A5]/20 transition-colors"
            >
              <span className="flex items-center gap-2 whitespace-nowrap">
                <Cpu className="h-3.5 w-3.5" />
                Setup Local AI
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('scanner')}
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border border-[#29E3F5]/50 bg-[#29E3F5]/10 text-xs font-mono text-[#29E3F5] hover:bg-[#29E3F5]/20 transition-colors"
            >
              <span className="flex items-center gap-2 whitespace-nowrap">
                <ShieldAlert className="h-3.5 w-3.5" />
                Scan Demo Lab
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </section>
      </div>

      {/* Bottom Dual Grid: Latest HF Discoveries & Activity/Assessments */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Latest Hugging Face Discoveries */}
        <section className="border border-[#1A2E27] bg-[#0B110F]">
          <div className="px-5 py-3.5 border-b border-[#1A2E27] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-display text-base font-semibold text-[#D9F2E6]">
              <Globe className="h-4 w-4 text-[#29E3F5]" />
              <span>Latest Hugging Face Discoveries</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('huggingface')}
              className="font-mono text-xs text-[#29E3F5] hover:underline whitespace-nowrap"
            >
              Explore all
            </button>
          </div>
          {hfModels.length === 0 ? (
            <div className="p-6 text-sm text-[#84A899]">
              {hfState === 'checking'
                ? 'Querying Hugging Face Hub API...'
                : 'No Hugging Face models loaded yet. Open Hugging Face Explorer to search live repositories.'}
            </div>
          ) : (
            <div className="divide-y divide-[#1A2E27]">
              {hfModels.slice(0, 5).map((m) => {
                const href = safeExternalUrl(m.url);
                return (
                  <div key={m.id} className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-[#0F1714] transition-colors">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-medium text-[#D9F2E6] truncate">
                        {m.id}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-[#84A899]">
                        <span>{m.parameterCount ?? 'Unknown size'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{m.isGguf ? 'GGUF' : m.pipelineTag ?? 'model'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatCompactNumber(m.downloads)} dl</span>
                      </div>
                    </div>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${m.id} on Hugging Face`}
                        className="p-1.5 text-[#84A899] hover:text-[#29E3F5] shrink-0"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Security Assessments & Inference Log */}
        <section className="border border-[#1A2E27] bg-[#0B110F]">
          <div className="px-5 py-3.5 border-b border-[#1A2E27] flex items-center justify-between gap-3">
            <div className="font-display text-base font-semibold text-[#D9F2E6]">
              Recent Assessments & Activity
            </div>
            <button
              type="button"
              onClick={() => onNavigate('findings')}
              className="font-mono text-xs text-[#34F5A5] hover:underline whitespace-nowrap"
            >
              View findings
            </button>
          </div>
          {scans.length === 0 && inferenceHistory.length === 0 ? (
            <div className="p-6 text-sm text-[#84A899]">
              No scans or inference tests recorded in this session yet. Run the Security Scanner on the demo Vulnerability Lab or click Test Inference in the AI Control Center.
            </div>
          ) : (
            <div className="divide-y divide-[#1A2E27]">
              {scans.slice(0, 3).map((scan) => (
                <div key={scan.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="font-mono text-xs text-[#D9F2E6] truncate">
                      Scan: {scan.targetName}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#84A899]">
                      {scan.findingCount} findings · AI {scan.aiStatus.replace('_', ' ')}
                    </div>
                  </div>
                  <SeverityText severity={scan.criticalCount > 0 ? 'Critical' : scan.highCount > 0 ? 'High' : 'Medium'} />
                </div>
              ))}
              {inferenceHistory.slice(0, 3).map((ev) => (
                <div key={ev.id} className="px-5 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="font-mono text-xs text-[#D9F2E6] truncate">
                      Inference: {ev.modelId}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-[#84A899]">
                      {ev.providerName} · {ev.latencyMs !== null ? `${ev.latencyMs} ms` : 'no latency'}
                    </div>
                  </div>
                  <ConnectionStatusText state={ev.ok ? 'online' : 'error'} labelOverride={ev.ok ? 'OK' : 'FAILED'} />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
