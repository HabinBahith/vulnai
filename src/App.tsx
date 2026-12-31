import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiControlCenterView } from './components/AiControlCenterView';
import { FindingsView } from './components/FindingsView';
import { HuggingFaceExplorerView } from './components/HuggingFaceExplorerView';
import { OverviewView } from './components/OverviewView';
import { ReportsView } from './components/ReportsView';
import { SecurityScannerView } from './components/SecurityScannerView';
import { SettingsView } from './components/SettingsView';
import { Sidebar, TopHeader } from './components/Sidebar';
import { VulnerabilityLabView } from './components/VulnerabilityLabView';
import { VULNERABILITY_LAB_TARGETS } from './data/vulnLab';
import {
  checkCompanionHealth,
  checkMagnitudeConnection,
  fetchHfModels,
  fetchMagnitudeModels,
  loadJsonStorage,
  MAGNITUDE_TEST_PROMPT,
  runInferenceViaCompanion,
  saveJsonStorage,
  sendMagnitudeChat,
  testMagnitudeInference,
  testProviderViaCompanion,
} from './services/api';
import type {
  AiAssignments,
  AssignmentRole,
  BenchmarkRun,
  CompanionStatus,
  ConnectionState,
  CustomProviderConfig,
  ExperienceMode,
  FindingRecord,
  HfModelSummary,
  InferenceEvent,
  InferenceParams,
  LocalModel,
  NavSection,
  ProviderStatus,
  ScanRecord,
  UploadedProject,
  VulnAiSettings,
} from './types/vulnai';
import { parseStructuredAiAnalysis, runDeterministicScan } from './utils/scanner';

const STORAGE_KEYS = {
  settings: 'vulnai.settings.v1',
  customProviders: 'vulnai.custom_providers.v1',
  assignments: 'vulnai.assignments.v1',
  findings: 'vulnai.findings.v1',
  scans: 'vulnai.scans.v1',
  benchmarks: 'vulnai.benchmarks.v1',
  selectedModel: 'vulnai.selected_model.v1',
  mode: 'vulnai.mode.v1',
};

const DEFAULT_SETTINGS: VulnAiSettings = {
  companionUrl: 'http://127.0.0.1:8765',
  ollamaUrl: 'http://127.0.0.1:11434',
  magnitudeUrl: 'http://127.0.0.1:10100',
  defaultMode: 'advanced',
  crtScanlines: true,
  inferenceParams: { temperature: 0.2, maxTokens: 512 },
};

const SECTION_LABELS: Record<NavSection, string> = {
  overview: 'Overview',
  'ai-control-center': 'AI Control Center',
  huggingface: 'Hugging Face Explorer',
  scanner: 'Security Scanner',
  lab: 'Vulnerability Lab',
  findings: 'Findings Register',
  reports: 'Security Reports',
  settings: 'Settings',
};

