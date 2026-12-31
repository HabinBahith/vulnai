import type {
  HfModelDetail,
  HfModelSummary,
  LocalModel,
  ProviderKind,
  ProviderStatus,
  SystemMetrics,
} from '../types/vulnai';

export interface HfQueryOptions {
  search?: string;
  author?: string;
  pipelineTag?: string;
  filter?: string;
  sort?: 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
  limit?: number;
  ggufOnly?: boolean;
}

export interface HfListResponse {
  connected: boolean;
  source: string;
  fetchedAt?: string;
  count?: number;
  models: HfModelSummary[];
  error?: string;
}

export async function fetchHfModels(opts: HfQueryOptions = {}): Promise<HfListResponse> {
  const params = new URLSearchParams();
  if (opts.search?.trim()) params.set('search', opts.search.trim());
  if (opts.author?.trim()) params.set('author', opts.author.trim());
  if (opts.pipelineTag && opts.pipelineTag !== 'all') params.set('pipeline_tag', opts.pipelineTag);
  if (opts.filter?.trim()) params.set('filter', opts.filter.trim());
  if (opts.sort) params.set('sort', opts.sort);
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.ggufOnly) params.set('gguf', 'true');

  const resp = await fetch(`/api/huggingface/models?${params.toString()}`, {
    signal: AbortSignal.timeout(12000),
  });
  const data = (await resp.json()) as HfListResponse;
  if (!resp.ok) {
    return {
      connected: false,
      source: 'huggingface-hub-api',
      models: [],
      error: data.error ?? `HTTP ${resp.status}`,
    };
  }
  return data;
}

export async function fetchHfModelDetail(modelId: string): Promise<{
  connected: boolean;
  model?: HfModelDetail;
  error?: string;
}> {
  const safePath = modelId.split('/').map(encodeURIComponent).join('/');
  const resp = await fetch(`/api/huggingface/models/${safePath}`, {
    signal: AbortSignal.timeout(12000),
  });
  const data = (await resp.json()) as { connected?: boolean; model?: HfModelDetail; error?: string };
  if (!resp.ok || !data.model) {
    return { connected: false, error: data.error ?? `HTTP ${resp.status}` };
  }
  return { connected: true, model: data.model };
}

export interface CompanionHealthResponse {
  online: boolean;
  serviceName: string | null;
  systemMetrics: SystemMetrics;
  error: string | null;
}

export async function checkCompanionHealth(companionUrl: string): Promise<CompanionHealthResponse> {
  const base = companionUrl.trim().replace(/\/+$/, '');
  try {
    const resp = await fetch(`${base}/api/health`, {
      signal: AbortSignal.timeout(3500),
    });
    if (!resp.ok) {
      return {
        online: false,
        serviceName: null,
        systemMetrics: { ramUsedGb: null, ramTotalGb: null, ramPercent: null, vramUsedGb: null, vramTotalGb: null },
        error: `Companion returned HTTP ${resp.status}`,
      };
    }
    const data = (await resp.json()) as Record<string, unknown>;
    const rawSys = (data.system_metrics as Record<string, unknown> | undefined) ?? {};
    return {
      online: true,
      serviceName: typeof data.service === 'string' ? data.service : 'vulnai-local-companion',
      systemMetrics: {
        ramUsedGb: typeof rawSys.ram_used_gb === 'number' ? rawSys.ram_used_gb : null,
        ramTotalGb: typeof rawSys.ram_total_gb === 'number' ? rawSys.ram_total_gb : null,
        ramPercent: typeof rawSys.ram_percent === 'number' ? rawSys.ram_percent : null,
        vramUsedGb: typeof rawSys.vram_used_gb === 'number' ? rawSys.vram_used_gb : null,
        vramTotalGb: typeof rawSys.vram_total_gb === 'number' ? rawSys.vram_total_gb : null,
      },
      error: null,
    };
  } catch (err) {
    return {
      online: false,
      serviceName: null,
      systemMetrics: { ramUsedGb: null, ramTotalGb: null, ramPercent: null, vramUsedGb: null, vramTotalGb: null },
      error: err instanceof Error ? err.message : 'Unable to reach local companion service.',
    };
  }
}

