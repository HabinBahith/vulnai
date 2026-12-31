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

export type ProviderKind = 'magnitude';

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
  magnitudeUrl: string;
  opencodeUrl: string;
  defaultMode: ExperienceMode;
  crtScanlines: boolean;
  inferenceParams: InferenceParams;
}

export interface OpenCodePermissionRequest {
  id: string;
  sessionId: string;
  action: string;
  resource: string;
  description: string;
  status: string;
  createdAt: string;
}

export interface OpenCodeSession {
  sessionId: string;
  projectId: string;
  workspaceMode: 'isolated_copy';
  title: string;
  createdAt: string;
  readOnlyDefault: boolean;
}

export interface OpenCodeStatus {
  url: string;
  state: ConnectionState;
  version: string | null;
  endpointChecked: string | null;
  agentReady: boolean;
  latencyMs: number | null;
  activeSessions: number;
  currentSession: OpenCodeSession | null;
  pendingPermissions: OpenCodePermissionRequest[];
  lastCheckedAt: string | null;
  error: string | null;
}

export interface OpenCodeInvestigation {
  sessionId: string;
  findingId: string;
  latencyMs: number | null;
  validatedJson: boolean;
  rootCause: string;
  exploitability: string;
  affectedFiles: string[];
  evidenceSummary: string;
  recommendedNextSteps: string[];
  rawResponse: string;
  investigatedAt: string;
}

export interface OpenCodePatchProposal {
  proposalId: string;
  sessionId: string;
  projectId: string;
  findingId: string;
  filePath: string;
  affectedFiles: string[];
  rootCause: string;
  explanation: string;
  sideEffects: string[];
  originalCode: string;
  proposedCode: string;
  unifiedDiff: string;
  status: 'pending_approval' | 'applied_unverified' | 'rolled_back' | 'verified_fixed' | 'still_present' | 'incomplete';
  applied: boolean;
  latencyMs: number | null;
  createdAt: string;
}

export interface PatchVerificationResult {
  proposalId: string;
  verificationStatus: 'verified_fixed' | 'still_present' | 'incomplete';
  summary: string;
  verifiedAt: string;
  scannersExecuted: string[];
  remainingFindingCount: number;
}

export type VulnerabilityCategory = 'source_code' | 'secret' | 'dependency' | 'configuration';
export type ScannerId = 'vulnai-static' | 'semgrep' | 'gitleaks' | 'trivy' | 'bandit';

export interface ScannerAvailability {
  id: ScannerId;
  name: string;
  purpose: string;
  available: boolean;
  version: string | null;
  detail: string;
}

export interface ScannerExecutionResult {
  id: ScannerId;
  name: string;
  status: 'executed' | 'unavailable' | 'failed' | 'skipped';
  findingCount: number;
  durationMs: number | null;
  message: string;
}

export interface ProjectFileEntry {
  path: string;
  sizeBytes: number;
  language: string;
  isManifest: boolean;
  isConfig: boolean;
}

export interface UploadedProject {
  id: string;
  name: string;
  originalFileName: string;
  uploadedAt: string;
  totalSizeBytes: number;
  fileCount: number;
  skippedExcluded: number;
  skippedUnsafe: Array<{ entry: string; reason: string }>;
  languages: Array<{ name: string; files: number; percentage: number }>;
  manifests: string[];
  configFiles: string[];
  files: ProjectFileEntry[];
  isDemoSample: boolean;
}

export interface ProjectAiReview {
  summary: string;
  whyItMatters: string;
  isLikelyFalsePositive: boolean;
  falsePositiveReason?: string;
  remediationSteps: string[];
  suggestedSecureCode?: string;
  confidence: 'High' | 'Medium' | 'Low';
  validatedJson: boolean;
  analyzedByModel: string;
  analyzedByProvider: string;
  analyzedAt: string;
  rawResponse?: string;
}

export interface ProjectFindingRecord {
  id: string;
  projectId: string;
  ruleId: string;
  title: string;
  category: VulnerabilityCategory;
  severity: SeverityLevel;
  filePath: string;
  lineNumber: number;
  endLineNumber?: number;
  evidenceSnippet: string;
  scanner: ScannerId;
  scannerLabel: string;
  confidence: 'High' | 'Medium' | 'Low';
  verificationStatus: 'confirmed_scanner' | 'needs_review' | 'false_positive' | 'resolved';
  description: string;
  whyItMatters: string;
  recommendedFix: string;
  suggestedCode: string;
  isRedacted?: boolean;
  detectedAt: string;
  aiReview?: ProjectAiReview;
  opencodeInvestigation?: OpenCodeInvestigation;
  patchProposal?: OpenCodePatchProposal;
  verificationResult?: PatchVerificationResult;
}

export interface ProjectScanResult {
  projectId: string;
  scannedAt: string;
  complete: boolean;
  filesAnalyzed: number;
  scanners: ScannerExecutionResult[];
  findings: ProjectFindingRecord[];
  severityCounts: Record<SeverityLevel, number>;
  categoryCounts: Record<VulnerabilityCategory, number>;
}