function buildInitialProviders(
  settings: VulnAiSettings,
  customConfigs: CustomProviderConfig[]
): ProviderStatus[] {
  const builtins: ProviderStatus[] = [
    {
      id: 'provider-ollama',
      kind: 'ollama',
      displayName: 'Ollama (Alpaca-compatible)',
      associatedClient: 'Associated desktop client: Alpaca (uses Ollama API)',
      baseUrl: settings.ollamaUrl,
      state: 'offline',
      latencyMs: null,
      models: [],
      lastCheckedAt: null,
      error: null,
      supportsDownload: true,
    },
    {
      id: 'provider-magnitude',
      kind: 'magnitude',
      displayName: 'Magnitude',
      baseUrl: settings.magnitudeUrl,
      state: 'offline',
      latencyMs: null,
      models: [],
      lastCheckedAt: null,
      error: null,
      supportsDownload: false,
      managementNote: 'Magnitude inference API does not install models. Use its model manager for downloads.',
    },
  ];

  const customs: ProviderStatus[] = customConfigs.map((cfg) => ({
    id: cfg.id,
    kind: 'custom',
    displayName: cfg.displayName,
    baseUrl: cfg.baseUrl,
    state: 'offline',
    latencyMs: null,
    models: [],
    lastCheckedAt: null,
    error: null,
    supportsDownload: false,
    isCustom: true,
    manualModelId: cfg.modelId,
  }));

  return [...builtins, ...customs];
}

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [settings, setSettings] = useState<VulnAiSettings>(() =>
    loadJsonStorage<VulnAiSettings>(STORAGE_KEYS.settings, DEFAULT_SETTINGS)
  );
  const [mode, setMode] = useState<ExperienceMode>(() =>
    loadJsonStorage<ExperienceMode>(STORAGE_KEYS.mode, settings.defaultMode)
  );
  const [customProviders, setCustomProviders] = useState<CustomProviderConfig[]>(() =>
    loadJsonStorage<CustomProviderConfig[]>(STORAGE_KEYS.customProviders, [])
  );
  // Keep optional API keys strictly in memory (never written to localStorage)
  const sessionApiKeysRef = useRef<Record<string, string>>({});

  const [providers, setProviders] = useState<ProviderStatus[]>(() =>
    buildInitialProviders(settings, customProviders)
  );

  const [companion, setCompanion] = useState<CompanionStatus>({
    url: settings.companionUrl,
    state: 'checking',
    checkedAt: null,
    error: null,
    serviceName: null,
    systemMetrics: {
      ramUsedGb: null,
      ramTotalGb: null,
      ramPercent: null,
      vramUsedGb: null,
      vramTotalGb: null,
    },
  });

  const [selectedModelUid, setSelectedModelUid] = useState<string | null>(() =>
    loadJsonStorage<string | null>(STORAGE_KEYS.selectedModel, null)
  );
  const [assignments, setAssignments] = useState<AiAssignments>(() =>
    loadJsonStorage<AiAssignments>(STORAGE_KEYS.assignments, {
      security_analyst: null,
      code_reviewer: null,
      report_writer: null,
      second_opinion: null,
    })
  );

  const [hfState, setHfState] = useState<ConnectionState>('checking');
  const [hfModels, setHfModels] = useState<HfModelSummary[]>([]);
  const [hfError, setHfError] = useState<string | null>(null);

  const [inferenceHistory, setInferenceHistory] = useState<InferenceEvent[]>([]);
  const [benchmarks, setBenchmarks] = useState<BenchmarkRun[]>(() =>
    loadJsonStorage<BenchmarkRun[]>(STORAGE_KEYS.benchmarks, [])
  );
  const [findings, setFindings] = useState<FindingRecord[]>(() =>
    loadJsonStorage<FindingRecord[]>(STORAGE_KEYS.findings, [])
  );
  const [selectedUploadedProject, setSelectedUploadedProject] = useState<UploadedProject | null>(null);
  const [selectedFindingForOpenCode, setSelectedFindingForOpenCode] = useState<string | null>(null);
  const [scans, setScans] = useState<ScanRecord[]>(() =>
    loadJsonStorage<ScanRecord[]>(STORAGE_KEYS.scans, [])
  );

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isTestingInference, setIsTestingInference] = useState(false);
  const [isBenchmarking, setIsBenchmarking] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanNotice, setLastScanNotice] = useState<string | null>(null);

  const allModels = useMemo<LocalModel[]>(
    () => providers.flatMap((p) => p.models),
    [providers]
  );

  const selectedModel = useMemo(
    () => allModels.find((m) => m.uid === selectedModelUid) ?? null,
    [allModels, selectedModelUid]
  );

  const connectedProviderCount = useMemo(
    () => providers.filter((p) => p.state === 'online').length,
    [providers]
  );

  // Persist non-sensitive workspace state
  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.settings, settings);
  }, [settings]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.mode, mode);
  }, [mode]);

  useEffect(() => {
    // Strip any apiKey property defensively before writing to storage
    const sanitized = customProviders.map(({ apiKey: _unused, ...rest }) => rest);
    saveJsonStorage(STORAGE_KEYS.customProviders, sanitized);
  }, [customProviders]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.assignments, assignments);
  }, [assignments]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.findings, findings);
  }, [findings]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.scans, scans);
  }, [scans]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.benchmarks, benchmarks);
  }, [benchmarks]);

  useEffect(() => {
    saveJsonStorage(STORAGE_KEYS.selectedModel, selectedModelUid);
  }, [selectedModelUid]);

  const queryHuggingFace = useCallback(
    async (opts?: {
      search?: string;
      author?: string;
      pipelineTag?: string;
      sort?: 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
      ggufOnly?: boolean;
    }) => {
      setHfState('checking');
      setHfError(null);
      try {
        const res = await fetchHfModels({
          search: opts?.search ?? 'qwen2.5-coder',
          author: opts?.author,
          pipelineTag: opts?.pipelineTag ?? 'text-generation',
          sort: opts?.sort ?? 'downloads',
          ggufOnly: opts?.ggufOnly ?? true,
          limit: 18,
        });
        if (res.connected) {
          setHfState('online');
          setHfModels(res.models);
        } else {
          setHfState('error');
          setHfModels([]);
          setHfError(res.error ?? 'Unable to reach Hugging Face Hub API.');
        }
      } catch (err) {
        setHfState('error');
        setHfModels([]);
        setHfError(err instanceof Error ? err.message : 'Network error querying Hugging Face Hub.');
      }
    },
    []
  );

  const probeSingleProvider = useCallback(
    async (provider: ProviderStatus, companionUrl: string): Promise<ProviderStatus> => {
      const result = await testProviderViaCompanion(companionUrl, {
        id: provider.id,
        kind: provider.kind,
        displayName: provider.displayName,
        baseUrl: provider.baseUrl,
        apiKey: sessionApiKeysRef.current[provider.id],
        modelId: provider.manualModelId,
      });

      let discoveredModels = result.models ?? [];
      // If custom provider is online and returned no auto-discovered list but user supplied manualModelId
      if (
        result.state === 'online' &&
        provider.kind === 'custom' &&
        discoveredModels.length === 0 &&
        provider.manualModelId
      ) {
        discoveredModels = [
          {
            uid: `${provider.id}::${provider.manualModelId}`,
            id: provider.manualModelId,
            name: provider.manualModelId,
            providerId: provider.id,
            providerName: provider.displayName,
            providerKind: 'custom',
            endpoint: provider.baseUrl,
            verifiedStates: ['DISCOVERED'],
          },
        ];
      }

      return {
        ...provider,
        ...result,
        models: discoveredModels,
      };
    },
    []
  );

  const probeMagnitudeProvider = useCallback(
    async (provider: ProviderStatus, bridgeUrl: string): Promise<ProviderStatus> => {
      const checkedAt = new Date().toISOString();
      const health = await checkMagnitudeConnection(bridgeUrl);
      if (!health.connected) {
        return {
          ...provider,
          state: health.state,
          latencyMs: health.latencyMs,
          models: [],
          lastCheckedAt: checkedAt,
          error: health.error,
          magnitudeHealth:
            health.service || health.version || health.gpu || health.backend || health.magnitudeState
              ? {
                  service: health.service,
                  version: health.version,
                  gpu: health.gpu,
                  backend: health.backend,
                  state: health.magnitudeState,
                }
              : null,
        };
      }

      const modelsRes = await fetchMagnitudeModels(bridgeUrl, provider.baseUrl);
      return {
        ...provider,
        state: 'online',
        latencyMs: health.latencyMs ?? modelsRes.latencyMs,
        models: modelsRes.models,
        lastCheckedAt: checkedAt,
        error: modelsRes.error,
        magnitudeHealth: {
          service: health.service,
          version: health.version,
          gpu: health.gpu,
          backend: health.backend,
          state: health.magnitudeState,
        },
      };
    },
    []
  );

  const refreshAllProviders = useCallback(
    async (overrideSettings?: VulnAiSettings, overrideProviders?: ProviderStatus[]) => {
      const activeSettings = overrideSettings ?? settings;
      const targetProviders = overrideProviders ?? providers;
      setIsRefreshing(true);
      setCompanion((prev) => ({
        ...prev,
        url: activeSettings.companionUrl,
        state: 'checking',
      }));

      // Probe Magnitude independently via /api/magnitude/* so backend/magnitude_bridge.py works standalone
      const magnitudeTarget = targetProviders.find((p) => p.kind === 'magnitude');
      const [health, magnitudeResult] = await Promise.all([
        checkCompanionHealth(activeSettings.companionUrl),
        magnitudeTarget
          ? probeMagnitudeProvider(magnitudeTarget, activeSettings.companionUrl)
          : Promise.resolve(null),
      ]);
      const checkedAt = new Date().toISOString();

      const bridgeReachable =
        health.online ||
        Boolean(magnitudeResult && (magnitudeResult.state === 'online' || magnitudeResult.magnitudeHealth));

      if (!health.online) {
        setCompanion({
          url: activeSettings.companionUrl,
          state: bridgeReachable ? 'online' : 'offline',
          checkedAt,
          error: bridgeReachable ? null : health.error,
          serviceName: bridgeReachable ? 'vulnai-magnitude-bridge' : null,
          systemMetrics: health.systemMetrics,
        });
        setProviders(
          targetProviders.map((p) => {
            if (p.kind === 'magnitude' && magnitudeResult) {
              return magnitudeResult;
            }
            return {
              ...p,
              state: 'offline',
              latencyMs: null,
              models: [],
              lastCheckedAt: checkedAt,
              error: 'Local companion service unreachable.',
            };
          })
        );
        setIsRefreshing(false);
        return;
      }

      setCompanion({
        url: activeSettings.companionUrl,
        state: 'online',
        checkedAt,
        error: null,
        serviceName: health.serviceName,
        systemMetrics: health.systemMetrics,
      });

      const updated = await Promise.all(
        targetProviders.map((p) =>
          p.kind === 'magnitude' && magnitudeResult
            ? Promise.resolve(magnitudeResult)
            : probeSingleProvider(p, activeSettings.companionUrl)
        )
      );
      setProviders(updated);
      setIsRefreshing(false);
    },
    [probeMagnitudeProvider, probeSingleProvider, providers, settings]
  );

  // Initial discovery on mount (real live Hugging Face Hub query + honest loopback probe)
  useEffect(() => {
    void queryHuggingFace();
    void refreshAllProviders();
    // Run once on mount only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTestSingleProvider = async (providerId: string) => {
    const target = providers.find((p) => p.id === providerId);
    if (!target) return;

    setProviders((prev) =>
      prev.map((p) => (p.id === providerId ? { ...p, state: 'checking', error: null } : p))
    );

    if (target.kind === 'magnitude') {
      const updated = await probeMagnitudeProvider(target, settings.companionUrl);
      setProviders((prev) => prev.map((p) => (p.id === providerId ? updated : p)));
      if (updated.state === 'online') {
        setCompanion((prev) => ({
          ...prev,
          url: settings.companionUrl,
          state: 'online',
          checkedAt: updated.lastCheckedAt,
          error: null,
          serviceName: prev.serviceName ?? 'vulnai-magnitude-bridge',
        }));
      }
      return;
    }

    const health = await checkCompanionHealth(settings.companionUrl);
    if (!health.online) {
      setCompanion((prev) => ({
        ...prev,
        state: 'offline',
        checkedAt: new Date().toISOString(),
        error: health.error,
      }));
      setProviders((prev) =>
        prev.map((p) =>
          p.id === providerId
            ? {
                ...p,
                state: 'offline',
                models: [],
                lastCheckedAt: new Date().toISOString(),
                error: 'Start the Python FastAPI companion service on 127.0.0.1:8765 first.',
              }
            : p
        )
      );
      return;
    }

    setCompanion({
      url: settings.companionUrl,
      state: 'online',
      checkedAt: new Date().toISOString(),
      error: null,
      serviceName: health.serviceName,
      systemMetrics: health.systemMetrics,
    });

    const updated = await probeSingleProvider(target, settings.companionUrl);
    setProviders((prev) => prev.map((p) => (p.id === providerId ? updated : p)));
  };

  const handleRefreshMagnitudeModels = async () => {
    const target = providers.find((p) => p.kind === 'magnitude');
    if (!target) return;
    setProviders((prev) =>
      prev.map((p) => (p.id === target.id ? { ...p, state: 'checking', error: null } : p))
    );
    const res = await fetchMagnitudeModels(settings.companionUrl, target.baseUrl);
    setProviders((prev) =>
      prev.map((p) =>
        p.id === target.id
          ? {
              ...p,
              state: res.connected ? 'online' : res.state,
              latencyMs: res.latencyMs ?? p.latencyMs,
              models: res.models,
              lastCheckedAt: new Date().toISOString(),
              error: res.error,
            }
          : p
      )
    );
  };

  const handleAddCustomProvider = (cfg: Omit<CustomProviderConfig, 'id' | 'createdAt'>) => {
    const id = `custom-${Date.now()}`;
    if (cfg.apiKey) {
      sessionApiKeysRef.current[id] = cfg.apiKey;
    }
    const stored: CustomProviderConfig = {
      id,
      displayName: cfg.displayName,
      baseUrl: cfg.baseUrl,
      modelId: cfg.modelId,
      createdAt: new Date().toISOString(),
    };
    setCustomProviders((prev) => [...prev, stored]);

    const newProvider: ProviderStatus = {
      id,
      kind: 'custom',
      displayName: cfg.displayName,
      baseUrl: cfg.baseUrl,
      state: 'offline',
      latencyMs: null,
      models: [],
      lastCheckedAt: null,
      error: null,
      supportsDownload: false,
      isCustom: true,
      manualModelId: cfg.modelId,
    };
    setProviders((prev) => [...prev, newProvider]);
  };

  const handleRemoveCustomProvider = (providerId: string) => {
    delete sessionApiKeysRef.current[providerId];
    setCustomProviders((prev) => prev.filter((p) => p.id !== providerId));
    setProviders((prev) => prev.filter((p) => p.id !== providerId));
    if (selectedModelUid?.startsWith(`${providerId}::`)) {
      setSelectedModelUid(null);
    }
  };

  const executeInference = async (modelUid: string, prompt: string, purpose = 'Test Inference') => {
    const model = allModels.find((m) => m.uid === modelUid);
    if (!model) {
      return {
        ok: false,
        content: '',
        latencyMs: null,
        tokensPerSecond: null,
        promptTokens: null as number | null,
        completionTokens: null as number | null,
        totalTokens: null as number | null,
        error: 'Selected model is not currently discovered.',
      };
    }

    setIsTestingInference(true);
    let res: {
      ok: boolean;
      content: string;
      latencyMs: number | null;
      tokensPerSecond: number | null;
      promptTokens?: number | null;
      completionTokens?: number | null;
      totalTokens?: number | null;
      error?: string;
    };

    if (model.providerKind === 'magnitude') {
      res =
        prompt === MAGNITUDE_TEST_PROMPT
          ? await testMagnitudeInference(model.id, settings.companionUrl)
          : await sendMagnitudeChat(
              model.id,
              [
                {
                  role: 'system',
                  content: 'You are a concise cybersecurity analysis assistant running locally in VULNAI.',
                },
                { role: 'user', content: prompt },
              ],
              {
                bridgeUrl: settings.companionUrl,
                temperature: settings.inferenceParams.temperature,
                maxTokens: settings.inferenceParams.maxTokens,
              }
            );
    } else {
      res = await runInferenceViaCompanion(settings.companionUrl, {
        providerKind: model.providerKind,
        baseUrl: model.endpoint,
        modelId: model.id,
        apiKey: sessionApiKeysRef.current[model.providerId],
        messages: [
          {
            role: 'system',
            content: 'You are a concise cybersecurity analysis assistant running locally in VULNAI.',
          },
          { role: 'user', content: prompt },
        ],
        temperature: settings.inferenceParams.temperature,
        maxTokens: settings.inferenceParams.maxTokens,
      });
    }
    setIsTestingInference(false);

    const event: InferenceEvent = {
      id: `inf-${Date.now()}`,
      timestamp: new Date().toISOString(),
      providerName: model.providerName,
      providerKind: model.providerKind,
      modelId: model.id,
      purpose,
      ok: res.ok,
      latencyMs: res.latencyMs,
      tokensPerSecond: res.tokensPerSecond,
      promptTokens: res.promptTokens ?? null,
      completionTokens: res.completionTokens ?? null,
      totalTokens: res.totalTokens ?? null,
      responsePreview: res.content.slice(0, 140),
      error: res.error,
    };
    setInferenceHistory((prev) => [event, ...prev].slice(0, 40));

    return res;
  };

  const handleRunBenchmark = async (modelUid: string) => {
    const model = allModels.find((m) => m.uid === modelUid);
    if (!model) return;
    setIsBenchmarking(true);

    let jsonValidCount = 0;
    let detectedCount = 0;
    const latencies: number[] = [];

    for (const target of VULNERABILITY_LAB_TARGETS) {
      const prompt = [
        `Inspect this code snippet from ${target.filename} and reply ONLY with JSON matching:`,
        `{"summary":"...","severity":"Critical|High|Medium|Low","risk_hypothesis":"...","remediation_steps":["..."],"confidence":"High|Medium|Low"}`,
        '',
        target.code,
      ].join('\n');

      const res = await executeInference(modelUid, prompt, `Benchmark: ${target.name}`);
      if (res.ok) {
        if (typeof res.latencyMs === 'number') latencies.push(res.latencyMs);
        const parsed = parseStructuredAiAnalysis(res.content, model.id, model.providerName);
        if (parsed.validatedJson) jsonValidCount += 1;
        if (parsed.summary.length > 20) detectedCount += 1;
      }
    }

    const total = VULNERABILITY_LAB_TARGETS.length;
    const avgMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
        : null;

    const run: BenchmarkRun = {
      id: `bench-${Date.now()}`,
      modelUid: model.uid,
      modelId: model.id,
      providerName: model.providerName,
      executedAt: new Date().toISOString(),
      samplesTested: total,
      detectionAccuracyPct: latencies.length > 0 ? Math.round((detectedCount / total) * 100) : null,
      falsePositiveRatePct: null,
      jsonReliabilityPct: latencies.length > 0 ? Math.round((jsonValidCount / total) * 100) : null,
      codeUnderstandingScore: null,
      avgResponseMs: avgMs,
      ramUsedGb: companion.systemMetrics.ramUsedGb,
      vramUsedGb: companion.systemMetrics.vramUsedGb,
      notes: 'Evaluated live against the 4 local Vulnerability Lab samples.',
    };

    setBenchmarks((prev) => [run, ...prev.filter((b) => b.modelUid !== model.uid)]);
    setIsBenchmarking(false);
  };

  const handleRunScan = async (targetId: string, runAiAnalysis: boolean) => {
    const target = VULNERABILITY_LAB_TARGETS.find((t) => t.id === targetId);
    if (!target) return;

    setIsScanning(true);
    setLastScanNotice(null);

    const scanId = `scan-${Date.now()}`;
    const timestamp = new Date().toISOString();
    const newFindings = runDeterministicScan(target, scanId, timestamp);

    const analystUid = assignments.security_analyst ?? selectedModelUid;
    const analystModel = allModels.find((m) => m.uid === analystUid) ?? null;

    let aiStatus: ScanRecord['aiStatus'] = 'not_run';
    let aiNote: string | undefined;

    if (runAiAnalysis && newFindings.length > 0) {
      if (!analystModel) {
        aiStatus = 'not_run';
        aiNote = 'No local AI model connected or assigned. Showing confirmed static scanner evidence only.';
      } else {
        let anySucceeded = false;
        for (let i = 0; i < newFindings.length; i++) {
          const f = newFindings[i];
          const prompt = [
            `Analyze this confirmed static scanner finding and respond ONLY with JSON:`,
            `{"summary":"...","severity":"Critical|High|Medium|Low","risk_hypothesis":"...","exploitation_path":"...","remediation_steps":["..."],"confidence":"High|Medium|Low"}`,
            `Rule: ${f.ruleId} - ${f.title}`,
            `File: ${f.filename}:${f.lineNumber}`,
            `Evidence: ${f.evidenceSnippet}`,
          ].join('\n');
          const res = await executeInference(analystModel.uid, prompt, `Scan Analysis: ${f.ruleId}`);
          if (res.ok) {
            anySucceeded = true;
            newFindings[i] = {
              ...f,
              aiAnalysis: parseStructuredAiAnalysis(res.content, analystModel.id, analystModel.providerName),
            };
          }
        }
        aiStatus = anySucceeded ? 'completed' : 'failed';
        aiNote = anySucceeded
          ? `Static scan completed with structured hypotheses from ${analystModel.id}.`
          : `Local AI inference failed for ${analystModel.id}. Static scanner evidence was preserved.`;
      }
    }

    const scanRecord: ScanRecord = {
      id: scanId,
      targetId: target.id,
      targetName: target.name,
      scannedAt: timestamp,
      findingCount: newFindings.length,
      criticalCount: newFindings.filter((f) => f.severity === 'Critical').length,
      highCount: newFindings.filter((f) => f.severity === 'High').length,
      mediumCount: newFindings.filter((f) => f.severity === 'Medium').length,
      modelUsed: analystModel?.id ?? null,
      aiStatus,
      aiNote,
    };

    setFindings((prev) => [...newFindings, ...prev.filter((f) => f.targetId !== target.id)]);
    setScans((prev) => [scanRecord, ...prev].slice(0, 20));
    setLastScanNotice(
      aiNote ?? `Completed static scan on ${target.name}: ${newFindings.length} confirmed findings recorded.`
    );
    setIsScanning(false);
  };

  const handleRunSecondOpinion = async (findingId: string) => {
    const secondUid = assignments.second_opinion;
    const finding = findings.find((f) => f.id === findingId);
    const model = allModels.find((m) => m.uid === secondUid);
    if (!finding || !model) return;

    const prompt = [
      `Provide a concise second-opinion review of this security finding in JSON format:`,
      `{"summary":"...","severity":"Critical|High|Medium|Low","risk_hypothesis":"...","remediation_steps":["..."],"confidence":"High|Medium|Low"}`,
      `Finding: ${finding.title} (${finding.evidenceSnippet})`,
    ].join('\n');
    const res = await executeInference(model.uid, prompt, `Second Opinion: ${finding.ruleId}`);
    if (res.ok) {
      const parsed = parseStructuredAiAnalysis(res.content, model.id, model.providerName);
      setFindings((prev) =>
        prev.map((f) => (f.id === findingId ? { ...f, secondOpinion: parsed } : f))
      );
    }
  };

  const handleSaveSettings = (next: VulnAiSettings) => {
    setSettings(next);
    const updatedProviders = providers.map((p) => {
      if (p.kind === 'ollama') return { ...p, baseUrl: next.ollamaUrl };
      if (p.kind === 'magnitude') return { ...p, baseUrl: next.magnitudeUrl };
      return p;
    });
    setProviders(updatedProviders);
    void refreshAllProviders(next, updatedProviders);
  };

  const handleClearLocalData = () => {
    Object.values(STORAGE_KEYS).forEach((key) => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // ignore
      }
    });
    sessionApiKeysRef.current = {};
    setSettings(DEFAULT_SETTINGS);
    setCustomProviders([]);
    setProviders(buildInitialProviders(DEFAULT_SETTINGS, []));
    setFindings([]);
    setScans([]);
    setBenchmarks([]);
    setInferenceHistory([]);
    setSelectedModelUid(null);
    setAssignments({
      security_analyst: null,
      code_reviewer: null,
      report_writer: null,
      second_opinion: null,
    });
  };

  const handleAssignRole = (role: AssignmentRole, uid: string | null) => {
    setAssignments((prev) => ({ ...prev, [role]: uid }));
  };

  return (
    <div
      className={`min-h-screen bg-[#060908] text-[#D9F2E6] flex crt-grid ${
        settings.crtScanlines ? 'crt-scanlines crt-vignette' : ''
      }`}
    >
      <Sidebar
        activeSection={activeSection}
        onSelect={setActiveSection}
        companionState={companion.state}
        hfState={hfState}
        connectedProviderCount={connectedProviderCount}
        findingCount={findings.length}
        mode={mode}
        onModeChange={setMode}
        mobileOpen={mobileMenuOpen}
        onMobileClose={() => setMobileMenuOpen(false)}
        onMobileOpen={() => setMobileMenuOpen(true)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopHeader
          sectionLabel={SECTION_LABELS[activeSection]}
          activeModelName={selectedModel?.id ?? null}
          showControlCenterButton={activeSection !== 'ai-control-center'}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onOpenControlCenter={() => setActiveSection('ai-control-center')}
          onRefreshAll={() => void refreshAllProviders()}
          isRefreshing={isRefreshing}
        />

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1440px] w-full mx-auto">
          {activeSection === 'overview' ? (
            <OverviewView
              mode={mode}
              companion={companion}
              providers={providers}
              allModels={allModels}
              selectedModel={selectedModel}
              assignments={assignments}
              hfState={hfState}
              hfModels={hfModels}
              inferenceHistory={inferenceHistory}
              scans={scans}
              findings={findings}
              onNavigate={setActiveSection}
              onRefreshProviders={() => void refreshAllProviders()}
            />
          ) : null}

          {activeSection === 'ai-control-center' ? (
            <AiControlCenterView
              mode={mode}
              companion={companion}
              providers={providers}
              allModels={allModels}
              selectedModelUid={selectedModelUid}
              assignments={assignments}
              hfState={hfState}
              inferenceHistory={inferenceHistory}
              benchmarks={benchmarks}
              inferenceParams={settings.inferenceParams}
              onSelectModel={setSelectedModelUid}
              onAssignRole={handleAssignRole}
              onRefreshAll={() => void refreshAllProviders()}
              onTestProvider={(id) => void handleTestSingleProvider(id)}
              onRefreshMagnitudeModels={() => void handleRefreshMagnitudeModels()}
              onAddCustomProvider={handleAddCustomProvider}
              onRemoveCustomProvider={handleRemoveCustomProvider}
              onTestInference={(uid, prompt) => executeInference(uid, prompt)}
              onRunBenchmark={handleRunBenchmark}
              onUpdateInferenceParams={(params: InferenceParams) =>
                setSettings((prev) => ({ ...prev, inferenceParams: params }))
              }
              onOpenHuggingFace={() => setActiveSection('huggingface')}
              isTestingInference={isTestingInference}
              isBenchmarking={isBenchmarking}
              findings={findings}
              bridgeUrl={settings.companionUrl}
              projectId={selectedUploadedProject?.project_id}
              initialFindingId={selectedFindingForOpenCode ?? undefined}
            />
          ) : null}

          {activeSection === 'huggingface' ? (
            <HuggingFaceExplorerView
              mode={mode}
              hfState={hfState}
              models={hfModels}
              error={hfError}
              onSearch={(opts) => void queryHuggingFace(opts)}
            />
          ) : null}

          {activeSection === 'scanner' ? (
            <SecurityScannerView
              bridgeUrl={settings.companionUrl}
              allModels={allModels}
              selectedModelUid={selectedModelUid}
              assignments={assignments}
              findings={findings}
              scans={scans}
              onRunScan={handleRunScan}
              onRunSecondOpinion={handleRunSecondOpinion}
              onOpenControlCenter={() => setActiveSection('ai-control-center')}
              isScanning={isScanning}
              lastScanNotice={lastScanNotice}
              onProjectSelected={setSelectedUploadedProject}
            />
          ) : null}

          {activeSection === 'lab' ? (
            <VulnerabilityLabView
              onScanTarget={(targetId) => {
                setActiveSection('scanner');
                void handleRunScan(targetId, false);
              }}
            />
          ) : null}

          {activeSection === 'findings' ? (
            <FindingsView
              findings={findings}
              onUpdateStatus={(id, status) =>
                setFindings((prev) => prev.map((f) => (f.id === id ? { ...f, status } : f)))
              }
              onGoToScanner={() => setActiveSection('scanner')}
              onInvestigate={(findingId) => {
                setSelectedFindingForOpenCode(findingId);
                setActiveSection('ai-control-center');
              }}
            />
          ) : null}

          {activeSection === 'reports' ? (
            <ReportsView
              findings={findings}
              selectedModelLabel={
                selectedModel
                  ? `${selectedModel.id} (${selectedModel.providerName})`
                  : 'None connected (static scanner evidence only)'
              }
            />
          ) : null}

          {activeSection === 'settings' ? (
            <SettingsView
              settings={settings}
              onSaveSettings={handleSaveSettings}
              onClearLocalData={handleClearLocalData}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
