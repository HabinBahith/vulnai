export type NavSection =
  | 'overview'
  | 'ai-control-center'
  | 'huggingface'
  | 'scanner'
  | 'lab'
  | 'findings'
  | 'reports'
  | 'settings';

export type ExperienceMode = 'simple' | 'advanced';

export type ProviderKind = 'ollama' | 'magnitude' | 'custom';

export type ModelState =
  | 'DISCOVERED'
  | 'DOWNLOADED'
  | 'INSTALLED'
  | 'LOADED'
  | 'SELECTED';

export type ConnectionState = 'online' | 'offline' | 'checking' | 'error';

export type AssignmentRole =
  | 'security_analyst'
  | 'code_reviewer'
  | 'report_writer'
  | 'second_opinion';

export interface LocalModel {
  uid: string;
  id: string;
  name: string;
  providerId: string;
  providerName: string;
  providerKind: ProviderKind;
  endpoint: string;
  family?: string | null;
  parameterSize?: string | null;
  quantization?: string | null;
  format?: string | null;
  sizeBytes?: number | null;
  modifiedAt?: string | null;
  ownedBy?: string | null;
  contextLength?: number | null;
  verifiedStates: ModelState[];
  lastTestResult?: {
    ok: boolean;
    latencyMs: number | null;
    tokensPerSecond: number | null;
    checkedAt: string;
    message: string;
  };
}

export interface CustomProviderConfig {
  id: string;
  displayName: string;
  baseUrl: string;
  apiKey?: string;
  modelId: string;
  createdAt: string;
}

export interface ProviderStatus {
  id: string;
  kind: ProviderKind;
  displayName: string;
  associatedClient?: string;
  baseUrl: string;
  state: ConnectionState;
  latencyMs: number | null;
  models: LocalModel[];
  lastCheckedAt: string | null;
  error: string | null;
  supportsDownload: boolean;
  managementNote?: string;
  isCustom?: boolean;
  manualModelId?: string;
  magnitudeHealth?: {
    service: string | null;
    version: string | null;
    gpu: string | null;
    backend: string | null;
    state: string | null;
  } | null;
}

export interface SystemMetrics {
  ramUsedGb: number | null;
  ramTotalGb: number | null;
  ramPercent: number | null;
  vramUsedGb: number | null;
  vramTotalGb: number | null;
}

export interface CompanionStatus {
  url: string;
  state: ConnectionState;
  checkedAt: string | null;
  error: string | null;
  serviceName: string | null;
  systemMetrics: SystemMetrics;
}

export interface HfModelSummary {
  id: string;
  name: string;
  author: string;
  pipelineTag: string | null;
  libraryName: string | null;
  architecture: string | null;
  parameterCount: string | null;
  safetensorsTotal: number | null;
  downloads: number;
  likes: number;
  lastModified: string | null;
  createdAt: string | null;
  license: string | null;
  gated: boolean;
  gatedMode: string;
  private: boolean;
  tags: string[];
  formats: string[];
  isGguf: boolean;
  sampleGgufFiles: string[];
  compatibleRuntimes: string[];
  isCodeFocused: boolean;
  isSecurityFocused: boolean;
  url: string;
}

export interface HfModelDetail extends HfModelSummary {
  fileCount: number;
  ggufFiles: Array<{ filename: string; size: number | null }>;
  topFiles: Array<{ filename: string; size: number | null }>;
  config: Record<string, unknown> | null;
  sha: string | null;
}

export interface BenchmarkRun {
  id: string;
  modelUid: string;
  modelId: string;
  providerName: string;
  executedAt: string;
  samplesTested: number;
  detectionAccuracyPct: number | null;
  falsePositiveRatePct: number | null;
  jsonReliabilityPct: number | null;
  codeUnderstandingScore: number | null;
  avgResponseMs: number | null;
  ramUsedGb: number | null;
  vramUsedGb: number | null;
  notes: string;
}

export interface InferenceEvent {
  id: string;
  timestamp: string;
  providerName: string;
  providerKind: ProviderKind;
  modelId: string;
  purpose: string;
  ok: boolean;
  latencyMs: number | null;
  tokensPerSecond: number | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  responsePreview: string;
  error?: string;
}

export interface AiAssignments {
  security_analyst: string | null;
  code_reviewer: string | null;
  report_writer: string | null;
  second_opinion: string | null;
}

export interface InferenceParams {
  temperature: number;
  maxTokens: number;
}

export interface LabTarget {
  id: string;
  name: string;
  filename: string;
  language: string;
  category: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  description: string;
  expectedIssueCount: number;
  code: string;
}

export type SeverityLevel = 'Critical' | 'High' | 'Medium' | 'Low' | 'Info';

export interface StructuredAiAnalysis {
  summary: string;
  severityAssessment: SeverityLevel;
  riskHypothesis: string;
  exploitationPath: string;
  remediationSteps: string[];
  confidence: 'High' | 'Medium' | 'Low';
  rawResponse?: string;
  validatedJson: boolean;
  analyzedByModel: string;
  analyzedByProvider: string;
  analyzedAt: string;
}

export interface FindingRecord {
  id: string;
  scanId: string;
  targetId: string;
  targetName: string;
  filename: string;
  ruleId: string;
  title: string;
  category: string;
  severity: SeverityLevel;
  lineNumber: number;
  evidenceSnippet: string;
  explanation: string;
  recommendedFix: string;
  source: 'scanner';
  status: 'open' | 'reviewing' | 'resolved' | 'false_positive';
  detectedAt: string;
  aiAnalysis?: StructuredAiAnalysis;
  secondOpinion?: StructuredAiAnalysis;
}

export interface ScanRecord {
  id: string;
  targetId: string;
  targetName: string;
  scannedAt: string;
  findingCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  modelUsed: string | null;
  aiStatus: 'not_run' | 'completed' | 'failed';
  aiNote?: string;
}

export interface VulnAiSettings {
  companionUrl: string;
  ollamaUrl: string;
  magnitudeUrl: string;
  defaultMode: ExperienceMode;
  crtScanlines: boolean;
  inferenceParams: InferenceParams;
}

export interface UploadedProjectFile {
  path: string;
  size: number;
  language: string | null;
}

export interface UploadedProject {
  project_id: string;
  name: string;
  directory: string;
  file_count: number;
  total_size: number;
  files: UploadedProjectFile[];
  languages: string[];
  manifests: string[];
  configs: string[];
}
