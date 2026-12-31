import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Download,
  ExternalLink,
  Gauge,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AiAssignments,
  AssignmentRole,
  BenchmarkRun,
  CompanionStatus,
  ConnectionState,
  CustomProviderConfig,
  ExperienceMode,
  InferenceEvent,
  InferenceParams,
  LocalModel,
  FindingRecord,
  ProviderStatus,
} from '../types/vulnai';
import { formatBytes, isLoopbackUrl } from '../utils/scanner';
import { ConnectionStatusText, SectionHeader } from './StatusBadge';
import {
  checkOpenCodeHealth,
  fetchOpenCodePermissions,
  fetchOpenCodeSessionResponse,
  respondToOpenCodePermission,
  submitOpenCodeInvestigation,
  testOpenCode,
  getUploadedProjectFile,
  proposeProjectPatch,
  decideProjectPatch,
  type OpenCodeHealthResult,
  type OpenCodePermission,
  type ProposedProjectPatch,
} from '../services/api';

type ControlTab =
  | 'providers'
  | 'inventory'
  | 'intelligence'
  | 'assignments'
  | 'monitor'
  | 'companion'
  | 'opencode';

type InventoryFilter = 'all' | 'ollama' | 'magnitude' | 'custom' | 'available' | 'selected';

interface AiControlCenterViewProps {
  mode: ExperienceMode;
  companion: CompanionStatus;
  providers: ProviderStatus[];
  allModels: LocalModel[];
  selectedModelUid: string | null;
  assignments: AiAssignments;
  hfState: ConnectionState;
  inferenceHistory: InferenceEvent[];
  benchmarks: BenchmarkRun[];
  inferenceParams: InferenceParams;
  onSelectModel: (uid: string) => void;
  onAssignRole: (role: AssignmentRole, uid: string | null) => void;
  onRefreshAll: () => void;
  onTestProvider: (providerId: string) => void;
  onRefreshMagnitudeModels?: () => void;
  onAddCustomProvider: (config: Omit<CustomProviderConfig, 'id' | 'createdAt'>) => void;
  onRemoveCustomProvider: (providerId: string) => void;
  onTestInference: (modelUid: string, prompt: string) => Promise<{
    ok: boolean;
    content: string;
    latencyMs: number | null;
    tokensPerSecond: number | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
    totalTokens?: number | null;
    error?: string;
  }>;
  onRunBenchmark: (modelUid: string) => Promise<void>;
  onUpdateInferenceParams: (params: InferenceParams) => void;
  onOpenHuggingFace: () => void;
  isTestingInference: boolean;
  isBenchmarking: boolean;
  findings: FindingRecord[];
  bridgeUrl: string;
  projectId?: string;
  initialFindingId?: string;
}

const ASSIGNMENT_ROLES: Array<{ role: AssignmentRole; title: string; subtitle: string; primary?: boolean }> = [
  {
    role: 'security_analyst',
    title: 'Security Analyst',
    subtitle: 'Primary model used for vulnerability identification and structured evidence analysis.',
    primary: true,
  },
  {
    role: 'code_reviewer',
    title: 'Code Reviewer',
    subtitle: 'Optional model dedicated to source-code security review.',
  },
  {
    role: 'report_writer',
    title: 'Report Writer',
    subtitle: 'Optional model for drafting human-readable executive remediation reports.',
  },
  {
    role: 'second_opinion',
    title: 'Second Opinion',
    subtitle: 'Optional independent reviewer that cross-checks findings from the primary analyst.',
  },
];