function mapRawModels(
  providerId: string,
  providerName: string,
  providerKind: ProviderKind,
  endpoint: string,
  rawModels: unknown[]
): LocalModel[] {
  return rawModels
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && (m as Record<string, unknown>).id))
    .map((m) => {
      const id = String(m.id);
      const rawStatus = String(m.status ?? '').toLowerCase();
      const verifiedStates: LocalModel['verifiedStates'] = ['DISCOVERED'];
      if (providerKind === 'ollama' || rawStatus === 'downloaded') {
        verifiedStates.push('DOWNLOADED', 'INSTALLED');
      }
      if (rawStatus === 'loaded') {
        verifiedStates.push('LOADED');
      }
      return {
        uid: `${providerId}::${id}`,
        id,
        name: String(m.name ?? id),
        providerId,
        providerName,
        providerKind,
        endpoint,
        family: typeof m.family === 'string' ? m.family : null,
        parameterSize: typeof m.parameter_size === 'string' ? m.parameter_size : null,
        quantization: typeof m.quantization_level === 'string' ? m.quantization_level : null,
        format: typeof m.format === 'string' ? m.format : null,
        sizeBytes: typeof m.size_bytes === 'number' ? m.size_bytes : null,
        modifiedAt: typeof m.modified_at === 'string' ? m.modified_at : null,
        ownedBy: typeof m.owned_by === 'string' ? m.owned_by : null,
        verifiedStates,
      };
    });
}

export async function testProviderViaCompanion(
  companionUrl: string,
  provider: {
    id: string;
    kind: ProviderKind;
    displayName: string;
    baseUrl: string;
    apiKey?: string;
    modelId?: string;
  }
): Promise<Partial<ProviderStatus>> {
  const base = companionUrl.trim().replace(/\/+$/, '');
  try {
    const resp = await fetch(`${base}/api/providers/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider_type: provider.kind,
        base_url: provider.baseUrl,
        api_key: provider.apiKey || undefined,
        model_id: provider.modelId || undefined,
      }),
      signal: AbortSignal.timeout(9000),
    });

    if (!resp.ok) {
      return {
        state: 'error',
        models: [],
        latencyMs: null,
        lastCheckedAt: new Date().toISOString(),
        error: `Companion returned HTTP ${resp.status}`,
      };
    }

    const data = (await resp.json()) as Record<string, unknown>;
    const connected = data.connected === true;
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const models = mapRawModels(
      provider.id,
      provider.displayName,
      provider.kind,
      provider.baseUrl,
      rawModels
    );

    return {
      state: connected ? 'online' : 'offline',
      latencyMs: typeof data.latency_ms === 'number' ? data.latency_ms : null,
      models,
      lastCheckedAt: new Date().toISOString(),
      error: typeof data.error === 'string' ? data.error : null,
    };
  } catch (err) {
    return {
      state: 'offline',
      latencyMs: null,
      models: [],
      lastCheckedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'Connection failed.',
    };
  }
}

export async function runInferenceViaCompanion(
  companionUrl: string,
  payload: {
    providerKind: ProviderKind;
    baseUrl: string;
    modelId: string;
    apiKey?: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    temperature: number;
    maxTokens: number;
  }
): Promise<{
  ok: boolean;
  content: string;
  latencyMs: number | null;
  tokensPerSecond: number | null;
  error?: string;
}> {
  const base = companionUrl.trim().replace(/\/+$/, '');
  try {
    const resp = await fetch(`${base}/api/inference/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider_type: payload.providerKind,
        base_url: payload.baseUrl,
        model_id: payload.modelId,
        api_key: payload.apiKey || undefined,
        messages: payload.messages,
        temperature: payload.temperature,
        max_tokens: payload.maxTokens,
      }),
      signal: AbortSignal.timeout(65000),
    });

    const data = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok) {
      return {
        ok: false,
        content: '',
        latencyMs: null,
        tokensPerSecond: null,
        error: typeof data.detail === 'string' ? data.detail : `HTTP ${resp.status}`,
      };
    }

    return {
      ok: true,
      content: typeof data.content === 'string' ? data.content : '',
      latencyMs: typeof data.latency_ms === 'number' ? data.latency_ms : null,
      tokensPerSecond: typeof data.tokens_per_second === 'number' ? data.tokens_per_second : null,
    };
  } catch (err) {
    return {
      ok: false,
      content: '',
      latencyMs: null,
      tokensPerSecond: null,
      error: err instanceof Error ? err.message : 'Unable to reach companion service for inference.',
    };
  }
}

