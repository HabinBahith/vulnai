import { useState } from 'react';
import {
  Check,
  Cpu,
  ExternalLink,
  Globe,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Zap,
} from 'lucide-react';
import { MAGNITUDE_TEST_PROMPT } from '../services/api';
import type {
  ConnectionState,
  ExperienceMode,
  HfModelSummary,
  InferenceEvent,
  LocalModel,
  OpenCodeStatus,
  ProviderStatus,
  UploadedProject,
} from '../types/vulnai';
import { isLoopbackUrl } from '../utils/scanner';
import { HuggingFaceExplorerView } from './HuggingFaceExplorerView';
import { ConnectionStatusText, SectionHeader } from './StatusBadge';

interface AiControlCenterViewProps {
  mode: ExperienceMode;
  magnitude: ProviderStatus;
  openCode: OpenCodeStatus;
  selectedModelUid: string | null;
  hfState: ConnectionState;
  hfModels: HfModelSummary[];
  hfError: string | null;
  inferenceHistory: InferenceEvent[];
  uploadedProject: UploadedProject | null;
  isTestingInference: boolean;
  onSelectModel: (uid: string) => void;
  onTestMagnitude: () => void;
  onRefreshMagnitudeModels: () => void;
  onTestInference: (
    uid: string,
    prompt: string
  ) => Promise<{
    ok: boolean;
    content: string;
    latencyMs: number | null;
    tokensPerSecond: number | null;
    error?: string;
  }>;
  onCheckOpenCode: (overrideUrl?: string) => void;
  onUpdateOpenCodeUrl: (nextUrl: string) => void;
  onCreateOpenCodeSession: () => void;
  onRespondPermission: (requestId: string, sessionId: string, decision: 'allow' | 'deny') => void;
  onSearchHf: (opts: {
    search: string;
    author: string;
    pipelineTag: string;
    sort: 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
    ggufOnly: boolean;
  }) => void;
}