export function AiControlCenterView({
  mode,
  companion,
  providers,
  allModels,
  selectedModelUid,
  assignments,
  hfState,
  inferenceHistory,
  benchmarks,
  inferenceParams,
  onSelectModel,
  onAssignRole,
  onRefreshAll,
  onTestProvider,
  onRefreshMagnitudeModels,
  onAddCustomProvider,
  onRemoveCustomProvider,
  onTestInference,
  onRunBenchmark,
  onUpdateInferenceParams,
  onOpenHuggingFace,
  isTestingInference,
  isBenchmarking,
  findings,
  bridgeUrl,
  projectId,
  initialFindingId,
}: AiControlCenterViewProps) {
  const [activeTab, setActiveTab] = useState<ControlTab>('providers');
  const [inventoryFilter, setInventoryFilter] = useState<InventoryFilter>('all');
  const [inspectedModelUid, setInspectedModelUid] = useState<string | null>(null);
  const [testPrompt, setTestPrompt] = useState(
    'Reply exactly: VULNAI connected successfully.'
  );
  const [lastPromptResult, setLastPromptResult] = useState<{
    ok: boolean;
    provider: string;
    modelId: string;
    latencyMs: number | null;
    tokensPerSecond: number | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
    totalTokens?: number | null;
    content: string;
    error?: string;
  } | null>(null);
  const [magnitudeCardTest, setMagnitudeCardTest] = useState<{
    ok: boolean;
    modelId: string;
    content: string;
    latencyMs: number | null;
    tokensPerSecond: number | null;
    totalTokens: number | null;
    error?: string;
  } | null>(null);

  // Custom provider form state
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('http://127.0.0.1:1234');
  const [customApiKey, setCustomApiKey] = useState('');
  const [customModelId, setCustomModelId] = useState('');
  const [customFormError, setCustomFormError] = useState<string | null>(null);

  // Model intelligence comparison state
  const [compareA, setCompareA] = useState<string>('');
  const [compareB, setCompareB] = useState<string>('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [openCodeHealth, setOpenCodeHealth] = useState<OpenCodeHealthResult | null>(null);
  const [openCodeChecking, setOpenCodeChecking] = useState(false);
  const [selectedFindingId, setSelectedFindingId] = useState('');
  const [openCodeSessionId, setOpenCodeSessionId] = useState<string | null>(null);
  const [openCodeResponse, setOpenCodeResponse] = useState<string | null>(null);
  const [openCodeStatus, setOpenCodeStatus] = useState('idle');
  const [openCodePolling, setOpenCodePolling] = useState(false);
  const [openCodeError, setOpenCodeError] = useState<string | null>(null);
  const [openCodePermissions, setOpenCodePermissions] = useState<OpenCodePermission[]>([]);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [respondingPermissionId, setRespondingPermissionId] = useState<string | null>(null);
  const [openCodeTestPrompt, setOpenCodeTestPrompt] = useState(
    'Reply exactly: VULNAI OpenCode connected successfully.'
  );
  const [openCodeTestResult, setOpenCodeTestResult] = useState<string | null>(null);
  const [patchOriginal, setPatchOriginal] = useState('');
  const [patchProposed, setPatchProposed] = useState('');
  const [patchExplanation, setPatchExplanation] = useState('');
  const [proposedPatch, setProposedPatch] = useState<ProposedProjectPatch | null>(null);
  const [patchError, setPatchError] = useState<string | null>(null);
  const selectedFinding = findings.find((finding) => finding.id === selectedFindingId) ?? null;

  useEffect(() => {
    if (initialFindingId) setSelectedFindingId(initialFindingId);
  }, [initialFindingId]);

  useEffect(() => {
    if (!selectedFinding || !projectId) return;
    void getUploadedProjectFile(bridgeUrl, projectId, selectedFinding.filename)
      .then((file) => {
        setPatchOriginal(file.content);
        setPatchProposed('');
        setPatchError(null);
      })
      .catch((error) => {
        setPatchError(error instanceof Error ? error.message : 'Could not load affected project file.');
      });
  }, [bridgeUrl, projectId, selectedFinding]);

  useEffect(() => {
    let active = true;
    void checkOpenCodeHealth(bridgeUrl).then((health) => {
      if (active) setOpenCodeHealth(health);
    });
    return () => {
      active = false;
    };
  }, [bridgeUrl]);

  const selectedModel = useMemo(
    () => allModels.find((m) => m.uid === selectedModelUid) ?? null,
    [allModels, selectedModelUid]
  );

  const handleOpenCodeCheck = async () => {
    setOpenCodeChecking(true);
    setOpenCodeHealth(await checkOpenCodeHealth(bridgeUrl));
    setOpenCodeChecking(false);
  };

  const handleOpenCodeTest = async () => {
    setOpenCodeError(null);
    setOpenCodeTestResult(null);
    try {
      const result = await testOpenCode(bridgeUrl, openCodeTestPrompt, projectId);
      setOpenCodeTestResult(result.response ?? 'OpenCode did not return a response.');
      if (result.sessionId) setOpenCodeSessionId(result.sessionId);
    } catch (error) {
      setOpenCodeError(error instanceof Error ? error.message : 'OpenCode test failed.');
    }
  };

  const handleOpenCodeInvestigation = async () => {
    if (!selectedFinding) return;
    setOpenCodeError(null);
    setOpenCodeSessionId(null);
    setOpenCodeResponse(null);
    setOpenCodePermissions([]);
    setPermissionError(null);
    setOpenCodePolling(false);
    try {
      const result = await submitOpenCodeInvestigation(bridgeUrl, {
        title: selectedFinding.title,
        ruleId: selectedFinding.ruleId,
        severity: selectedFinding.severity,
        filename: selectedFinding.filename,
        lineNumber: selectedFinding.lineNumber,
        evidence: selectedFinding.evidenceSnippet,
        explanation: selectedFinding.explanation,
        recommendedFix: selectedFinding.recommendedFix,
      }, projectId);
      setOpenCodeSessionId(result.sessionId);
      setOpenCodeStatus('busy');
      setOpenCodePolling(true);
    } catch (error) {
      setOpenCodeError(error instanceof Error ? error.message : 'OpenCode investigation failed.');
    }
  };

  useEffect(() => {
    if (!openCodePolling || !openCodeSessionId) return undefined;
    let active = true;
    let attempts = 0;
    let timer: number | undefined;

    const poll = async () => {
      attempts += 1;
      try {
        const result = await fetchOpenCodeSessionResponse(bridgeUrl, openCodeSessionId);
        if (!active) return;
        setOpenCodeStatus(result.status);
        if (result.response) setOpenCodeResponse(result.response);
        try {
          setOpenCodePermissions(await fetchOpenCodePermissions(bridgeUrl, openCodeSessionId));
          setPermissionError(null);
        } catch (error) {
          setPermissionError(error instanceof Error ? error.message : 'Could not retrieve OpenCode permission requests.');
        }
        if (result.response && result.status !== 'busy' && result.status !== 'retry') {
          setOpenCodePolling(false);
          return;
        }
      } catch (error) {
        if (active) setOpenCodeError(error instanceof Error ? error.message : 'Could not retrieve the OpenCode response.');
      }
      if (active && attempts < 100) {
        timer = window.setTimeout(() => void poll(), 3000);
      } else if (active) {
        setOpenCodePolling(false);
      }
    };

    timer = window.setTimeout(() => void poll(), 1500);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [bridgeUrl, openCodePolling, openCodeSessionId]);

  const handleOpenCodePermission = async (permissionId: string, response: 'once' | 'reject') => {
    if (!openCodeSessionId) return;
    setRespondingPermissionId(permissionId);
    setPermissionError(null);
    try {
      await respondToOpenCodePermission(bridgeUrl, openCodeSessionId, permissionId, response);
      setOpenCodePermissions((current) => current.filter((permission) => permission.id !== permissionId));
    } catch (error) {
      setPermissionError(error instanceof Error ? error.message : 'Could not submit the permission decision.');
    } finally {
      setRespondingPermissionId(null);
    }
  };

  const handleProposePatch = async () => {
    if (!projectId || !selectedFinding) return;
    setPatchError(null);
    try {
      const patch = await proposeProjectPatch(bridgeUrl, projectId, {
        findingId: selectedFinding.id,
        file: selectedFinding.filename,
        original: patchOriginal,
        proposed: patchProposed,
        explanation: patchExplanation,
      });
      setProposedPatch(patch);
    } catch (error) {
      setPatchError(error instanceof Error ? error.message : 'Could not create patch proposal.');
    }
  };

  const handlePatchDecision = async (decision: 'approve' | 'reject' | 'revert') => {
    if (!projectId || !proposedPatch) return;
    setPatchError(null);
    try {
      setProposedPatch(await decideProjectPatch(
        bridgeUrl,
        projectId,
        proposedPatch.patch_id,
        decision
      ));
    } catch (error) {
      setPatchError(error instanceof Error ? error.message : 'Could not update patch.');
    }
  };

  const connectedProvidersCount = providers.filter((p) => p.state === 'online').length;
  const activeEngine = selectedModel?.providerName ?? (connectedProvidersCount > 0 ? 'Idle (select model)' : 'None connected');

  const filteredModels = useMemo(() => {
    return allModels.filter((m) => {
      if (inventoryFilter === 'all') return true;
      if (inventoryFilter === 'ollama') return m.providerKind === 'ollama';
      if (inventoryFilter === 'magnitude') return m.providerKind === 'magnitude';
      if (inventoryFilter === 'custom') return m.providerKind === 'custom';
      if (inventoryFilter === 'available') {
        const provider = providers.find((p) => p.id === m.providerId);
        return provider?.state === 'online';
      }
      if (inventoryFilter === 'selected') return m.uid === selectedModelUid;
      return true;
    });
  }, [allModels, inventoryFilter, providers, selectedModelUid]);

  const inspectedModel = useMemo(
    () => allModels.find((m) => m.uid === inspectedModelUid) ?? selectedModel ?? filteredModels[0] ?? null,
    [allModels, inspectedModelUid, selectedModel, filteredModels]
  );

  const avgLatencyMs = useMemo(() => {
    const valid = inferenceHistory.map((e) => e.latencyMs).filter((n): n is number => typeof n === 'number');
    if (valid.length === 0) return null;
    return Math.round(valid.reduce((acc, v) => acc + v, 0) / valid.length);
  }, [inferenceHistory]);

  const latestTokPerS = useMemo(() => {
    const found = inferenceHistory.find((e) => typeof e.tokensPerSecond === 'number');
    return found?.tokensPerSecond ?? null;
  }, [inferenceHistory]);

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim()) {
      setCustomFormError('Provider display name is required.');
      return;
    }
    const check = isLoopbackUrl(customUrl);
    if (!check.valid) {
      setCustomFormError(check.reason ?? 'Enter a valid loopback endpoint URL.');
      return;
    }
    onAddCustomProvider({
      displayName: customName.trim(),
      baseUrl: check.normalized,
      apiKey: customApiKey.trim() || undefined,
      modelId: customModelId.trim(),
    });
    setCustomName('');
    setCustomApiKey('');
    setCustomModelId('');
    setCustomFormError(null);
  };

  const handleRunTestInference = async (targetUid?: string) => {
    const uid = targetUid ?? selectedModelUid;
    if (!uid) {
      setLastPromptResult({
        ok: false,
        provider: 'None',
        modelId: 'None',
        latencyMs: null,
        tokensPerSecond: null,
        content: '',
        error: 'Connect a local provider and select an available model first.',
      });
      return;
    }
    const model = allModels.find((m) => m.uid === uid);
    const res = await onTestInference(uid, testPrompt);
    setLastPromptResult({
      ok: res.ok,
      provider: model?.providerName ?? 'Unknown',
      modelId: model?.id ?? uid,
      latencyMs: res.latencyMs,
      tokensPerSecond: res.tokensPerSecond,
      promptTokens: res.promptTokens ?? null,
      completionTokens: res.completionTokens ?? null,
      totalTokens: res.totalTokens ?? null,
      content: res.content,
      error: res.error,
    });
  };

  const handleMagnitudeCardTest = async (provider: ProviderStatus) => {
    const selectedMagnitude = provider.models.find((m) => m.uid === selectedModelUid) ?? provider.models[0];
    if (!selectedMagnitude) {
      setMagnitudeCardTest({
        ok: false,
        modelId: 'None',
        content: '',
        latencyMs: null,
        tokensPerSecond: null,
        totalTokens: null,
        error: 'Refresh models and select an installed Magnitude model before running Test Inference.',
      });
      return;
    }
    if (selectedMagnitude.uid !== selectedModelUid) {
      onSelectModel(selectedMagnitude.uid);
    }
    const res = await onTestInference(
      selectedMagnitude.uid,
      'Reply exactly: VULNAI connected successfully.'
    );
    setMagnitudeCardTest({
      ok: res.ok,
      modelId: selectedMagnitude.id,
      content: res.content,
      latencyMs: res.latencyMs,
      tokensPerSecond: res.tokensPerSecond,
      totalTokens: res.totalTokens ?? null,
      error: res.error,
    });
  };

  const copySetupCommand = () => {
    const cmd = './scripts/start-vulnai.sh';
    navigator.clipboard?.writeText(cmd).catch(() => {});
    setCopiedCmd(true);
    window.setTimeout(() => setCopiedCmd(false), 1800);
  };

  const benchA = benchmarks.find((b) => b.modelUid === (compareA || selectedModelUid || '')) ?? null;
  const benchB = benchmarks.find((b) => b.modelUid === compareB) ?? null;

  const tabs: Array<{ id: ControlTab; label: string }> = [
    { id: 'providers', label: 'Providers' },
    { id: 'inventory', label: `Model Inventory (${allModels.length})` },
    { id: 'intelligence', label: 'Model Intelligence' },
    { id: 'assignments', label: 'AI Assignments' },
    { id: 'monitor', label: 'Inference Monitor' },
    { id: 'opencode', label: 'OpenCode' },
    { id: 'companion', label: 'Companion Setup' },
  ];

  return (
    <div className="space-y-6">
      <SectionHeader
        title="AI Control Center"
        description="Discover, test, benchmark, and assign local AI inference engines running on your machine."
        actions={
          <>
            <button
              type="button"
              onClick={onRefreshAll}
              className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#1A2E27] bg-[#0B110F] text-xs font-mono text-[#D9F2E6] hover:border-[#274A3E] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#29E3F5]" />
              Refresh Discovery
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('monitor');
                void handleRunTestInference();
              }}
              disabled={isTestingInference}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#34F5A5] text-[#04100B] text-xs font-mono font-semibold hover:bg-[#57F8B6] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <Zap className="h-3.5 w-3.5" />
              {isTestingInference ? 'Testing...' : 'Test Inference'}
            </button>
          </>
        }
      />

      {/* Workstation Top Telemetry Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 border border-[#1A2E27] bg-[#0B110F] divide-y md:divide-y-0 xl:divide-x divide-[#1A2E27]">
        <div className="p-3.5">
          <div className="text-[11px] font-mono text-[#84A899]">Local AI System</div>
          <div className="mt-1.5">
            <ConnectionStatusText state={companion.state} labelOverride={companion.state === 'online' ? 'ONLINE' : 'STANDBY'} />
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-[11px] font-mono text-[#84A899]">Connected Providers</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#D9F2E6]">
            {connectedProvidersCount} / {providers.length}
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-[11px] font-mono text-[#84A899]">Local Models</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#29E3F5]">
            {allModels.length}
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-[11px] font-mono text-[#84A899]">Selected Model</div>
          <div className="mt-1 font-mono text-xs text-[#34F5A5] truncate" title={selectedModel?.id ?? 'None'}>
            {selectedModel?.id ?? 'None selected'}
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-[11px] font-mono text-[#84A899]">Active Engine</div>
          <div className="mt-1 font-mono text-xs text-[#D9F2E6] truncate">
            {activeEngine}
          </div>
        </div>
        <div className="p-3.5">
          <div className="text-[11px] font-mono text-[#84A899]">Hugging Face</div>
          <div className="mt-1.5">
            <ConnectionStatusText state={hfState} />
          </div>
        </div>
      </div>

      {/* Companion Unavailable Banner (Honest Architecture Screen) */}
      {companion.state !== 'online' ? (
        <div className="border border-[#F5B041]/50 bg-[#141008] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="font-mono text-xs font-semibold text-[#F5B041] tracking-wide">
              LOCAL COMPANION SERVICE OFFLINE ({companion.url})
            </div>
            <p className="text-sm text-[#D9F2E6]/90 max-w-3xl leading-relaxed">
              VULNAI never fakes installed local models or green indicators. Start the Python FastAPI companion on your computer so the dashboard can query Ollama (Alpaca-compatible), Magnitude, and custom loopback endpoints directly.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={copySetupCommand}
              className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#F5B041]/60 bg-[#0B110F] font-mono text-xs text-[#F5B041] hover:bg-[#1E170B]"
            >
              {copiedCmd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedCmd ? 'Copied' : 'Copy Start Command'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('companion')}
              className="px-3 py-2 bg-[#F5B041] text-[#140E02] font-mono text-xs font-semibold hover:bg-[#F7C266]"
            >
              Open Setup Guide
            </button>
          </div>
        </div>
      ) : null}

      {/* Simple Mode: Focused Beginner Experience */}
      {mode === 'simple' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 border border-[#1A2E27] bg-[#0B110F] p-5 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
                Quick Local AI Selection
              </h3>
              <span className="font-mono text-xs text-[#84A899]">Simple Mode</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {providers.filter((p) => !p.isCustom).map((p) => (
                <div key={p.id} className="border border-[#1A2E27] bg-[#060908] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#D9F2E6]">{p.displayName}</span>
                    <ConnectionStatusText state={p.state} />
                  </div>
                  <div className="font-mono text-[11px] text-[#84A899]">{p.baseUrl}</div>
                  <div className="font-mono text-xs text-[#29E3F5]">
                    {p.state === 'online' ? `${p.models.length} models ready` : 'Not detected on loopback'}
                  </div>
                  <button
                    type="button"
                    onClick={() => onTestProvider(p.id)}
                    className="mt-1 px-3 py-1.5 border border-[#1A2E27] text-xs font-mono text-[#D9F2E6] hover:border-[#34F5A5] transition-colors"
                  >
                    Connect & Refresh
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <label htmlFor="simple-model-select" className="block font-mono text-xs text-[#84A899]">
                Recommended / Available Local Model
              </label>
              {allModels.length === 0 ? (
                <div className="border border-[#1A2E27] bg-[#060908] p-4 text-sm text-[#84A899]">
                  No local models discovered yet. Start your companion service and Ollama/Magnitude, or explore compatible models on Hugging Face.
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={onOpenHuggingFace}
                      className="text-xs font-mono text-[#29E3F5] hover:underline"
                    >
                      Browse Hugging Face GGUF models
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    id="simple-model-select"
                    value={selectedModelUid ?? ''}
                    onChange={(e) => onSelectModel(e.target.value)}
                    className="flex-1 bg-[#060908] border border-[#1A2E27] px-3 py-2.5 text-xs font-mono text-[#D9F2E6]"
                  >
                    <option value="">Select a discovered local model...</option>
                    {allModels.map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.id} — {m.providerName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleRunTestInference()}
                    disabled={!selectedModelUid || isTestingInference}
                    className="px-4 py-2.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                  >
                    {isTestingInference ? 'Running...' : 'Run Quick Test'}
                  </button>
                </div>
              )}
            </div>
          </section>

          <section className="lg:col-span-5 border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
            <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
              Quick Inference Check
            </h3>
            <p className="text-xs text-[#84A899] leading-relaxed">
              Send a short prompt to verify the selected model responds properly before running security analysis.
            </p>
            <div className="border border-[#1A2E27] bg-[#060908] p-3.5 font-mono text-xs space-y-2 min-h-[140px]">
              {!lastPromptResult ? (
                <div className="text-[#84A899]">No test executed yet. Click Test Inference to send a live probe.</div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#D9F2E6]">{lastPromptResult.modelId}</span>
                    <ConnectionStatusText
                      state={lastPromptResult.ok ? 'online' : 'error'}
                      labelOverride={lastPromptResult.ok ? 'SUCCESS' : 'FAILED'}
                    />
                  </div>
                  <div className="text-[#84A899]">
                    {lastPromptResult.provider} · {lastPromptResult.latencyMs !== null ? `${lastPromptResult.latencyMs} ms` : 'No latency'}
                  </div>
                  <div className={lastPromptResult.ok ? 'text-[#34F5A5]' : 'text-[#FF5470]'}>
                    {lastPromptResult.ok ? lastPromptResult.content : lastPromptResult.error}
                  </div>
                </>
              )}
            </div>
            <p className="text-[11px] font-mono text-[#84A899]">
              Switch to Advanced Mode in the sidebar for custom endpoints, model inventory, benchmarks, and multi-role assignments.
            </p>
          </section>
        </div>
      ) : null}

      {/* Advanced Mode Tabs */}
      {mode === 'advanced' ? (
        <div className="space-y-6">
          <div role="tablist" aria-label="AI Control Center sections" className="flex flex-wrap gap-1 border-b border-[#1A2E27] pb-2">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 font-mono text-xs transition-colors border whitespace-nowrap ${
                    active
                      ? 'bg-[#34F5A5]/15 text-[#34F5A5] border-[#34F5A5]/50 font-semibold'
                      : 'border-transparent text-[#84A899] hover:text-[#D9F2E6] hover:bg-[#0B110F]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* TAB 1: PROVIDERS */}
          {activeTab === 'providers' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                {providers.map((provider) => (
                  <article
                    key={provider.id}
                    className="border border-[#1A2E27] bg-[#0B110F] flex flex-col justify-between"
                  >
                    <div className="p-5 space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Server className="h-4 w-4 text-[#29E3F5] shrink-0" />
                            <h3 className="font-display text-lg font-semibold text-[#D9F2E6] truncate">
                              {provider.displayName}
                            </h3>
                          </div>
                          <div className="mt-1 font-mono text-xs text-[#84A899]">
                            {provider.baseUrl}
                            {provider.latencyMs !== null ? ` · ${provider.latencyMs} ms` : ''}
                          </div>
                          {provider.associatedClient ? (
                            <div className="mt-1 font-mono text-[11px] text-[#34F5A5]/90">
                              {provider.associatedClient}
                            </div>
                          ) : null}
                        </div>
                        <ConnectionStatusText
                          state={provider.state}
                          labelOverride={
                            provider.kind === 'magnitude'
                              ? provider.state === 'online'
                                ? 'Connected'
                                : provider.state === 'checking'
                                  ? 'Connecting'
                                  : provider.state === 'error'
                                    ? 'Error'
                                    : 'Offline'
                              : undefined
                          }
                        />
                      </div>

                      <div className="border border-[#1A2E27] bg-[#060908] p-3 font-mono text-[11px] text-[#84A899] space-y-1">
                        {provider.kind === 'ollama' ? (
                          <>
                            <div>Discovery endpoint: <span className="text-[#D9F2E6]">GET /api/tags</span></div>
                            <div>Inference endpoint: <span className="text-[#D9F2E6]">POST /api/chat</span></div>
                            <div>Note: Alpaca connects to Ollama as a desktop client — not a separate engine.</div>
                          </>
                        ) : provider.kind === 'magnitude' ? (
                          <>
                            <div>Bridge: <span className="text-[#D9F2E6]">{companion.url}/api/magnitude/*</span></div>
                            <div>Upstream: <span className="text-[#D9F2E6]">{provider.baseUrl}</span></div>
                            {provider.magnitudeHealth ? (
                              <div className="pt-1 border-t border-[#1A2E27] space-y-0.5 text-[#D9F2E6]">
                                <div>
                                  Service:{' '}
                                  <span className="text-[#34F5A5]">
                                    {provider.magnitudeHealth.service ?? 'Unknown'}
                                    {provider.magnitudeHealth.version ? ` v${provider.magnitudeHealth.version}` : ''}
                                  </span>
                                  {provider.magnitudeHealth.state ? ` · State: ${provider.magnitudeHealth.state}` : ''}
                                </div>
                                {provider.magnitudeHealth.gpu || provider.magnitudeHealth.backend ? (
                                  <div className="text-[#29E3F5]">
                                    {[provider.magnitudeHealth.gpu, provider.magnitudeHealth.backend]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </div>
                                ) : null}
                              </div>
                            ) : (
                              <div className="text-[#F5B041]">
                                {provider.managementNote ?? 'Use Magnitude model manager for installing or downloading models.'}
                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            <div>Compatibility: <span className="text-[#D9F2E6]">OpenAI-compatible loopback API</span></div>
                            <div>Manual model ID: <span className="text-[#D9F2E6]">{provider.manualModelId || 'Auto-detect'}</span></div>
                          </>
                        )}
                      </div>

                      {provider.error ? (
                        <div
                          className={`font-mono text-xs px-3 py-2 border ${
                            provider.kind === 'magnitude'
                              ? provider.state === 'error'
                                ? 'text-[#FF5470] bg-[#1A090C] border-[#FF5470]/30'
                                : 'text-[#F5B041] bg-[#141008] border-[#F5B041]/30'
                              : companion.state !== 'online'
                                ? 'text-[#F5B041] bg-[#141008] border-[#F5B041]/30'
                                : 'text-[#FF5470] bg-[#1A090C] border-[#FF5470]/30'
                          }`}
                        >
                          {provider.kind === 'magnitude'
                            ? provider.error
                            : companion.state !== 'online'
                              ? `Waiting for companion service (${companion.url})`
                              : provider.error}
                        </div>
                      ) : null}

                      {provider.models.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="font-mono text-[11px] text-[#84A899]">
                            Discovered models ({provider.models.length})
                          </div>
                          <div className="divide-y divide-[#1A2E27] border border-[#1A2E27] bg-[#060908] max-h-56 overflow-y-auto">
                            {provider.models.map((m) => {
                              const isSel = m.uid === selectedModelUid;
                              return (
                                <div key={m.uid} className="px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono">
                                  <div className="min-w-0">
                                    <div className="text-[#D9F2E6] truncate">{m.name}</div>
                                    <div className="text-[11px] text-[#84A899] truncate">
                                      {m.name !== m.id ? m.id : [m.parameterSize, m.quantization, formatBytes(m.sizeBytes)].filter(Boolean).join(' · ')}
                                    </div>
                                    {typeof m.contextLength === 'number' ? (
                                      <div className="text-[10px] text-[#29E3F5] tabular-nums">
                                        Context: {m.contextLength.toLocaleString()} tokens
                                      </div>
                                    ) : null}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => onSelectModel(m.uid)}
                                    className={`px-2.5 py-1 text-[11px] border shrink-0 ${
                                      isSel
                                        ? 'bg-[#34F5A5] text-[#04100B] border-[#34F5A5] font-semibold'
                                        : 'border-[#1A2E27] text-[#D9F2E6] hover:border-[#34F5A5]'
                                    }`}
                                  >
                                    {isSel ? 'Selected' : 'Select'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs font-mono text-[#84A899]">
                          No models reported by this provider yet.
                        </div>
                      )}

                      {provider.kind === 'magnitude' && magnitudeCardTest ? (
                        <div className="border border-[#1A2E27] bg-[#060908] p-3 font-mono text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#D9F2E6] truncate">Test: {magnitudeCardTest.modelId}</span>
                            <ConnectionStatusText
                              state={magnitudeCardTest.ok ? 'online' : 'error'}
                              labelOverride={magnitudeCardTest.ok ? 'SUCCESS' : 'ERROR'}
                            />
                          </div>
                          <div className="text-[11px] text-[#84A899] tabular-nums">
                            {magnitudeCardTest.latencyMs !== null ? `${magnitudeCardTest.latencyMs} ms` : 'No latency'}
                            {magnitudeCardTest.tokensPerSecond !== null ? ` · ${magnitudeCardTest.tokensPerSecond} tok/s` : ''}
                            {magnitudeCardTest.totalTokens !== null ? ` · ${magnitudeCardTest.totalTokens} tokens` : ''}
                          </div>
                          <div className={magnitudeCardTest.ok ? 'text-[#34F5A5] break-words' : 'text-[#FF5470] break-words'}>
                            {magnitudeCardTest.ok ? magnitudeCardTest.content : magnitudeCardTest.error}
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="px-5 py-3 border-t border-[#1A2E27] bg-[#080D0B] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onTestProvider(provider.id)}
                          className="px-3 py-1.5 border border-[#34F5A5]/60 text-xs font-mono text-[#34F5A5] hover:bg-[#34F5A5]/10"
                        >
                          {provider.kind === 'magnitude' ? 'Connect' : 'Connect / Refresh'}
                        </button>
                        {provider.kind === 'magnitude' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onRefreshMagnitudeModels?.()}
                              className="px-2.5 py-1.5 border border-[#29E3F5]/60 text-xs font-mono text-[#29E3F5] hover:bg-[#29E3F5]/10"
                            >
                              Refresh Models
                            </button>
                            <button
                              type="button"
                              disabled={isTestingInference || provider.models.length === 0}
                              onClick={() => void handleMagnitudeCardTest(provider)}
                              className="px-2.5 py-1.5 border border-[#34F5A5]/40 text-xs font-mono text-[#D9F2E6] hover:border-[#34F5A5] disabled:opacity-45"
                            >
                              {isTestingInference ? 'Testing...' : 'Test Inference'}
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenHuggingFace()}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#1A2E27] text-xs font-mono text-[#84A899] hover:text-[#29E3F5]"
                            >
                              <ExternalLink className="h-3 w-3" />
                              Find Models
                            </button>
                          </>
                        ) : null}
                      </div>

                      {provider.isCustom ? (
                        <button
                          type="button"
                          onClick={() => onRemoveCustomProvider(provider.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#FF5470]/40 text-xs font-mono text-[#FF5470] hover:bg-[#FF5470]/10"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove
                        </button>
                      ) : (
                        <span className="font-mono text-[11px] text-[#84A899]">
                          {provider.lastCheckedAt ? `Checked ${new Date(provider.lastCheckedAt).toLocaleTimeString()}` : 'Not checked'}
                        </span>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              {/* Custom Local AI Provider Form */}
              <section className="border border-[#1A2E27] bg-[#0B110F] p-5">
                <div className="flex items-center gap-2 mb-1">
                  <Plus className="h-4 w-4 text-[#29E3F5]" />
                  <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
                    Add Custom Local AI Provider
                  </h3>
                </div>
                <p className="text-xs text-[#84A899] mb-4">
                  Register LM Studio, llama.cpp server, vLLM, or any OpenAI-compatible local inference endpoint bound to loopback.
                </p>

                <form onSubmit={handleCustomSubmit} className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="custom-provider-name" className="block font-mono text-[11px] text-[#84A899] mb-1">
                      Display Name
                    </label>
                    <input
                      id="custom-provider-name"
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="LM Studio Local"
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 text-xs font-mono text-[#D9F2E6] placeholder:text-[#526E62]"
                    />
                  </div>
                  <div>
                    <label htmlFor="custom-provider-url" className="block font-mono text-[11px] text-[#84A899] mb-1">
                      Base URL (loopback)
                    </label>
                    <input
                      id="custom-provider-url"
                      type="text"
                      value={customUrl}
                      onChange={(e) => setCustomUrl(e.target.value)}
                      placeholder="http://127.0.0.1:1234"
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 text-xs font-mono text-[#D9F2E6] placeholder:text-[#526E62]"
                    />
                  </div>
                  <div>
                    <label htmlFor="custom-provider-model" className="block font-mono text-[11px] text-[#84A899] mb-1">
                      Model ID (optional)
                    </label>
                    <input
                      id="custom-provider-model"
                      type="text"
                      value={customModelId}
                      onChange={(e) => setCustomModelId(e.target.value)}
                      placeholder="qwen2.5-coder-7b-instruct"
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 text-xs font-mono text-[#D9F2E6] placeholder:text-[#526E62]"
                    />
                  </div>
                  <div>
                    <label htmlFor="custom-provider-key" className="block font-mono text-[11px] text-[#84A899] mb-1">
                      API Key (optional)
                    </label>
                    <input
                      id="custom-provider-key"
                      type="password"
                      value={customApiKey}
                      onChange={(e) => setCustomApiKey(e.target.value)}
                      placeholder="Leave blank if not required"
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 text-xs font-mono text-[#D9F2E6] placeholder:text-[#526E62]"
                    />
                  </div>

                  <div className="md:col-span-2 xl:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="font-mono text-xs text-[#FF5470]">
                      {customFormError ?? ''}
                    </div>
                    <button
                      type="submit"
                      className="px-4 py-2 bg-[#29E3F5] text-[#041013] font-mono text-xs font-semibold hover:bg-[#5BEBF8] transition-colors"
                    >
                      Save Custom Provider
                    </button>
                  </div>
                </form>
              </section>
            </div>
          ) : null}

          {/* TAB 2: MODEL INVENTORY */}
          {activeTab === 'inventory' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['all', 'ollama', 'magnitude', 'custom', 'available', 'selected'] as InventoryFilter[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setInventoryFilter(f)}
                    className={`px-3 py-1.5 font-mono text-xs border transition-colors capitalize ${
                      inventoryFilter === f
                        ? 'bg-[#29E3F5]/15 text-[#29E3F5] border-[#29E3F5]/60'
                        : 'border-[#1A2E27] bg-[#0B110F] text-[#84A899] hover:text-[#D9F2E6]'
                    }`}
                  >
                    {f === 'all' ? 'All Models' : f}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-8 border border-[#1A2E27] bg-[#0B110F] overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#1A2E27] text-[11px] font-mono text-[#84A899] uppercase">
                        <th className="py-3 px-4 font-medium">Model</th>
                        <th className="py-3 px-4 font-medium">Provider</th>
                        <th className="py-3 px-4 font-medium">Params</th>
                        <th className="py-3 px-4 font-medium">Quant</th>
                        <th className="py-3 px-4 font-medium text-right">Size</th>
                        <th className="py-3 px-4 font-medium">Verified State</th>
                        <th className="py-3 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2E27] text-xs font-mono">
                      {filteredModels.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-10 px-4 text-center text-[#84A899]">
                            No local models match this filter. Connect your local companion service and run discovery in the Providers tab.
                          </td>
                        </tr>
                      ) : (
                        filteredModels.map((m) => {
                          const isSelected = m.uid === selectedModelUid;
                          const states = isSelected
                            ? Array.from(new Set([...m.verifiedStates, 'SELECTED']))
                            : m.verifiedStates;
                          return (
                            <tr
                              key={m.uid}
                              onClick={() => setInspectedModelUid(m.uid)}
                              className={`cursor-pointer transition-colors ${
                                inspectedModel?.uid === m.uid ? 'bg-[#121D19]' : 'hover:bg-[#0F1714]'
                              }`}
                            >
                              <td className="py-3 px-4 text-[#D9F2E6] max-w-[210px] truncate">{m.name}</td>
                              <td className="py-3 px-4 text-[#84A899] whitespace-nowrap">{m.providerName}</td>
                              <td className="py-3 px-4 text-[#D9F2E6] tabular-nums">{m.parameterSize ?? 'N/A'}</td>
                              <td className="py-3 px-4 text-[#84A899]">{m.quantization ?? 'N/A'}</td>
                              <td className="py-3 px-4 text-right text-[#D9F2E6] tabular-nums">{formatBytes(m.sizeBytes)}</td>
                              <td className="py-3 px-4 text-[11px] text-[#34F5A5] whitespace-nowrap">
                                {states.join(' · ')}
                              </td>
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onSelectModel(m.uid);
                                  }}
                                  className={`px-2.5 py-1 border text-[11px] ${
                                    isSelected
                                      ? 'bg-[#34F5A5] text-[#04100B] border-[#34F5A5] font-semibold'
                                      : 'border-[#1A2E27] text-[#D9F2E6] hover:border-[#34F5A5]'
                                  }`}
                                >
                                  {isSelected ? 'Selected' : 'Select'}
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Detail Panel */}
                <aside className="xl:col-span-4 border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
                  <h3 className="font-display text-base font-semibold text-[#D9F2E6]">
                    Model Detail Panel
                  </h3>
                  {!inspectedModel ? (
                    <p className="text-xs text-[#84A899]">
                      Select any discovered model from the table to inspect endpoint details, verified states, and test results.
                    </p>
                  ) : (
                    <div className="space-y-3 text-xs font-mono">
                      <div>
                        <div className="text-[#84A899] text-[11px]">Exact Model ID</div>
                        <div className="text-[#34F5A5] break-all mt-0.5">{inspectedModel.id}</div>
                      </div>
                      <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#1A2E27]">
                        <div>
                          <div className="text-[#84A899] text-[11px]">Provider</div>
                          <div className="text-[#D9F2E6] mt-0.5">{inspectedModel.providerName}</div>
                        </div>
                        <div>
                          <div className="text-[#84A899] text-[11px]">Family</div>
                          <div className="text-[#D9F2E6] mt-0.5">{inspectedModel.family ?? 'Unavailable'}</div>
                        </div>
                        <div>
                          <div className="text-[#84A899] text-[11px]">Endpoint</div>
                          <div className="text-[#D9F2E6] mt-0.5 break-all">{inspectedModel.endpoint}</div>
                        </div>
                        <div>
                          <div className="text-[#84A899] text-[11px]">Size</div>
                          <div className="text-[#D9F2E6] mt-0.5 tabular-nums">{formatBytes(inspectedModel.sizeBytes)}</div>
                        </div>
                      </div>
                      <div className="pt-2 border-t border-[#1A2E27]">
                        <div className="text-[#84A899] text-[11px]">Security-Analysis Suitability</div>
                        <div className="text-[#D9F2E6] mt-1 font-sans text-xs leading-relaxed">
                          Run a benchmark against the intentionally vulnerable demo lab to measure accuracy, false-positive rate, and JSON reliability rather than guessing from the model name.
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => void handleRunTestInference(inspectedModel.uid)}
                          disabled={isTestingInference}
                          className="px-3 py-1.5 border border-[#34F5A5]/60 text-[#34F5A5] hover:bg-[#34F5A5]/10"
                        >
                          Test Model
                        </button>
                        <button
                          type="button"
                          onClick={() => onAssignRole('security_analyst', inspectedModel.uid)}
                          className="px-3 py-1.5 border border-[#29E3F5]/60 text-[#29E3F5] hover:bg-[#29E3F5]/10"
                        >
                          Set as Analyst
                        </button>
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            </div>
          ) : null}

          {/* TAB 3: MODEL INTELLIGENCE */}
          {activeTab === 'intelligence' ? (
            <div className="space-y-6">
              <div className="border border-[#1A2E27] bg-[#0B110F] p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Gauge className="h-4 w-4 text-[#34F5A5]" />
                    <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
                      Model Intelligence Benchmarks
                    </h3>
                  </div>
                  <p className="mt-1 text-xs text-[#84A899] max-w-2xl">
                    Evaluates connected local models against the 4 intentionally vulnerable demo lab samples. Missing metrics are always displayed honestly as Not tested.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectedModelUid && void onRunBenchmark(selectedModelUid)}
                  disabled={!selectedModelUid || isBenchmarking}
                  className="px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                >
                  {isBenchmarking ? 'Running Benchmark...' : 'Run Local Benchmark'}
                </button>
              </div>

              <div className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="compare-model-a" className="block font-mono text-xs text-[#84A899] mb-1">
                      Model A
                    </label>
                    <select
                      id="compare-model-a"
                      value={compareA || selectedModelUid || ''}
                      onChange={(e) => setCompareA(e.target.value)}
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
                    >
                      <option value="">Select Model A...</option>
                      {allModels.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.id} ({m.providerName})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="compare-model-b" className="block font-mono text-xs text-[#84A899] mb-1">
                      Model B
                    </label>
                    <select
                      id="compare-model-b"
                      value={compareB}
                      onChange={(e) => setCompareB(e.target.value)}
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
                    >
                      <option value="">Select Model B...</option>
                      {allModels.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.id} ({m.providerName})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto border border-[#1A2E27]">
                  <table className="w-full text-left border-collapse font-mono text-xs">
                    <thead>
                      <tr className="border-b border-[#1A2E27] bg-[#060908] text-[#84A899]">
                        <th className="py-2.5 px-4 font-medium">Metric</th>
                        <th className="py-2.5 px-4 font-medium">Model A</th>
                        <th className="py-2.5 px-4 font-medium">Model B</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1A2E27]">
                      {[
                        {
                          label: 'Detection Accuracy',
                          a: benchA?.detectionAccuracyPct !== null && benchA ? `${benchA.detectionAccuracyPct}%` : 'Not tested',
                          b: benchB?.detectionAccuracyPct !== null && benchB ? `${benchB.detectionAccuracyPct}%` : 'Not tested',
                        },
                        {
                          label: 'False-Positive Rate',
                          a: benchA?.falsePositiveRatePct !== null && benchA ? `${benchA.falsePositiveRatePct}%` : 'Not tested',
                          b: benchB?.falsePositiveRatePct !== null && benchB ? `${benchB.falsePositiveRatePct}%` : 'Not tested',
                        },
                        {
                          label: 'Structured JSON Reliability',
                          a: benchA?.jsonReliabilityPct !== null && benchA ? `${benchA.jsonReliabilityPct}%` : 'Not tested',
                          b: benchB?.jsonReliabilityPct !== null && benchB ? `${benchB.jsonReliabilityPct}%` : 'Not tested',
                        },
                        {
                          label: 'Average Response Time',
                          a: benchA?.avgResponseMs !== null && benchA ? `${benchA.avgResponseMs} ms` : 'Not tested',
                          b: benchB?.avgResponseMs !== null && benchB ? `${benchB.avgResponseMs} ms` : 'Not tested',
                        },
                        {
                          label: 'RAM Consumption',
                          a: benchA?.ramUsedGb !== null && benchA ? `${benchA.ramUsedGb} GB` : 'Not tested',
                          b: benchB?.ramUsedGb !== null && benchB ? `${benchB.ramUsedGb} GB` : 'Not tested',
                        },
                        {
                          label: 'VRAM Consumption',
                          a: benchA?.vramUsedGb !== null && benchA ? `${benchA.vramUsedGb} GB` : 'Not tested',
                          b: benchB?.vramUsedGb !== null && benchB ? `${benchB.vramUsedGb} GB` : 'Not tested',
                        },
                      ].map((row) => (
                        <tr key={row.label}>
                          <td className="py-2.5 px-4 text-[#D9F2E6]">{row.label}</td>
                          <td className={`py-2.5 px-4 tabular-nums ${row.a === 'Not tested' ? 'text-[#F5B041]' : 'text-[#34F5A5]'}`}>
                            {row.a}
                          </td>
                          <td className={`py-2.5 px-4 tabular-nums ${row.b === 'Not tested' ? 'text-[#F5B041]' : 'text-[#29E3F5]'}`}>
                            {row.b}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : null}

          {/* TAB 4: AI ASSIGNMENTS */}
          {activeTab === 'assignments' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ASSIGNMENT_ROLES.map(({ role, title, subtitle, primary }) => {
                const assignedUid = assignments[role];
                const assignedModel = allModels.find((m) => m.uid === assignedUid) ?? null;
                const providerOnline = assignedModel
                  ? providers.find((p) => p.id === assignedModel.providerId)?.state === 'online'
                  : false;

                return (
                  <div key={role} className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-base font-semibold text-[#D9F2E6]">
                          {title}
                        </h3>
                        <p className="mt-1 text-xs text-[#84A899]">{subtitle}</p>
                      </div>
                      <ConnectionStatusText
                        state={assignedModel && providerOnline ? 'online' : assignedModel ? 'error' : 'offline'}
                        labelOverride={
                          assignedModel && providerOnline
                            ? 'READY'
                            : assignedModel
                              ? 'UNAVAILABLE'
                              : primary
                                ? 'UNASSIGNED'
                                : 'OPTIONAL'
                        }
                      />
                    </div>
                    <select
                      aria-label={`Select model for ${title}`}
                      value={assignedUid ?? ''}
                      onChange={(e) => onAssignRole(role, e.target.value || null)}
                      className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
                    >
                      <option value="">
                        {primary ? 'Use active selected model' : 'None (use primary analyst)'}
                      </option>
                      {allModels.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.id} — {m.providerName}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* TAB 5: INFERENCE MONITOR */}
          {activeTab === 'monitor' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#1A2E27] bg-[#0B110F] divide-y lg:divide-y-0 lg:divide-x divide-[#1A2E27]">
                <div className="p-4">
                  <div className="font-mono text-[11px] text-[#84A899]">Requests Logged</div>
                  <div className="mt-1 font-mono text-2xl tabular-nums text-[#D9F2E6]">
                    {inferenceHistory.length}
                  </div>
                </div>
                <div className="p-4">
                  <div className="font-mono text-[11px] text-[#84A899]">Avg Response Time</div>
                  <div className="mt-1 font-mono text-2xl tabular-nums text-[#29E3F5]">
                    {avgLatencyMs !== null ? `${avgLatencyMs} ms` : 'Unavailable'}
                  </div>
                </div>
                <div className="p-4">
                  <div className="font-mono text-[11px] text-[#84A899]">Throughput</div>
                  <div className="mt-1 font-mono text-2xl tabular-nums text-[#34F5A5]">
                    {latestTokPerS !== null ? `${latestTokPerS} t/s` : 'Unavailable'}
                  </div>
                </div>
                <div className="p-4">
                  <div className="font-mono text-[11px] text-[#84A899]">Host RAM / VRAM</div>
                  <div className="mt-1 font-mono text-sm tabular-nums text-[#D9F2E6]">
                    {companion.systemMetrics.ramUsedGb !== null && companion.systemMetrics.ramTotalGb !== null
                      ? `RAM ${companion.systemMetrics.ramUsedGb}/${companion.systemMetrics.ramTotalGb} GB`
                      : 'RAM Unavailable'}
                  </div>
                  <div className="font-mono text-xs text-[#84A899]">
                    {companion.systemMetrics.vramUsedGb !== null
                      ? `VRAM ${companion.systemMetrics.vramUsedGb} GB`
                      : 'VRAM Unavailable'}
                  </div>
                </div>
              </div>

              {/* Inference Parameters + Live Test Prompt */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <section className="xl:col-span-7 border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-[#34F5A5]" />
                      <h3 className="font-display text-base font-semibold text-[#D9F2E6]">
                        Interactive Test Inference
                      </h3>
                    </div>
                    <span className="font-mono text-[11px] text-[#84A899]">
                      {selectedModel ? `${selectedModel.providerName} · ${selectedModel.id}` : 'No model selected'}
                    </span>
                  </div>

                  <div>
                    <label htmlFor="inference-test-prompt" className="block font-mono text-[11px] text-[#84A899] mb-1">
                      Test Prompt
                    </label>
                    <textarea
                      id="inference-test-prompt"
                      rows={3}
                      value={testPrompt}
                      onChange={(e) => setTestPrompt(e.target.value)}
                      className="w-full bg-[#060908] border border-[#1A2E27] p-3 font-mono text-xs text-[#D9F2E6]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="param-temp" className="block font-mono text-[11px] text-[#84A899] mb-1">
                        Temperature ({inferenceParams.temperature.toFixed(1)})
                      </label>
                      <input
                        id="param-temp"
                        type="range"
                        min="0"
                        max="1.5"
                        step="0.1"
                        value={inferenceParams.temperature}
                        onChange={(e) =>
                          onUpdateInferenceParams({
                            ...inferenceParams,
                            temperature: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#34F5A5]"
                      />
                    </div>
                    <div>
                      <label htmlFor="param-max-tokens" className="block font-mono text-[11px] text-[#84A899] mb-1">
                        Max Tokens
                      </label>
                      <input
                        id="param-max-tokens"
                        type="number"
                        min="32"
                        max="4096"
                        step="32"
                        value={inferenceParams.maxTokens}
                        onChange={(e) =>
                          onUpdateInferenceParams({
                            ...inferenceParams,
                            maxTokens: Math.min(4096, Math.max(32, Number(e.target.value) || 512)),
                          })
                        }
                        className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-1.5 font-mono text-xs text-[#D9F2E6]"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleRunTestInference()}
                    disabled={isTestingInference}
                    className="px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold hover:bg-[#57F8B6] disabled:opacity-60"
                  >
                    {isTestingInference ? 'Sending Request...' : 'Send Test Prompt'}
                  </button>

                  {lastPromptResult ? (
                    <div className="border border-[#1A2E27] bg-[#060908] p-4 space-y-2 font-mono text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#D9F2E6]">
                          {lastPromptResult.provider} · {lastPromptResult.modelId}
                        </span>
                        <ConnectionStatusText
                          state={lastPromptResult.ok ? 'online' : 'error'}
                          labelOverride={lastPromptResult.ok ? 'SUCCESS' : 'FAILED'}
                        />
                      </div>
                      <div className="text-[#84A899]">
                        Latency: {lastPromptResult.latencyMs !== null ? `${lastPromptResult.latencyMs} ms` : 'Unavailable'} · Speed:{' '}
                        {lastPromptResult.tokensPerSecond !== null ? `${lastPromptResult.tokensPerSecond} t/s` : 'Unavailable'}
                        {typeof lastPromptResult.totalTokens === 'number'
                          ? ` · Tokens: ${lastPromptResult.totalTokens}`
                          : ''}
                      </div>
                      <pre className={`whitespace-pre-wrap break-words text-xs ${lastPromptResult.ok ? 'text-[#34F5A5]' : 'text-[#FF5470]'}`}>
                        {lastPromptResult.ok ? lastPromptResult.content : lastPromptResult.error}
                      </pre>
                    </div>
                  ) : null}
                </section>

                <section className="xl:col-span-5 border border-[#1A2E27] bg-[#0B110F] flex flex-col">
                  <div className="px-5 py-3.5 border-b border-[#1A2E27] font-display text-base font-semibold text-[#D9F2E6]">
                    Recent Inference Requests
                  </div>
                  {inferenceHistory.length === 0 ? (
                    <div className="p-5 text-xs text-[#84A899]">
                      No inference requests have been sent yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#1A2E27] max-h-96 overflow-y-auto">
                      {inferenceHistory.map((ev) => (
                        <div key={ev.id} className="px-5 py-3 text-xs font-mono space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#D9F2E6] truncate">{ev.modelId}</span>
                            <ConnectionStatusText state={ev.ok ? 'online' : 'error'} labelOverride={ev.ok ? 'OK' : 'FAIL'} />
                          </div>
                          <div className="text-[11px] text-[#84A899]">
                            {ev.purpose} · {ev.latencyMs !== null ? `${ev.latencyMs} ms` : 'no latency'} ·{' '}
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : null}

          {activeTab === 'opencode' ? (
            <div className="space-y-5">
              <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">OpenCode Investigation Agent</h3>
                    <p className="mt-1 text-sm text-[#84A899]">
                      OpenCode investigates scanner findings in the current repository. Prompts run in read-only Plan mode.
                    </p>
                  </div>
                  <ConnectionStatusText
                    state={openCodeHealth?.state ?? 'checking'}
                    labelOverride={
                      openCodeHealth?.state === 'online'
                        ? 'Connected'
                        : openCodeHealth?.state === 'error'
                          ? 'Error'
                          : openCodeHealth
                            ? 'Offline'
                            : 'Checking'
                    }
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-[#84A899]">
                  <span>Server: {openCodeHealth?.serverUrl ?? 'http://127.0.0.1:4096'}/api/info</span>
                  {openCodeHealth?.version ? <span>Version: {openCodeHealth.version}</span> : null}
                  {openCodeHealth?.latencyMs !== null && openCodeHealth?.latencyMs !== undefined
                    ? <span>{openCodeHealth.latencyMs} ms</span>
                    : null}
                  <button
                    type="button"
                    onClick={() => void handleOpenCodeCheck()}
                    disabled={openCodeChecking}
                    className="px-3 py-1.5 border border-[#1A2E27] text-[#29E3F5] hover:border-[#29E3F5] disabled:opacity-50"
                  >
                    {openCodeChecking ? 'Testing...' : 'Test Connection'}
                  </button>
                </div>
                {!openCodeHealth?.connected && openCodeHealth?.error ? (
                  <p className="border border-[#FF5470]/30 bg-[#1B0B0F] p-3 text-xs text-[#FF8A9B]">{openCodeHealth.error}</p>
                ) : null}
                <div className="border border-[#1A2E27] bg-[#060908] p-3 space-y-2">
                  <label htmlFor="opencode-test-prompt" className="block font-mono text-xs text-[#84A899]">
                    Test prompt
                  </label>
                  <textarea
                    id="opencode-test-prompt"
                    rows={2}
                    value={openCodeTestPrompt}
                    onChange={(event) => setOpenCodeTestPrompt(event.target.value)}
                    className="w-full bg-[#0B110F] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleOpenCodeTest()}
                    disabled={!openCodeHealth?.connected}
                    className="px-3 py-1.5 border border-[#29E3F5]/50 text-[#29E3F5] font-mono text-xs disabled:opacity-50"
                  >
                    Test OpenCode
                  </button>
                  {openCodeTestResult ? (
                    <pre className="whitespace-pre-wrap text-xs text-[#34F5A5] border-t border-[#1A2E27] pt-2">
                      {openCodeTestResult}
                    </pre>
                  ) : null}
                </div>
                <div className="border-t border-[#1A2E27] pt-4 space-y-3">
                  <div className="font-mono text-xs text-[#84A899]">
                    Current project session:{' '}
                    <span className="text-[#D9F2E6]">{openCodeSessionId ?? 'No investigation session yet'}</span>
                    {openCodeSessionId ? <span className="ml-2 text-[#29E3F5]">({openCodeStatus})</span> : null}
                  </div>
                  <label htmlFor="opencode-finding" className="block font-mono text-xs text-[#84A899]">
                    Finding to investigate
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      id="opencode-finding"
                      value={selectedFindingId}
                      onChange={(event) => setSelectedFindingId(event.target.value)}
                      className="flex-1 bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
                    >
                      <option value="">Select a scanner finding...</option>
                      {findings.map((finding) => (
                        <option key={finding.id} value={finding.id}>
                          [{finding.severity}] {finding.title} — {finding.filename}:{finding.lineNumber}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleOpenCodeInvestigation()}
                      disabled={!selectedFinding || !openCodeHealth?.connected || openCodePolling}
                      className="px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold disabled:opacity-50"
                    >
                      {openCodePolling ? 'Investigating...' : 'Investigate with OpenCode'}
                    </button>
                  </div>
                  {findings.length === 0 ? (
                    <p className="text-xs text-[#84A899]">Run the VULNAI scanner first to make a finding available here.</p>
                  ) : null}
                </div>
              </section>

              {openCodeError ? (
                <div role="alert" className="border border-[#FF5470]/40 bg-[#1B0B0F] p-4 text-sm text-[#FF8A9B]">
                  {openCodeError}
                </div>
              ) : null}

              {openCodePermissions.length > 0 ? (
                <section className="border border-[#F5B041]/50 bg-[#141008] p-5 space-y-3">
                  <h4 className="font-mono text-sm font-semibold text-[#F5B041]">OpenCode permission requests</h4>
                  <p className="text-xs text-[#D9F2E6]">
                    No permission is accepted automatically. Approve only a request you have reviewed; approval is limited to this request.
                  </p>
                  {openCodePermissions.map((permission) => (
                    <div key={permission.id} className="border border-[#3A2D17] bg-[#0B110F] p-3 space-y-2">
                      <div className="font-mono text-xs text-[#D9F2E6]">{permission.permission}</div>
                      {permission.patterns?.length ? (
                        <div className="font-mono text-[11px] text-[#84A899] break-all">{permission.patterns.join(', ')}</div>
                      ) : null}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpenCodePermission(permission.id, 'once')}
                          disabled={respondingPermissionId === permission.id}
                          className="px-3 py-1.5 bg-[#F5B041] text-[#140E02] font-mono text-xs disabled:opacity-50"
                        >
                          Approve once
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenCodePermission(permission.id, 'reject')}
                          disabled={respondingPermissionId === permission.id}
                          className="px-3 py-1.5 border border-[#FF5470]/50 text-[#FF8A9B] font-mono text-xs disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}
              {permissionError ? (
                <p role="status" className="text-xs text-[#F5B041]">Permission status unavailable: {permissionError}</p>
              ) : null}

              {openCodeResponse ? (
                <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-3">
                  <h4 className="font-display text-base font-semibold text-[#D9F2E6]">OpenCode response / proposed diff</h4>
                  <pre className="max-h-[36rem] overflow-auto whitespace-pre-wrap break-words border border-[#1A2E27] bg-[#060908] p-4 font-mono text-xs text-[#D9F2E6]">
                    {openCodeResponse}
                  </pre>
                  <p className="text-xs text-[#84A899]">
                    This is a proposal only. VULNAI does not apply the diff or execute project code; review and apply changes yourself, then rerun the Security Scanner.
                  </p>
                </section>
              ) : null}

              {projectId && selectedFinding ? (
                <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-3">
                  <h4 className="font-display text-base font-semibold text-[#D9F2E6]">Proposed correction / patch review</h4>
                  <div className="font-mono text-xs text-[#84A899]">
                    {selectedFinding.filename}:{selectedFinding.lineNumber}
                  </div>
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                    <label className="font-mono text-xs text-[#84A899]">
                      Original code
                      <textarea
                        rows={12}
                        value={patchOriginal}
                        onChange={(event) => setPatchOriginal(event.target.value)}
                        className="mt-1 w-full bg-[#060908] border border-[#1A2E27] p-3 text-[#D9F2E6]"
                      />
                    </label>
                    <label className="font-mono text-xs text-[#84A899]">
                      Proposed code
                      <textarea
                        rows={12}
                        value={patchProposed}
                        onChange={(event) => setPatchProposed(event.target.value)}
                        className="mt-1 w-full bg-[#060908] border border-[#1A2E27] p-3 text-[#34F5A5]"
                      />
                    </label>
                  </div>
                  <input
                    value={patchExplanation}
                    onChange={(event) => setPatchExplanation(event.target.value)}
                    placeholder="Explanation of the proposed correction"
                    className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
                  />
                  {patchError ? (
                    <div role="alert" className="text-xs text-[#FF5470]">{patchError}</div>
                  ) : null}
                  {proposedPatch ? (
                    <div className="space-y-3">
                      <pre className="max-h-72 overflow-auto whitespace-pre-wrap border border-[#1A2E27] bg-[#060908] p-3 font-mono text-xs text-[#D9F2E6]">
                        {proposedPatch.diff}
                      </pre>
                      <div className="font-mono text-xs text-[#84A899]">Status: {proposedPatch.status}</div>
                      <div className="flex flex-wrap gap-2">
                        {proposedPatch.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => void handlePatchDecision('approve')}
                            className="px-3 py-1.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs"
                          >
                            Approve and apply
                          </button>
                        ) : null}
                        {proposedPatch.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => void handlePatchDecision('reject')}
                            className="px-3 py-1.5 border border-[#FF5470]/50 text-[#FF8A9B] font-mono text-xs"
                          >
                            Reject patch
                          </button>
                        ) : null}
                        {proposedPatch.status === 'approved' ? (
                          <button
                            type="button"
                            onClick={() => void handlePatchDecision('revert')}
                            className="px-3 py-1.5 border border-[#F5B041]/50 text-[#F5B041] font-mono text-xs"
                          >
                            Revert to original
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleProposePatch()}
                      disabled={!patchOriginal || !patchProposed}
                      className="px-3 py-1.5 border border-[#34F5A5]/50 text-[#34F5A5] font-mono text-xs disabled:opacity-50"
                    >
                      Review proposed patch
                    </button>
                  )}
                </section>
              ) : null}
            </div>
          ) : null}

          {/* TAB 6: COMPANION SETUP */}
          {activeTab === 'companion' ? (
            <div className="border border-[#1A2E27] bg-[#0B110F] p-5 sm:p-6 space-y-5">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
                  Unified Local FastAPI Bridge
                </h3>
                <p className="mt-1 text-sm text-[#84A899] max-w-3xl">
                  One VULNAI-managed service on <span className="font-mono text-[#D9F2E6]">127.0.0.1:8765</span> serves Magnitude, OpenCode, and existing provider discovery endpoints. It uses exact-origin CORS and remains loopback-only.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <a
                  href="/api/companion/files/main.py"
                  download="main.py"
                  className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#34F5A5]/60 bg-[#34F5A5]/10 font-mono text-xs text-[#34F5A5] hover:bg-[#34F5A5]/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download main.py
                </a>
                <a
                  href="/api/companion/files/requirements.txt"
                  download="requirements.txt"
                  className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#1A2E27] bg-[#060908] font-mono text-xs text-[#D9F2E6] hover:border-[#29E3F5]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download requirements.txt
                </a>
                <a
                  href="/api/companion/files/README.md"
                  download="README.md"
                  className="inline-flex items-center gap-2 px-3.5 py-2 border border-[#1A2E27] bg-[#060908] font-mono text-xs text-[#D9F2E6] hover:border-[#29E3F5]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download README.md
                </a>
              </div>

                <div className="border border-[#1A2E27] bg-[#060908] p-4 font-mono text-xs text-[#29E3F5] space-y-1.5 overflow-x-auto">
                  <div className="text-[#84A899]"># Start Magnitude, bridge, and the website (OpenCode starts when its CLI is available)</div>
                  <div>./scripts/start-vulnai.sh</div>
                  <div># Stop only processes started by VULNAI</div>
                  <div>./scripts/stop-vulnai.sh</div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                  {[
                    'GET /api/magnitude/health',
                    'GET /api/magnitude/models',
                    'POST /api/magnitude/chat',
                    'GET /api/opencode/health',
                    'POST /api/opencode/investigate',
                    'GET /api/opencode/sessions/{id}/response',
                    'GET /api/opencode/sessions/{id}/permissions',
                    'GET /api/health',
                    'GET /api/providers',
                    'GET /api/providers/ollama/models',
                    'POST /api/providers/test',
                    'POST /api/inference/chat',
                  ].map((route) => (
                    <div key={route} className="border border-[#1A2E27] bg-[#060908] px-3 py-2 text-[#29E3F5]">
                      {route}
                    </div>
                  ))}
                </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