export function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJsonStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export const DEFAULT_MAGNITUDE_BRIDGE_URL = 'http://127.0.0.1:8765';
export const MAGNITUDE_TEST_PROMPT = 'Reply exactly: VULNAI connected successfully.';

export interface MagnitudeChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface MagnitudeHealthResult {
  connected: boolean;
  state: 'online' | 'offline' | 'error';
  latencyMs: number | null;
  service: string | null;
  version: string | null;
  gpu: string | null;
  backend: string | null;
  magnitudeState: string | null;
  error: string | null;
}

export interface MagnitudeModelsResult {
  connected: boolean;
  state: 'online' | 'offline' | 'error';
  latencyMs: number | null;
  models: LocalModel[];
  error: string | null;
}

export interface MagnitudeChatResult {
  ok: boolean;
  model: string;
  content: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  latencyMs: number | null;
  tokensPerSecond: number | null;
  error?: string;
}

export function classifyBridgeFetchError(err: unknown, bridgeUrl: string, contextLabel: string): {
  state: 'offline' | 'error';
  message: string;
} {
  if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return {
      state: 'error',
      message: `${contextLabel} timed out waiting for the local FastAPI bridge at ${bridgeUrl}.`,
    };
  }
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    const isHttpsOrigin =
      typeof window !== 'undefined' && window.location.protocol === 'https:';
    const baseHint = isHttpsOrigin
      ? `The browser could not reach ${bridgeUrl}. Confirm backend/magnitude_bridge.py is running on 127.0.0.1:8765, VULNAI_ALLOWED_ORIGINS includes ${window.location.origin}, and your browser allows HTTPS-to-localhost (Private Network Access).`
      : `Could not reach the local FastAPI bridge at ${bridgeUrl}. Start backend/magnitude_bridge.py on 127.0.0.1:8765 and verify VULNAI_ALLOWED_ORIGINS matches this page origin.`;
    return { state: 'offline', message: baseHint };
  }
  return {
    state: 'error',
    message: `${contextLabel} failed: ${raw}`,
  };
}

export function parseMagnitudeHealthPayload(payload: unknown): MagnitudeHealthResult {
  if (!payload || typeof payload !== 'object') {
    return {
      connected: false,
      state: 'error',
      latencyMs: null,
      service: null,
      version: null,
      gpu: null,
      backend: null,
      magnitudeState: null,
      error: 'Bridge returned invalid JSON for Magnitude health.',
    };
  }
  const d = payload as Record<string, unknown>;
  const connected = d.connected === true;
  const rawStatus = typeof d.status === 'string' ? d.status.toLowerCase() : '';
  const state: 'online' | 'offline' | 'error' = connected
    ? 'online'
    : rawStatus === 'offline'
      ? 'offline'
      : 'error';
  return {
    connected,
    state,
    latencyMs: typeof d.latency_ms === 'number' ? d.latency_ms : null,
    service: typeof d.service === 'string' ? d.service : null,
    version: typeof d.version === 'string' ? d.version : null,
    gpu: typeof d.gpu === 'string' ? d.gpu : null,
    backend: typeof d.backend === 'string' ? d.backend : null,
    magnitudeState: typeof d.state === 'string' ? d.state : null,
    error: typeof d.error === 'string' ? d.error : connected ? null : 'Magnitude is not ready.',
  };
}