export function AiControlCenterView({
  mode,
  magnitude,
  openCode,
  selectedModelUid,
  hfState,
  hfModels,
  hfError,
  inferenceHistory,
  uploadedProject,
  isTestingInference,
  onSelectModel,
  onTestMagnitude,
  onRefreshMagnitudeModels,
  onTestInference,
  onCheckOpenCode,
  onUpdateOpenCodeUrl,
  onCreateOpenCodeSession,
  onRespondPermission,
  onSearchHf,
}: AiControlCenterViewProps) {
  const [testPrompt, setTestPrompt] = useState(MAGNITUDE_TEST_PROMPT);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    content: string;
    latencyMs: number | null;
    tokensPerSecond: number | null;
    error?: string;
  } | null>(null);

  const [opencodeUrlDraft, setOpencodeUrlDraft] = useState(openCode.url);
  const [opencodeUrlError, setOpencodeUrlError] = useState<string | null>(null);
  const [showOpenCodeGuide, setShowOpenCodeGuide] = useState(false);

  const selectedModel: LocalModel | null =
    magnitude.models.find((m) => m.uid === selectedModelUid) ?? null;

  const lastMagnitudeEvent = inferenceHistory.find((e) => e.providerKind === 'magnitude') ?? null;

  const handleRunTest = async () => {
    const target = selectedModel ?? magnitude.models[0];
    if (!target) return;
    setTestResult(null);
    const res = await onTestInference(target.uid, testPrompt.trim() || MAGNITUDE_TEST_PROMPT);
    setTestResult(res);
  };

  const handleSaveAndTestOpenCode = () => {
    const check = isLoopbackUrl(opencodeUrlDraft);
    if (!check.valid) {
      setOpencodeUrlError(check.reason ?? 'Must be a loopback URL (127.0.0.1 or localhost).');
      return;
    }
    setOpencodeUrlError(null);
    onUpdateOpenCodeUrl(check.normalized);
    onCheckOpenCode(check.normalized);
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        title="AI Models"
        description="Manage your primary local inference engine (Magnitude), optional coding agent (OpenCode), and live Hugging Face model discovery."
      />

      {/* Top Architecture Summary Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 border border-[#1A2E27] bg-[#0B110F] divide-y md:divide-y-0 md:divide-x divide-[#1A2E27] font-mono">
        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#84A899] uppercase">1 · Magnitude</div>
            <div className="mt-1 text-sm text-[#D9F2E6] tabular-nums">
              {magnitude.models.length} local model{magnitude.models.length === 1 ? '' : 's'}
            </div>
          </div>
          <ConnectionStatusText state={magnitude.state} />
        </div>
        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#84A899] uppercase">2 · OpenCode Agent</div>
            <div className="mt-1 text-sm text-[#D9F2E6]">
              {openCode.version ? `v${openCode.version}` : 'Optional agent'}
            </div>
          </div>
          <ConnectionStatusText state={openCode.state} />
        </div>
        <div className="p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#84A899] uppercase">3 · Hugging Face</div>
            <div className="mt-1 text-sm text-[#D9F2E6]">Model discovery</div>
          </div>
          <ConnectionStatusText state={hfState} labelOverride={hfState === 'online' ? 'HUB READY' : undefined} />
        </div>
      </div>

      {/* SECTION 1: MAGNITUDE (PRIMARY LOCAL AI INFERENCE ENGINE) */}
      <section className="border border-[#34F5A5]/40 bg-[#0B110F] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-[#1A2E27] pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-display text-xl font-semibold text-[#D9F2E6]">
              <Cpu className="h-5 w-5 text-[#34F5A5]" />
              <span>1. Magnitude</span>
              <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 border border-[#34F5A5]/50 text-[#34F5A5]">
                Primary Engine
              </span>
            </div>
            <p className="text-xs text-[#84A899]">
              Local inference engine used for vulnerability analysis, explanations, false-positive assessment, and security recommendations.
            </p>
            <div className="font-mono text-[11px] text-[#84A899] pt-1">
              Endpoint: <span className="text-[#D9F2E6]">{magnitude.baseUrl}</span>
              {magnitude.magnitudeHealth?.gpu ? (
                <>
                  {' '}
                  · GPU: <span className="text-[#29E3F5]">{magnitude.magnitudeHealth.gpu}</span>
                </>
              ) : null}
              {magnitude.magnitudeHealth?.backend ? (
                <>
                  {' '}
                  · Backend: <span className="text-[#34F5A5]">{magnitude.magnitudeHealth.backend}</span>
                </>
              ) : null}
              {magnitude.magnitudeHealth?.version ? (
                <>
                  {' '}
                  · v{magnitude.magnitudeHealth.version}
                </>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ConnectionStatusText state={magnitude.state} />
            <button
              type="button"
              onClick={onTestMagnitude}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#274A3E] bg-[#060908] font-mono text-xs text-[#D9F2E6] hover:border-[#34F5A5]"
            >
              <Zap className="h-3.5 w-3.5 text-[#34F5A5]" />
              Connect / Test
            </button>
            <button
              type="button"
              onClick={onRefreshMagnitudeModels}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#274A3E] bg-[#060908] font-mono text-xs text-[#29E3F5] hover:border-[#29E3F5]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Models
            </button>
          </div>
        </div>

        {magnitude.error ? (
          <div className="border border-[#F5B041]/40 bg-[#141008] p-3.5 font-mono text-xs text-[#F5B041]">
            {magnitude.error}
          </div>
        ) : null}

        {/* Available Magnitude Models */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#84A899] uppercase">
            <span>Installed Magnitude Models ({magnitude.models.length})</span>
            {magnitude.latencyMs !== null ? (
              <span className="tabular-nums">Health latency: {magnitude.latencyMs} ms</span>
            ) : null}
          </div>

          {magnitude.models.length === 0 ? (
            <div className="border border-[#1A2E27] bg-[#060908] p-5 text-xs text-[#84A899] font-mono">
              No models returned from Magnitude yet. Models are discovered dynamically from{' '}
              <span className="text-[#D9F2E6]">GET /inference/v1/models</span> — start Magnitude and the FastAPI bridge on{' '}
              <span className="text-[#29E3F5]">127.0.0.1:8765</span>, then click Refresh Models.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {magnitude.models.map((m) => {
                const isSelected = m.uid === selectedModelUid;
                return (
                  <button
                    key={m.uid}
                    type="button"
                    onClick={() => onSelectModel(m.uid)}
                    className={`text-left border p-4 transition-colors space-y-1.5 ${
                      isSelected
                        ? 'border-[#34F5A5] bg-[#0F201A]'
                        : 'border-[#1A2E27] bg-[#060908] hover:border-[#274A3E]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-[#D9F2E6] break-words">
                        {m.name}
                      </span>
                      {isSelected ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#34F5A5] shrink-0">
                          <Check className="h-3.5 w-3.5" />
                          SELECTED
                        </span>
                      ) : null}
                    </div>
                    <div className="font-mono text-[11px] text-[#29E3F5] break-all">{m.id}</div>
                    {m.contextLength ? (
                      <div className="font-mono text-[11px] text-[#84A899] tabular-nums">
                        Context: {m.contextLength.toLocaleString()} tokens
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Test Inference Console */}
        <div className="border border-[#1A2E27] bg-[#060908] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-mono text-xs text-[#D9F2E6]">Test Inference</div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#84A899] tabular-nums">
              <span>
                Latency:{' '}
                <strong className="text-[#29E3F5]">
                  {(testResult?.latencyMs ?? lastMagnitudeEvent?.latencyMs) != null
                    ? `${testResult?.latencyMs ?? lastMagnitudeEvent?.latencyMs} ms`
                    : '—'}
                </strong>
              </span>
              <span>
                Speed:{' '}
                <strong className="text-[#34F5A5]">
                  {(testResult?.tokensPerSecond ?? lastMagnitudeEvent?.tokensPerSecond) != null
                    ? `${testResult?.tokensPerSecond ?? lastMagnitudeEvent?.tokensPerSecond} tok/s`
                    : '—'}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={testPrompt}
              onChange={(e) => setTestPrompt(e.target.value)}
              aria-label="Magnitude test prompt"
              className="flex-1 bg-[#0B110F] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
            />
            <button
              type="button"
              disabled={magnitude.models.length === 0 || isTestingInference}
              onClick={() => void handleRunTest()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold hover:bg-[#57F8B6] disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              {isTestingInference ? 'Running...' : 'Test Inference'}
            </button>
          </div>

          {testResult ? (
            <div
              className={`border p-3 font-mono text-xs whitespace-pre-wrap ${
                testResult.ok
                  ? 'border-[#34F5A5]/40 bg-[#0A1612] text-[#D9F2E6]'
                  : 'border-[#FF5470]/40 bg-[#1B0B10] text-[#FF5470]'
              }`}
            >
              {testResult.ok ? testResult.content : testResult.error ?? 'Inference failed.'}
            </div>
          ) : null}
        </div>
      </section>

      {/* SECTION 2: OPENCODE (OPTIONAL LOCAL AI CODING AGENT) */}
      <section className="border border-[#29E3F5]/40 bg-[#0B110F] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-[#1A2E27] pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-display text-xl font-semibold text-[#D9F2E6]">
              <Terminal className="h-5 w-5 text-[#29E3F5]" />
              <span>2. OpenCode</span>
              <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 border border-[#29E3F5]/50 text-[#29E3F5]">
                Optional Coding Agent
              </span>
            </div>
            <p className="text-xs text-[#84A899]">
              Independent local coding agent for deep vulnerability investigation, patch generation, and diff review. Uses its own configured model and tools — never assumes Magnitude’s model list.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ConnectionStatusText state={openCode.state} />
            <a
              href="https://opencode.ai/docs/server"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-3 py-2 border border-[#1A2E27] bg-[#060908] font-mono text-xs text-[#84A899] hover:text-[#29E3F5]"
            >
              Docs
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* Loopback Address + Action Buttons */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-6">
            <label htmlFor="opencode-url-input" className="block font-mono text-[11px] text-[#84A899] mb-1">
              Local OpenCode Server Address (loopback only)
            </label>
            <input
              id="opencode-url-input"
              type="text"
              value={opencodeUrlDraft}
              onChange={(e) => setOpencodeUrlDraft(e.target.value)}
              className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
            />
            {opencodeUrlError ? (
              <div className="mt-1 font-mono text-[11px] text-[#FF5470]">{opencodeUrlError}</div>
            ) : null}
          </div>

          <div className="lg:col-span-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSaveAndTestOpenCode}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#29E3F5] text-[#041013] font-mono text-xs font-bold hover:bg-[#5FEBF9]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Connect / Test Connection
            </button>
            <button
              type="button"
              onClick={() => setShowOpenCodeGuide((v) => !v)}
              className="px-3.5 py-2 border border-[#274A3E] bg-[#060908] font-mono text-xs text-[#D9F2E6] hover:border-[#29E3F5]"
            >
              {showOpenCodeGuide ? 'Hide Instructions' : 'Start Server Instructions'}
            </button>
          </div>
        </div>

        {/* Agent Metadata Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
          <div className="border border-[#1A2E27] bg-[#060908] p-3">
            <div className="text-[11px] text-[#84A899]">Server Version</div>
            <div className="mt-1 text-[#D9F2E6]">{openCode.version ?? '—'}</div>
          </div>
          <div className="border border-[#1A2E27] bg-[#060908] p-3">
            <div className="text-[11px] text-[#84A899]">Agent Readiness</div>
            <div className={`mt-1 ${openCode.agentReady ? 'text-[#34F5A5]' : 'text-[#84A899]'}`}>
              {openCode.agentReady ? 'READY' : 'OFFLINE'}
            </div>
          </div>
          <div className="border border-[#1A2E27] bg-[#060908] p-3">
            <div className="text-[11px] text-[#84A899]">Current Project Session</div>
            <div className="mt-1 text-[#29E3F5] truncate">
              {openCode.currentSession ? openCode.currentSession.sessionId.slice(0, 12) : 'None'}
            </div>
          </div>
          <div className="border border-[#1A2E27] bg-[#060908] p-3">
            <div className="text-[11px] text-[#84A899]">Pending Approvals</div>
            <div className={`mt-1 tabular-nums ${openCode.pendingPermissions.length > 0 ? 'text-[#F5B041]' : 'text-[#D9F2E6]'}`}>
              {openCode.pendingPermissions.length}
            </div>
          </div>
        </div>

        {/* Session Control */}
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#1A2E27] bg-[#060908] p-3.5 text-xs">
          <div className="font-mono text-[#84A899]">
            {uploadedProject ? (
              <>
                Workspace scoped to isolated copy of <span className="text-[#D9F2E6]">{uploadedProject.name}</span> (read-only default).
              </>
            ) : (
              'Upload a project in Project Scanner to open a scoped OpenCode coding session.'
            )}
          </div>
          <button
            type="button"
            disabled={!uploadedProject || openCode.state !== 'online'}
            onClick={onCreateOpenCodeSession}
            className="px-3 py-1.5 border border-[#29E3F5]/60 font-mono text-[11px] text-[#29E3F5] hover:bg-[#29E3F5]/15 disabled:opacity-40 whitespace-nowrap"
          >
            {openCode.currentSession ? 'New Project Session' : 'Start Project Session'}
          </button>
        </div>

        {openCode.error ? (
          <div className="border border-[#F5B041]/40 bg-[#141008] p-3.5 font-mono text-xs text-[#F5B041]">
            {openCode.error}
          </div>
        ) : null}

        {showOpenCodeGuide ? (
          <div className="border border-[#274A3E] bg-[#060908] p-4 space-y-2.5 font-mono text-xs">
            <div className="text-[#29E3F5] uppercase text-[11px]">Start Local OpenCode Server (Ubuntu Linux)</div>
            <div className="text-[#84A899]">1. Install OpenCode if not already installed, then run the headless loopback server:</div>
            <pre className="p-3 bg-[#0B110F] border border-[#1A2E27] text-[#34F5A5] overflow-x-auto">
              opencode serve --hostname 127.0.0.1 --port 4096
            </pre>
            <div className="text-[#84A899]">2. Verify the server directly in your terminal:</div>
            <pre className="p-3 bg-[#0B110F] border border-[#1A2E27] text-[#D9F2E6] overflow-x-auto">
              curl http://127.0.0.1:4096/api/info
            </pre>
            <div className="text-[11px] text-[#84A899]">
              Note: Investigations default to read-only. File edits or shell commands surface below for explicit approval and never run silently.
            </div>
          </div>
        ) : null}

        {/* Explicit Permission Queue */}
        {openCode.pendingPermissions.length > 0 ? (
          <div className="border border-[#F5B041]/60 bg-[#171207] p-4 space-y-3">
            <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#F5B041]">
              <ShieldAlert className="h-4 w-4" />
              Pending OpenCode Permission Requests ({openCode.pendingPermissions.length})
            </div>
            <div className="space-y-2">
              {openCode.pendingPermissions.map((perm) => (
                <div
                  key={perm.id}
                  className="border border-[#F5B041]/30 bg-[#0B110F] p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 font-mono text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[#D9F2E6]">
                      Action: <span className="text-[#F5B041]">{perm.action}</span>
                      {perm.resource ? ` · ${perm.resource}` : ''}
                    </div>
                    <div className="text-[11px] text-[#84A899]">{perm.description}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onRespondPermission(perm.id, perm.sessionId, 'allow')}
                      className="px-3 py-1.5 bg-[#34F5A5] text-[#04100B] font-bold text-[11px] hover:bg-[#57F8B6]"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondPermission(perm.id, perm.sessionId, 'deny')}
                      className="px-3 py-1.5 border border-[#FF5470]/60 text-[#FF5470] text-[11px] hover:bg-[#FF5470]/15"
                    >
                      Deny
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* SECTION 3: HUGGING FACE (MODEL DISCOVERY) */}
      <section className="border border-[#1A2E27] bg-[#0B110F] p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 font-display text-xl font-semibold text-[#D9F2E6] border-b border-[#1A2E27] pb-3">
          <Globe className="h-5 w-5 text-[#29E3F5]" />
          <span>3. Hugging Face</span>
          <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 border border-[#1A2E27] text-[#84A899]">
            Discovery Only
          </span>
        </div>
        <HuggingFaceExplorerView
          mode={mode}
          hfState={hfState}
          models={hfModels}
          error={hfError}
          onSearch={onSearchHf}
        />
      </section>
    </div>
  );
}