export function parseMagnitudeModelsPayload(
  payload: unknown,
  endpoint: string,
  providerId = 'provider-magnitude',
  providerName = 'Magnitude'
): MagnitudeModelsResult {
  if (!payload || typeof payload !== 'object') {
    return {
      connected: false,
      state: 'error',
      latencyMs: null,
      models: [],
      error: 'Bridge returned invalid JSON for Magnitude models.',
    };
  }
  const d = payload as Record<string, unknown>;
  const connected = d.connected === true;
  const rawStatus = typeof d.status === 'string' ? d.status.toLowerCase() : '';
  const rawModels = Array.isArray(d.models) ? d.models : [];

  const models: LocalModel[] = rawModels
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string'))
    .map((item) => {
      const id = String(item.id);
      const ctxLen = typeof item.context_length === 'number' ? item.context_length : null;
      return {
        uid: `${providerId}::${id}`,
        id,
        name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id,
        providerId,
        providerName,
        providerKind: 'magnitude' as const,
        endpoint,
        ownedBy: typeof item.owned_by === 'string' ? item.owned_by : null,
        contextLength: ctxLen,
        verifiedStates: ['DISCOVERED'] as LocalModel['verifiedStates'],
      };
    });

  return {
    connected,
    state: connected ? 'online' : rawStatus === 'offline' ? 'offline' : 'error',
    latencyMs: typeof d.latency_ms === 'number' ? d.latency_ms : null,
    models,
    error:
      typeof d.error === 'string'
        ? d.error
        : connected && models.length === 0
          ? 'Magnitude responded, but returned no available models.'
          : null,
  };
}

export async function checkMagnitudeConnection(
  bridgeUrl = DEFAULT_MAGNITUDE_BRIDGE_URL
): Promise<MagnitudeHealthResult> {
  const base = bridgeUrl.trim().replace(/\/+$/, '');
  try {
    const resp = await fetch(`${base}/api/magnitude/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(6000),
    });
    let payload: unknown;
    try {
      payload = await resp.json();
    } catch {
      return {
        connected: false,
        state: 'error',
        latencyMs: null,
        service: null,
        version: null,
        gpu: null,
        backend: null,
        magnitudeState: null,
        error: `Bridge returned non-JSON response (HTTP ${resp.status}). Verify backend/magnitude_bridge.py is running on ${base}.`,
      };
    }
    if (!resp.ok && !(payload && typeof payload === 'object' && 'connected' in payload)) {
      return {
        connected: false,
        state: 'error',
        latencyMs: null,
        service: null,
        version: null,
        gpu: null,
        backend: null,
        magnitudeState: null,
        error: `Bridge health endpoint returned HTTP ${resp.status}.`,
      };
    }
    return parseMagnitudeHealthPayload(payload);
  } catch (err) {
    const info = classifyBridgeFetchError(err, base, 'Magnitude health check');
    return {
      connected: false,
      state: info.state,
      latencyMs: null,
      service: null,
      version: null,
      gpu: null,
      backend: null,
      magnitudeState: null,
      error: info.message,
    };
  }
}

export async function fetchMagnitudeModels(
  bridgeUrl = DEFAULT_MAGNITUDE_BRIDGE_URL,
  magnitudeEndpoint = 'http://127.0.0.1:10100'
): Promise<MagnitudeModelsResult> {
  const base = bridgeUrl.trim().replace(/\/+$/, '');
  try {
    const resp = await fetch(`${base}/api/magnitude/models`, {
      method: 'GET',
      signal: AbortSignal.timeout(12000),
    });
    let payload: unknown;
    try {
      payload = await resp.json();
    } catch {
      return {
        connected: false,
        state: 'error',
        latencyMs: null,
        models: [],
        error: `Bridge returned non-JSON response while fetching models (HTTP ${resp.status}).`,
      };
    }
    if (!resp.ok && !(payload && typeof payload === 'object' && 'models' in payload)) {
      return {
        connected: false,
        state: 'error',
        latencyMs: null,
        models: [],
        error: `Bridge models endpoint returned HTTP ${resp.status}.`,
      };
    }
    return parseMagnitudeModelsPayload(payload, magnitudeEndpoint);
  } catch (err) {
    const info = classifyBridgeFetchError(err, base, 'Fetching Magnitude models');
    return {
      connected: false,
      state: info.state,
      latencyMs: null,
      models: [],
      error: info.message,
    };
  }
}

export async function sendMagnitudeChat(
  modelId: string,
  messages: MagnitudeChatMessage[],
  options?: {
    bridgeUrl?: string;
    maxTokens?: number;
    temperature?: number;
  }
): Promise<MagnitudeChatResult> {
  const base = (options?.bridgeUrl ?? DEFAULT_MAGNITUDE_BRIDGE_URL).trim().replace(/\/+$/, '');
  const trimmedModel = modelId.trim();
  if (!trimmedModel) {
    return {
      ok: false,
      model: '',
      content: '',
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
      latencyMs: null,
      tokensPerSecond: null,
      error: 'No Magnitude model ID selected.',
    };
  }
  try {
    const resp = await fetch(`${base}/api/magnitude/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: trimmedModel,
        messages,
        max_tokens: options?.maxTokens ?? 512,
        temperature: options?.temperature ?? 0.2,
      }),
      signal: AbortSignal.timeout(125000),
    });
    let payload: unknown;
    try {
      payload = await resp.json();
    } catch {
      return {
        ok: false,
        model: trimmedModel,
        content: '',
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        latencyMs: null,
        tokensPerSecond: null,
        error: `Magnitude bridge returned invalid JSON (HTTP ${resp.status}).`,
      };
    }
    const d = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    if (!resp.ok || d.ok === false) {
      const detail =
        typeof d.detail === 'string'
          ? d.detail
          : typeof d.error === 'string'
            ? d.error
            : `Magnitude inference failed (HTTP ${resp.status}).`;
      return {
        ok: false,
        model: trimmedModel,
        content: '',
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        latencyMs: null,
        tokensPerSecond: null,
        error: detail,
      };
    }
    return {
      ok: true,
      model: typeof d.model === 'string' ? d.model : trimmedModel,
      content: typeof d.content === 'string' ? d.content : '',
      promptTokens: typeof d.prompt_tokens === 'number' ? d.prompt_tokens : null,
      completionTokens: typeof d.completion_tokens === 'number' ? d.completion_tokens : null,
      totalTokens: typeof d.total_tokens === 'number' ? d.total_tokens : null,
      latencyMs: typeof d.latency_ms === 'number' ? d.latency_ms : null,
      tokensPerSecond: typeof d.tokens_per_second === 'number' ? d.tokens_per_second : null,
    };
  } catch (err) {
    const info = classifyBridgeFetchError(err, base, 'Magnitude inference');
    return {
      ok: false,
      model: trimmedModel,
      content: '',
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
      latencyMs: null,
      tokensPerSecond: null,
      error: info.message,
    };
  }
}

export async function testMagnitudeInference(
  modelId: string,
  bridgeUrl = DEFAULT_MAGNITUDE_BRIDGE_URL
): Promise<MagnitudeChatResult> {
  return sendMagnitudeChat(
    modelId,
    [{ role: 'user', content: MAGNITUDE_TEST_PROMPT }],
    { bridgeUrl, maxTokens: 64, temperature: 0.0 }
  );
}
