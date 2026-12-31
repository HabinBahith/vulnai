import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileCode2,
  FolderTree,
  GitCompare,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Upload,
  Wrench,
} from 'lucide-react';
import { fetchProjectFileContent } from '../services/api';
import type {
  AiAssignments,
  ExperienceMode,
  LocalModel,
  OpenCodePermissionRequest,
  OpenCodeStatus,
  ProjectFindingRecord,
  ProjectScanResult,
  ScannerAvailability,
  SeverityLevel,
  UploadedProject,
  VulnerabilityCategory,
} from '../types/vulnai';
import { formatBytes } from '../utils/scanner';
import { renderHighlightedLine } from '../utils/syntaxHighlight';
import { ConnectionStatusText, SectionHeader, SeverityText } from './StatusBadge';

interface ProjectScannerViewProps {
  mode: ExperienceMode;
  allModels: LocalModel[];
  selectedModelUid: string | null;
  assignments: AiAssignments;
  openCode: OpenCodeStatus;
  scannerAvailability: ScannerAvailability[];
  uploadedProject: UploadedProject | null;
  projectScan: ProjectScanResult | null;
  findings: ProjectFindingRecord[];
  isUploading: boolean;
  uploadProgress: number;
  uploadError: string | null;
  isScanning: boolean;
  aiBusyFindingId: string | null;
  opencodeBusyFindingId: string | null;
  opencodeError: string | null;
  activityLog: string[];
  onUploadFiles: (files: File[], projectName?: string, isDemo?: boolean) => Promise<void>;
  onLoadDemoProject: () => Promise<void>;
  onScanProject: (runAiOnTopFindings: boolean) => Promise<void>;
  onDeleteProject: () => Promise<void>;
  onAiReviewFinding: (findingId: string, fileSnippet: string) => Promise<void>;
  onInvestigateWithOpenCode: (findingId: string, fileSnippet: string) => Promise<void>;
  onGenerateFixWithOpenCode: (findingId: string, fileSnippet: string) => Promise<void>;
  onApplyPatch: (findingId: string, proposalId: string) => Promise<void>;
  onRollbackPatch: (findingId: string, proposalId: string) => Promise<void>;
  onVerifyPatch: (findingId: string, proposalId: string) => Promise<void>;
  onRespondPermission: (requestId: string, sessionId: string, decision: 'allow' | 'deny') => void;
  onUpdateFindingStatus: (
    findingId: string,
    status: ProjectFindingRecord['verificationStatus']
  ) => void;
  onRefreshScanners: () => void;
  onOpenAiModels: () => void;
  onGoToReports: () => void;
}

const CATEGORY_LABELS: Record<VulnerabilityCategory, string> = {
  source_code: 'Source Code',
  secret: 'Secret',
  dependency: 'Dependency',
  configuration: 'Config',
};

const ACCEPTED_TYPES =
  '.zip,.py,.js,.jsx,.ts,.tsx,.mjs,.cjs,.java,.kt,.c,.h,.cpp,.cc,.hpp,.php,.go,.rs,.html,.htm,.css,.scss,.sql,.sh,.yml,.yaml,.json,.toml,.xml,.tf,.tfvars,.ini,.cfg,.conf,.env,.txt,.md,.gradle';

export function ProjectScannerView({
  mode,
  allModels,
  selectedModelUid,
  assignments,
  openCode,
  scannerAvailability,
  uploadedProject,
  projectScan,
  findings,
  isUploading,
  uploadProgress,
  uploadError,
  isScanning,
  aiBusyFindingId,
  opencodeBusyFindingId,
  opencodeError,
  activityLog,
  onUploadFiles,
  onLoadDemoProject,
  onScanProject,
  onDeleteProject,
  onAiReviewFinding,
  onInvestigateWithOpenCode,
  onGenerateFixWithOpenCode,
  onApplyPatch,
  onRollbackPatch,
  onVerifyPatch,
  onRespondPermission,
  onUpdateFindingStatus,
  onRefreshScanners,
  onOpenAiModels,
  onGoToReports,
}: ProjectScannerViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [runAiAfterScan, setRunAiAfterScan] = useState(false);
  const [showFileTree, setShowFileTree] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | SeverityLevel>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | VulnerabilityCategory>('all');

  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'code' | 'ai' | 'opencode' | 'fix'>('code');
  const [fileContentCache, setFileContentCache] = useState<Record<string, { content: string; redacted: boolean }>>({});
  const [loadingFile, setLoadingFile] = useState(false);
  const [patchApprovedCheck, setPatchApprovedCheck] = useState<Record<string, boolean>>({});

  const analystUid = assignments.security_analyst ?? selectedModelUid;
  const analystModel = allModels.find((m) => m.uid === analystUid) ?? null;

  useEffect(() => {
    if (findings.length > 0 && !findings.some((f) => f.id === selectedFindingId)) {
      setSelectedFindingId(findings[0].id);
      setDetailTab('code');
    } else if (findings.length === 0) {
      setSelectedFindingId(null);
    }
  }, [findings, selectedFindingId]);

  const selectedFinding = useMemo(
    () => findings.find((f) => f.id === selectedFindingId) ?? null,
    [findings, selectedFindingId]
  );

  useEffect(() => {
    setFileContentCache({});
  }, [uploadedProject?.id]);

  useEffect(() => {
    if (!uploadedProject || !selectedFinding) return;
    const key = selectedFinding.filePath;
    if (fileContentCache[key]) return;
    let cancelled = false;
    setLoadingFile(true);
    void fetchProjectFileContent(uploadedProject.id, key).then((res) => {
      if (cancelled) return;
      setLoadingFile(false);
      if (res.ok && typeof res.content === 'string') {
        setFileContentCache((prev) => ({
          ...prev,
          [key]: { content: res.content ?? '', redacted: Boolean(res.redacted) },
        }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [uploadedProject, selectedFinding, fileContentCache]);

  const filteredFindings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return findings.filter((f) => {
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.filePath.toLowerCase().includes(q) ||
        f.ruleId.toLowerCase().includes(q) ||
        f.scannerLabel.toLowerCase().includes(q)
      );
    });
  }, [findings, searchQuery, severityFilter, categoryFilter]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0) {
      void onUploadFiles(dropped);
    }
  };

  const handleBrowseChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    if (picked.length > 0) {
      void onUploadFiles(picked);
    }
    e.target.value = '';
  };

  const buildBoundedSnippet = (finding: ProjectFindingRecord): string => {
    const cached = fileContentCache[finding.filePath]?.content;
    if (!cached) return finding.evidenceSnippet;
    const lines = cached.split('\n');
    const start = Math.max(0, finding.lineNumber - 10);
    const end = Math.min(lines.length, finding.lineNumber + 12);
    return lines
      .slice(start, end)
      .map((line, i) => `${start + i + 1}: ${line}`)
      .join('\n');
  };

  const activeFileData = selectedFinding ? fileContentCache[selectedFinding.filePath] : null;
  const activeCodeLines = useMemo(() => {
    if (!activeFileData) return [];
    return activeFileData.content.split('\n');
  }, [activeFileData]);

  const severityCounts = projectScan?.severityCounts ?? {
    Critical: 0,
    High: 0,
    Medium: 0,
    Low: 0,
    Info: 0,
  };
  const executedCount = projectScan
    ? projectScan.scanners.filter((s) => s.status === 'executed').length
    : 0;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Project Scanner"
        description="Static vulnerability analysis across source code, secrets, dependencies, and configs — paired with Magnitude analysis and optional OpenCode investigation and patch review."
        actions={
          <>
            <button
              type="button"
              onClick={onOpenAiModels}
              className="px-3.5 py-2 border border-[#1A2E27] bg-[#0B110F] font-mono text-xs text-[#29E3F5] hover:border-[#29E3F5] whitespace-nowrap"
            >
              {analystModel ? `AI: ${analystModel.name}` : 'Configure AI Models'}
            </button>
            {projectScan ? (
              <button
                type="button"
                onClick={onGoToReports}
                className="px-3.5 py-2 border border-[#34F5A5]/50 bg-[#34F5A5]/10 font-mono text-xs text-[#34F5A5] hover:bg-[#34F5A5]/20 whitespace-nowrap"
              >
                Open Report
              </button>
            ) : null}
          </>
        }
      />

      {/* Upload Dropzone */}
      {!uploadedProject ? (
        <section className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`border-2 border-dashed p-8 sm:p-12 text-center transition-colors ${
              isDragging
                ? 'border-[#34F5A5] bg-[#0C1D17]'
                : 'border-[#274A3E] bg-[#0B110F] hover:border-[#34F5A5]/70'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_TYPES}
              onChange={handleBrowseChange}
              className="hidden"
              aria-label="Upload software project files or ZIP archive"
            />
            <div className="mx-auto flex h-12 w-12 items-center justify-center border border-[#34F5A5]/50 bg-[#34F5A5]/10 text-[#34F5A5]">
              <Upload className="h-6 w-6" />
            </div>
            <h3 className="mt-4 font-display text-xl sm:text-2xl font-bold tracking-wide text-[#D9F2E6]">
              UPLOAD YOUR SOFTWARE PROJECT
            </h3>
            <p className="mt-2 text-sm text-[#84A899] max-w-xl mx-auto">
              Let VULNAI inspect your code, dependencies and configurations for security vulnerabilities.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold hover:bg-[#57F8B6] disabled:opacity-60 transition-colors"
              >
                <Upload className="h-4 w-4" />
                {isUploading ? `Uploading ${uploadProgress}%...` : 'Browse Files or ZIP'}
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => void onLoadDemoProject()}
                className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#29E3F5]/60 bg-[#081518] text-[#29E3F5] font-mono text-xs hover:bg-[#29E3F5]/15 disabled:opacity-60 transition-colors"
              >
                <Sparkles className="h-4 w-4" />
                Load Demo Vulnerable Project
              </button>
              <a
                href="/api/projects/demo-zip"
                download="demo-shop-api.zip"
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 border border-[#1A2E27] bg-[#060908] text-[#84A899] font-mono text-xs hover:text-[#D9F2E6] hover:border-[#274A3E]"
              >
                <Download className="h-3.5 w-3.5" />
                Sample .zip
              </a>
            </div>

            {isUploading ? (
              <div className="mt-5 max-w-md mx-auto space-y-1.5">
                <div className="h-2 w-full bg-[#060908] border border-[#1A2E27]">
                  <div className="h-full bg-[#34F5A5] transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
                <div className="font-mono text-[11px] text-[#34F5A5] tabular-nums">
                  Extracting safely into temporary workspace · {uploadProgress}%
                </div>
              </div>
            ) : null}

            {uploadError ? (
              <div className="mt-5 max-w-xl mx-auto border border-[#FF5470]/50 bg-[#1B0B10] px-4 py-2.5 font-mono text-xs text-[#FF5470]">
                {uploadError}
              </div>
            ) : null}

            <div className="mt-6 font-mono text-[11px] text-[#84A899] space-y-1">
              <div>
                Supported: ZIP archives · Python · Java · JS/TS · C/C++ · PHP · Go · Rust · HTML/CSS · Docker · Configs & Manifests
              </div>
              <div>
                Max 50 MB / 1,500 files · Auto-skips node_modules, .git, .venv, dist, build · Static analysis only
              </div>
            </div>
          </div>
        </section>
      ) : (
        /* Uploaded Project Summary Card */
        <section className="border border-[#1A2E27] bg-[#0B110F] p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-[#1A2E27] pb-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                <span className="text-[#34F5A5] uppercase tracking-wider">Uploaded Workspace</span>
                {uploadedProject.isDemoSample ? (
                  <span className="px-2 py-0.5 border border-[#F5B041]/60 bg-[#F5B041]/10 text-[#F5B041]">
                    DEMO SAMPLE
                  </span>
                ) : null}
                <span className="text-[#84A899]">· {uploadedProject.originalFileName}</span>
              </div>
              <h3 className="font-display text-xl font-semibold text-[#D9F2E6] truncate">
                {uploadedProject.name}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isScanning}
                onClick={() => void onScanProject(runAiAfterScan)}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold hover:bg-[#57F8B6] disabled:opacity-60 transition-colors"
              >
                <Play className="h-3.5 w-3.5" />
                {isScanning ? 'Analyzing...' : projectScan ? 'RE-ANALYZE PROJECT' : 'ANALYZE PROJECT'}
              </button>
              <button
                type="button"
                onClick={() => void onDeleteProject()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 border border-[#FF5470]/40 bg-[#060908] font-mono text-xs text-[#FF5470] hover:bg-[#1B0B10] transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Project
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
            <div className="border border-[#1A2E27] bg-[#060908] p-3">
              <div className="text-[#84A899]">Analyzable Files</div>
              <div className="mt-1 text-lg text-[#D9F2E6] tabular-nums">{uploadedProject.fileCount}</div>
            </div>
            <div className="border border-[#1A2E27] bg-[#060908] p-3">
              <div className="text-[#84A899]">Project Size</div>
              <div className="mt-1 text-lg text-[#D9F2E6] tabular-nums">
                {formatBytes(uploadedProject.totalSizeBytes)}
              </div>
            </div>
            <div className="border border-[#1A2E27] bg-[#060908] p-3">
              <div className="text-[#84A899]">Manifests</div>
              <div className="mt-1 text-lg text-[#29E3F5] tabular-nums">
                {uploadedProject.manifests.length}
              </div>
            </div>
            <div className="border border-[#1A2E27] bg-[#060908] p-3">
              <div className="text-[#84A899]">Config Files</div>
              <div className="mt-1 text-lg text-[#F5B041] tabular-nums">
                {uploadedProject.configFiles.length}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="space-y-2">
              <div className="font-mono text-[11px] text-[#84A899] uppercase tracking-wider">
                Detected Languages
              </div>
              {uploadedProject.languages.length === 0 ? (
                <div className="text-xs text-[#84A899]">No recognized source languages.</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {uploadedProject.languages.map((lang) => (
                    <span
                      key={lang.name}
                      className="font-mono text-[11px] px-2.5 py-1 border border-[#1A2E27] bg-[#060908] text-[#D9F2E6]"
                    >
                      {lang.name} · {lang.files} ({lang.percentage}%)
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="font-mono text-[11px] text-[#84A899] uppercase tracking-wider">
                Dependency Manifests
              </div>
              {uploadedProject.manifests.length === 0 ? (
                <div className="text-xs text-[#84A899]">None detected.</div>
              ) : (
                <ul className="space-y-1 font-mono text-xs text-[#29E3F5]">
                  {uploadedProject.manifests.slice(0, 6).map((m) => (
                    <li key={m} className="truncate">{m}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2">
              <div className="font-mono text-[11px] text-[#84A899] uppercase tracking-wider">
                Configuration Files
              </div>
              {uploadedProject.configFiles.length === 0 ? (
                <div className="text-xs text-[#84A899]">None detected.</div>
              ) : (
                <ul className="space-y-1 font-mono text-xs text-[#F5B041]">
                  {uploadedProject.configFiles.slice(0, 6).map((c) => (
                    <li key={c} className="truncate">{c}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1A2E27]">
            <label className="inline-flex items-center gap-2 font-mono text-xs text-[#D9F2E6] cursor-pointer">
              <input
                type="checkbox"
                checked={runAiAfterScan}
                onChange={(e) => setRunAiAfterScan(e.target.checked)}
                className="accent-[#34F5A5]"
              />
              {analystModel
                ? `Run Magnitude AI review on top findings with ${analystModel.name}`
                : 'Enable Magnitude review after scan (connect Magnitude in AI Models first)'}
            </label>

            <button
              type="button"
              onClick={() => setShowFileTree((v) => !v)}
              className="inline-flex items-center gap-1.5 font-mono text-xs text-[#29E3F5] hover:underline"
            >
              <FolderTree className="h-3.5 w-3.5" />
              {showFileTree ? 'Hide' : 'Show'} Project Structure ({uploadedProject.fileCount})
              {showFileTree ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>

          {showFileTree ? (
            <div className="border border-[#1A2E27] bg-[#060908] p-3 max-h-56 overflow-y-auto font-mono text-xs space-y-1">
              {uploadedProject.files.slice(0, 200).map((file) => (
                <div key={file.path} className="flex items-center justify-between gap-4 py-0.5">
                  <span className="text-[#D9F2E6] truncate">{file.path}</span>
                  <span className="text-[#84A899] shrink-0">
                    {file.language} · {formatBytes(file.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      )}

      {/* Pending OpenCode Permissions Banner (Never silently approved) */}
      {openCode.pendingPermissions.length > 0 ? (
        <section className="border border-[#F5B041]/60 bg-[#171207] p-4 space-y-2.5">
          <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#F5B041]">
            <ShieldAlert className="h-4 w-4" />
            OpenCode requests explicit permission before proceeding:
          </div>
          {openCode.pendingPermissions.map((perm: OpenCodePermissionRequest) => (
            <div key={perm.id} className="flex flex-wrap items-center justify-between gap-3 font-mono text-xs bg-[#0B110F] border border-[#F5B041]/30 p-3">
              <div className="text-[#D9F2E6]">
                {perm.action} {perm.resource ? `· ${perm.resource}` : ''} — <span className="text-[#84A899]">{perm.description}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onRespondPermission(perm.id, perm.sessionId, 'allow')}
                  className="px-3 py-1 bg-[#34F5A5] text-[#04100B] font-bold text-[11px]"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => onRespondPermission(perm.id, perm.sessionId, 'deny')}
                  className="px-3 py-1 border border-[#FF5470]/60 text-[#FF5470] text-[11px]"
                >
                  Deny
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {/* Modular Scanner Engine Status (Expanded details in Advanced mode) */}
      <section className="border border-[#1A2E27] bg-[#0B110F] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="font-mono text-xs text-[#D9F2E6] uppercase tracking-wider">
            Security Scanner Adapters
          </div>
          <button
            type="button"
            onClick={onRefreshScanners}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-[#29E3F5] hover:underline"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh Tools
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
          {(scannerAvailability.length > 0
            ? scannerAvailability
            : [
                { id: 'vulnai-static' as const, name: 'VULNAI Static Rules', purpose: 'Built-in multi-category rules', available: true, version: '1.0', detail: 'Ready' },
                { id: 'semgrep' as const, name: 'Semgrep', purpose: 'Source code', available: false, version: null, detail: 'Checking...' },
                { id: 'gitleaks' as const, name: 'Gitleaks', purpose: 'Secrets', available: false, version: null, detail: 'Checking...' },
                { id: 'trivy' as const, name: 'Trivy', purpose: 'Deps & Config', available: false, version: null, detail: 'Checking...' },
                { id: 'bandit' as const, name: 'Bandit', purpose: 'Python', available: false, version: null, detail: 'Checking...' },
              ]
          ).map((sc) => {
            const runInfo = projectScan?.scanners.find((r) => r.id === sc.id);
            const stateLabel = runInfo
              ? runInfo.status.toUpperCase()
              : sc.available
                ? 'READY'
                : 'UNAVAILABLE';
            const connState = runInfo
              ? runInfo.status === 'executed'
                ? 'online'
                : runInfo.status === 'failed'
                  ? 'error'
                  : 'offline'
              : sc.available
                ? 'online'
                : 'offline';
            return (
              <div key={sc.id} className="border border-[#1A2E27] bg-[#060908] p-3 space-y-1">
                <div className="font-mono text-xs font-medium text-[#D9F2E6] truncate">
                  {sc.name}
                </div>
                <ConnectionStatusText state={connState} labelOverride={stateLabel} />
                <div className="font-mono text-[10px] text-[#84A899] truncate">
                  {runInfo
                    ? `${runInfo.findingCount} findings${mode === 'advanced' && runInfo.durationMs !== null ? ` · ${runInfo.durationMs}ms` : ''}`
                    : sc.available
                      ? sc.version ?? sc.purpose
                      : 'Not installed here'}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Terminal Activity Log (visible in Advanced mode or during active scans) */}
      {activityLog.length > 0 && (mode === 'advanced' || isScanning) ? (
        <section className="border border-[#1A2E27] bg-[#050807] p-3.5 font-mono text-[11px] space-y-1 max-h-36 overflow-y-auto">
          {activityLog.slice(0, 8).map((line, i) => (
            <div key={`${line}-${i}`} className="text-[#34F5A5]/90">
              &gt; {line}
            </div>
          ))}
        </section>
      ) : null}

      {/* Results Dashboard */}
      {projectScan ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 border border-[#1A2E27] bg-[#0B110F] divide-y sm:divide-y-0 sm:divide-x divide-[#1A2E27] font-mono">
            {[
              { label: 'Files', value: projectScan.filesAnalyzed, color: 'text-[#D9F2E6]' },
              { label: 'Scanners', value: executedCount, color: 'text-[#29E3F5]' },
              { label: 'Total', value: findings.length, color: 'text-[#D9F2E6]' },
              { label: 'Critical', value: severityCounts.Critical, color: 'text-[#FF5470]' },
              { label: 'High', value: severityCounts.High, color: 'text-[#F5B041]' },
              { label: 'Medium', value: severityCounts.Medium, color: 'text-[#29E3F5]' },
              { label: 'Low', value: severityCounts.Low, color: 'text-[#34F5A5]' },
              { label: 'Info', value: severityCounts.Info, color: 'text-[#84A899]' },
            ].map((stat) => (
              <div key={stat.label} className="p-3 text-center">
                <div className="text-[10px] uppercase tracking-wider text-[#84A899]">{stat.label}</div>
                <div className={`mt-1 text-xl font-semibold tabular-nums ${stat.color}`}>{stat.value}</div>
              </div>
            ))}
          </div>

          {!projectScan.complete ? (
            <div className="flex items-center gap-2 border border-[#F5B041]/50 bg-[#1B1406] px-4 py-2.5 font-mono text-xs text-[#F5B041]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>One or more scanner adapters failed during execution. Check scanner statuses above — results may be incomplete.</span>
            </div>
          ) : null}

          {/* Findings Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by vulnerability, file path, rule, or scanner..."
              className="sm:col-span-6 bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6] placeholder:text-[#5C7A6E]"
            />
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as 'all' | SeverityLevel)}
              className="sm:col-span-3 bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
            >
              <option value="all">All Severities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
              <option value="Info">Info</option>
            </select>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | VulnerabilityCategory)}
              className="sm:col-span-3 bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
            >
              <option value="all">All Categories</option>
              <option value="source_code">Source Code</option>
              <option value="secret">Secrets (Redacted)</option>
              <option value="dependency">Dependencies</option>
              <option value="configuration">Configuration</option>
            </select>
          </div>

          {filteredFindings.length === 0 ? (
            <div className="border border-[#1A2E27] bg-[#0B110F] p-8 text-center space-y-2">
              <ShieldCheck className="mx-auto h-7 w-7 text-[#34F5A5]" />
              <div className="font-display text-base font-semibold text-[#D9F2E6]">
                {findings.length === 0
                  ? 'No vulnerabilities flagged by executed scanners'
                  : 'No findings match your current filters'}
              </div>
              <p className="text-xs text-[#84A899]">
                Note: unavailable CLI scanners (Semgrep, Gitleaks, Trivy, Bandit) were not executed here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Findings List */}
              <div className="xl:col-span-5 border border-[#1A2E27] bg-[#0B110F] divide-y divide-[#1A2E27] max-h-[760px] overflow-y-auto">
                {filteredFindings.map((f) => {
                  const active = f.id === selectedFindingId;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setSelectedFindingId(f.id);
                        setDetailTab('code');
                      }}
                      className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                        active ? 'bg-[#10201A] border-l-2 border-l-[#34F5A5]' : 'hover:bg-[#0F1714]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-display text-sm font-semibold text-[#D9F2E6] leading-snug">
                          {f.title}
                        </span>
                        <SeverityText severity={f.severity} />
                      </div>
                      <div className="font-mono text-[11px] text-[#29E3F5] truncate">
                        {f.filePath}:{f.lineNumber}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-[#84A899]">
                        <span>{CATEGORY_LABELS[f.category]}</span>
                        <span>·</span>
                        <span>{f.scannerLabel}</span>
                        <span>·</span>
                        <span>{f.confidence} conf</span>
                        {f.verificationResult?.verificationStatus === 'verified_fixed' ? (
                          <span className="text-[#34F5A5]">· VERIFIED FIXED</span>
                        ) : f.patchProposal ? (
                          <span className="text-[#F5B041]">· PATCH READY</span>
                        ) : f.opencodeInvestigation ? (
                          <span className="text-[#29E3F5]">· INVESTIGATED</span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Vulnerability Detail View */}
              <div className="xl:col-span-7 border border-[#1A2E27] bg-[#0B110F] flex flex-col">
                {selectedFinding ? (
                  <>
                    <div className="p-5 border-b border-[#1A2E27] space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="text-[#34F5A5] uppercase">
                              {selectedFinding.scannerLabel} · {selectedFinding.ruleId}
                            </span>
                            {selectedFinding.isRedacted ? (
                              <span className="px-1.5 py-0.5 border border-[#F5B041]/50 text-[#F5B041]">
                                SECRET REDACTED
                              </span>
                            ) : null}
                          </div>
                          <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
                            {selectedFinding.title}
                          </h3>
                          <div className="font-mono text-xs text-[#29E3F5] break-all">
                            {selectedFinding.filePath} · Line {selectedFinding.lineNumber}
                          </div>
                        </div>
                        <SeverityText severity={selectedFinding.severity} />
                      </div>

                      {/* THREE PRIMARY ACTIONS: Magnitude / OpenCode Investigate / Generate Fix */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <button
                          type="button"
                          disabled={aiBusyFindingId === selectedFinding.id}
                          onClick={() => {
                            setDetailTab('ai');
                            if (analystModel) {
                              void onAiReviewFinding(
                                selectedFinding.id,
                                buildBoundedSnippet(selectedFinding)
                              );
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold hover:bg-[#57F8B6] disabled:opacity-50"
                        >
                          <Sparkles className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {aiBusyFindingId === selectedFinding.id
                              ? 'Analyzing...'
                              : 'Analyze with Magnitude'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={opencodeBusyFindingId === selectedFinding.id}
                          onClick={() => {
                            setDetailTab('opencode');
                            void onInvestigateWithOpenCode(
                              selectedFinding.id,
                              buildBoundedSnippet(selectedFinding)
                            );
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 border border-[#29E3F5]/70 bg-[#08191D] text-[#29E3F5] font-mono text-xs font-semibold hover:bg-[#29E3F5]/20 disabled:opacity-50"
                        >
                          <Terminal className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {opencodeBusyFindingId === selectedFinding.id
                              ? 'Investigating...'
                              : 'Investigate with OpenCode'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={opencodeBusyFindingId === selectedFinding.id}
                          onClick={() => {
                            setDetailTab('fix');
                            void onGenerateFixWithOpenCode(
                              selectedFinding.id,
                              buildBoundedSnippet(selectedFinding)
                            );
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 border border-[#F5B041]/70 bg-[#1B1406] text-[#F5B041] font-mono text-xs font-semibold hover:bg-[#F5B041]/20 disabled:opacity-50"
                        >
                          <Wrench className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {opencodeBusyFindingId === selectedFinding.id
                              ? 'Generating...'
                              : 'Generate Fix'}
                          </span>
                        </button>
                      </div>

                      {opencodeError ? (
                        <div className="border border-[#F5B041]/40 bg-[#141008] px-3 py-2 font-mono text-[11px] text-[#F5B041]">
                          {opencodeError}
                        </div>
                      ) : null}

                      {mode === 'advanced' ? (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <span className="font-mono text-[11px] text-[#84A899]">Status:</span>
                          {(['confirmed_scanner', 'needs_review', 'false_positive', 'resolved'] as const).map((st) => (
                            <button
                              key={st}
                              type="button"
                              onClick={() => onUpdateFindingStatus(selectedFinding.id, st)}
                              className={`px-2.5 py-1 font-mono text-[10px] border transition-colors ${
                                selectedFinding.verificationStatus === st
                                  ? 'border-[#34F5A5] bg-[#34F5A5]/15 text-[#34F5A5]'
                                  : 'border-[#1A2E27] bg-[#060908] text-[#84A899] hover:text-[#D9F2E6]'
                              }`}
                            >
                              {st.replace('_', ' ')}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    {/* Detail Tabs */}
                    <div className="flex flex-wrap items-center border-b border-[#1A2E27] bg-[#080D0B] font-mono text-xs">
                      <button
                        type="button"
                        onClick={() => setDetailTab('code')}
                        className={`px-4 py-2.5 border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                          detailTab === 'code'
                            ? 'border-[#34F5A5] text-[#34F5A5]'
                            : 'border-transparent text-[#84A899] hover:text-[#D9F2E6]'
                        }`}
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        Original Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailTab('ai')}
                        className={`px-4 py-2.5 border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                          detailTab === 'ai'
                            ? 'border-[#34F5A5] text-[#34F5A5]'
                            : 'border-transparent text-[#84A899] hover:text-[#D9F2E6]'
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Magnitude
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailTab('opencode')}
                        className={`px-4 py-2.5 border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                          detailTab === 'opencode'
                            ? 'border-[#29E3F5] text-[#29E3F5]'
                            : 'border-transparent text-[#84A899] hover:text-[#D9F2E6]'
                        }`}
                      >
                        <Terminal className="h-3.5 w-3.5" />
                        OpenCode
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetailTab('fix')}
                        className={`px-4 py-2.5 border-b-2 transition-colors inline-flex items-center gap-1.5 ${
                          detailTab === 'fix'
                            ? 'border-[#F5B041] text-[#F5B041]'
                            : 'border-transparent text-[#84A899] hover:text-[#D9F2E6]'
                        }`}
                      >
                        <GitCompare className="h-3.5 w-3.5" />
                        Patch & Verify
                      </button>
                    </div>

                    {/* Tab Body */}
                    <div className="p-5 space-y-4">
                      {detailTab === 'code' ? (
                        <>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                            <div className="space-y-1">
                              <div className="font-mono text-[11px] text-[#84A899] uppercase">Description</div>
                              <p className="text-[#D9F2E6]/90 leading-relaxed">{selectedFinding.description}</p>
                            </div>
                            <div className="space-y-1">
                              <div className="font-mono text-[11px] text-[#84A899] uppercase">Why It Matters</div>
                              <p className="text-[#D9F2E6]/90 leading-relaxed">{selectedFinding.whyItMatters}</p>
                            </div>
                          </div>

                          <div className="border border-[#1A2E27] bg-[#050807] overflow-hidden">
                            <div className="px-3.5 py-2 border-b border-[#1A2E27] bg-[#080D0B] flex items-center justify-between font-mono text-[11px] text-[#84A899]">
                              <span className="flex items-center gap-1.5 truncate">
                                <FileCode2 className="h-3.5 w-3.5 text-[#29E3F5]" />
                                {selectedFinding.filePath}
                              </span>
                              <span className="shrink-0">
                                {activeFileData?.redacted ? 'Read-only · Redacted' : 'Read-only preview'}
                              </span>
                            </div>
                            {loadingFile && !activeFileData ? (
                              <div className="p-4 font-mono text-xs text-[#84A899]">Loading file preview...</div>
                            ) : activeCodeLines.length > 0 ? (
                              <div className="overflow-x-auto max-h-[340px] overflow-y-auto font-mono text-xs leading-5 py-2">
                                {activeCodeLines.map((line, i) => {
                                  const ln = i + 1;
                                  const isFlagged =
                                    ln >= selectedFinding.lineNumber &&
                                    ln <= (selectedFinding.endLineNumber ?? selectedFinding.lineNumber);
                                  return (
                                    <div
                                      key={ln}
                                      className={`flex px-3 ${
                                        isFlagged
                                          ? 'bg-[#FF5470]/15 border-l-2 border-l-[#FF5470]'
                                          : 'border-l-2 border-l-transparent'
                                      }`}
                                    >
                                      <span
                                        className={`w-10 shrink-0 select-none text-right pr-3 tabular-nums ${
                                          isFlagged ? 'text-[#FF5470] font-semibold' : 'text-[#5C7A6E]'
                                        }`}
                                      >
                                        {ln}
                                      </span>
                                      <span className="whitespace-pre text-[#D9F2E6]">
                                        {renderHighlightedLine(line, `${selectedFinding.id}-${ln}`)}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <pre className="p-4 font-mono text-xs text-[#F5B041] overflow-x-auto">
                                {selectedFinding.evidenceSnippet}
                              </pre>
                            )}
                          </div>
                        </>
                      ) : null}

                      {detailTab === 'ai' ? (
                        <div className="space-y-4">
                          {!analystModel ? (
                            <div className="border border-[#1A2E27] bg-[#060908] p-4 space-y-2 text-xs text-[#84A899]">
                              <div className="font-mono text-[#D9F2E6]">Magnitude is not connected</div>
                              <p>
                                Start Magnitude and the FastAPI bridge on 127.0.0.1:8765, then select a model in AI Models to run local security explanations.
                              </p>
                              <button
                                type="button"
                                onClick={onOpenAiModels}
                                className="font-mono text-[#34F5A5] hover:underline"
                              >
                                Open AI Models →
                              </button>
                            </div>
                          ) : null}

                          {selectedFinding.aiReview ? (
                            <div className="space-y-3 text-xs">
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                                <span className="px-2 py-0.5 border border-[#34F5A5]/50 text-[#34F5A5]">
                                  MAGNITUDE ANALYSIS
                                </span>
                                <span className="text-[#84A899]">
                                  {selectedFinding.aiReview.analyzedByModel} · Confidence: {selectedFinding.aiReview.confidence}
                                </span>
                                {selectedFinding.aiReview.isLikelyFalsePositive ? (
                                  <span className="px-2 py-0.5 border border-[#F5B041]/50 text-[#F5B041]">
                                    Possible False Positive
                                  </span>
                                ) : null}
                              </div>
                              <p className="text-sm text-[#D9F2E6] leading-relaxed">
                                {selectedFinding.aiReview.summary}
                              </p>
                              <div>
                                <div className="font-mono text-[11px] text-[#84A899] uppercase">Why It Matters</div>
                                <p className="mt-1 text-[#D9F2E6]/90 leading-relaxed">
                                  {selectedFinding.aiReview.whyItMatters}
                                </p>
                              </div>
                              {selectedFinding.aiReview.falsePositiveReason ? (
                                <div>
                                  <div className="font-mono text-[11px] text-[#F5B041] uppercase">False-Positive Assessment</div>
                                  <p className="mt-1 text-[#D9F2E6]/90">{selectedFinding.aiReview.falsePositiveReason}</p>
                                </div>
                              ) : null}
                              <div>
                                <div className="font-mono text-[11px] text-[#84A899] uppercase">Remediation Recommendations</div>
                                <ul className="mt-1 list-disc pl-5 space-y-1 text-[#D9F2E6]/90">
                                  {selectedFinding.aiReview.remediationSteps.map((step, idx) => (
                                    <li key={idx}>{step}</li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          ) : analystModel ? (
                            <p className="text-xs text-[#84A899]">
                              Click <strong className="text-[#34F5A5]">Analyze with Magnitude</strong> above to send only this redacted snippet (~22 lines) to your local Magnitude model.
                            </p>
                          ) : null}
                        </div>
                      ) : null}

                      {detailTab === 'opencode' ? (
                        <div className="space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 border border-[#1A2E27] bg-[#060908] px-3.5 py-2.5 font-mono text-[11px]">
                            <span className="text-[#84A899]">
                              OpenCode Agent Status (read-only investigation mode)
                            </span>
                            <ConnectionStatusText state={openCode.state} />
                          </div>

                          {selectedFinding.opencodeInvestigation ? (
                            <div className="space-y-3 text-xs">
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                                <span className="px-2 py-0.5 border border-[#29E3F5]/50 text-[#29E3F5]">
                                  OPENCODE INVESTIGATION
                                </span>
                                <span className="text-[#84A899]">
                                  Exploitability: {selectedFinding.opencodeInvestigation.exploitability}
                                </span>
                                {selectedFinding.opencodeInvestigation.latencyMs !== null ? (
                                  <span className="text-[#84A899] tabular-nums">
                                    · {selectedFinding.opencodeInvestigation.latencyMs} ms
                                  </span>
                                ) : null}
                              </div>
                              <div>
                                <div className="font-mono text-[11px] text-[#84A899] uppercase">Root Cause</div>
                                <p className="mt-1 text-sm text-[#D9F2E6] leading-relaxed">
                                  {selectedFinding.opencodeInvestigation.rootCause}
                                </p>
                              </div>
                              <div>
                                <div className="font-mono text-[11px] text-[#84A899] uppercase">Evidence Summary</div>
                                <p className="mt-1 text-[#D9F2E6]/90 leading-relaxed">
                                  {selectedFinding.opencodeInvestigation.evidenceSummary}
                                </p>
                              </div>
                              <div>
                                <div className="font-mono text-[11px] text-[#84A899] uppercase">Affected Files</div>
                                <div className="mt-1 font-mono text-[11px] text-[#29E3F5]">
                                  {selectedFinding.opencodeInvestigation.affectedFiles.join(', ')}
                                </div>
                              </div>
                              {selectedFinding.opencodeInvestigation.recommendedNextSteps.length > 0 ? (
                                <div>
                                  <div className="font-mono text-[11px] text-[#84A899] uppercase">Recommended Next Steps</div>
                                  <ul className="mt-1 list-disc pl-5 space-y-1 text-[#D9F2E6]/90">
                                    {selectedFinding.opencodeInvestigation.recommendedNextSteps.map((s, i) => (
                                      <li key={i}>{s}</li>
                                    ))}
                                  </ul>
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <div className="text-xs text-[#84A899] space-y-2">
                              <p>
                                No OpenCode investigation run yet for this finding. OpenCode runs in read-only mode against an isolated copy of your project and surfaces any permission requests for explicit approval.
                              </p>
                              {openCode.state !== 'online' ? (
                                <p className="font-mono text-[11px] text-[#F5B041]">
                                  OpenCode is currently offline. Start it locally with{' '}
                                  <code>opencode serve --hostname 127.0.0.1 --port 4096</code> and check AI Models.
                                </p>
                              ) : null}
                            </div>
                          )}
                        </div>
                      ) : null}

                      {detailTab === 'fix' ? (
                        <div className="space-y-4">
                          {selectedFinding.patchProposal ? (
                            (() => {
                              const prop = selectedFinding.patchProposal;
                              const isApproved = Boolean(patchApprovedCheck[prop.proposalId]);
                              return (
                                <div className="space-y-4 text-xs">
                                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                                    <span className="px-2 py-0.5 border border-[#F5B041]/50 text-[#F5B041]">
                                      ISOLATED PATCH · {prop.status.replace('_', ' ').toUpperCase()}
                                    </span>
                                    <span className="text-[#84A899]">
                                      Affected: {prop.affectedFiles.join(', ')}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    <div className="border border-[#1A2E27] bg-[#060908] p-3">
                                      <div className="font-mono text-[10px] text-[#84A899] uppercase">Root Cause</div>
                                      <p className="mt-1 text-[#D9F2E6]">{prop.rootCause}</p>
                                    </div>
                                    <div className="border border-[#1A2E27] bg-[#060908] p-3">
                                      <div className="font-mono text-[10px] text-[#84A899] uppercase">Explanation</div>
                                      <p className="mt-1 text-[#D9F2E6]">{prop.explanation}</p>
                                    </div>
                                  </div>

                                  {prop.sideEffects.length > 0 ? (
                                    <div className="border border-[#1A2E27] bg-[#060908] p-3">
                                      <div className="font-mono text-[10px] text-[#F5B041] uppercase">Potential Side Effects</div>
                                      <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[#D9F2E6]/90">
                                        {prop.sideEffects.map((se, i) => (
                                          <li key={i}>{se}</li>
                                        ))}
                                      </ul>
                                    </div>
                                  ) : null}

                                  {/* Unified Diff Viewer (safe JSX text nodes) */}
                                  <div className="border border-[#1A2E27] bg-[#050807] overflow-hidden">
                                    <div className="px-3.5 py-2 border-b border-[#1A2E27] bg-[#080D0B] font-mono text-[11px] text-[#29E3F5]">
                                      Unified Diff — {prop.filePath} (original upload is preserved)
                                    </div>
                                    <div className="overflow-x-auto max-h-[280px] overflow-y-auto font-mono text-[11px] leading-5 py-2">
                                      {prop.unifiedDiff.split('\n').map((line, i) => {
                                        const isAdd = line.startsWith('+') && !line.startsWith('+++');
                                        const isDel = line.startsWith('-') && !line.startsWith('---');
                                        const isMeta = line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++');
                                        return (
                                          <div
                                            key={i}
                                            className={`px-3 whitespace-pre ${
                                              isAdd
                                                ? 'bg-[#34F5A5]/15 text-[#34F5A5]'
                                                : isDel
                                                  ? 'bg-[#FF5470]/15 text-[#FF5470]'
                                                  : isMeta
                                                    ? 'text-[#29E3F5]'
                                                    : 'text-[#D9F2E6]/85'
                                            }`}
                                          >
                                            {line || ' '}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {/* Explicit User Approval + Apply / Rollback / Verify */}
                                  <label className="flex items-start gap-2.5 border border-[#F5B041]/40 bg-[#141008] p-3 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={isApproved}
                                      onChange={(e) =>
                                        setPatchApprovedCheck((prev) => ({
                                          ...prev,
                                          [prop.proposalId]: e.target.checked,
                                        }))
                                      }
                                      className="mt-0.5 accent-[#34F5A5]"
                                    />
                                    <span className="text-[#D9F2E6] leading-relaxed">
                                      I reviewed the diff above and explicitly approve applying this patch to the isolated project copy (original uploaded files remain backed up for rollback).
                                    </span>
                                  </label>

                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <button
                                      type="button"
                                      disabled={!isApproved || prop.applied}
                                      onClick={() => void onApplyPatch(selectedFinding.id, prop.proposalId)}
                                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-bold hover:bg-[#57F8B6] disabled:opacity-40"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" />
                                      Approve & Apply Patch
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!prop.applied}
                                      onClick={() => void onRollbackPatch(selectedFinding.id, prop.proposalId)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#FF5470]/50 text-[#FF5470] font-mono text-xs hover:bg-[#FF5470]/15 disabled:opacity-40"
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Rollback
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!prop.applied}
                                      onClick={() => void onVerifyPatch(selectedFinding.id, prop.proposalId)}
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#29E3F5]/60 text-[#29E3F5] font-mono text-xs hover:bg-[#29E3F5]/15 disabled:opacity-40"
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      Re-scan to Verify
                                    </button>
                                  </div>

                                  {selectedFinding.verificationResult ? (
                                    <div
                                      className={`border p-3.5 font-mono text-xs space-y-1 ${
                                        selectedFinding.verificationResult.verificationStatus === 'verified_fixed'
                                          ? 'border-[#34F5A5]/60 bg-[#0A1812] text-[#34F5A5]'
                                          : 'border-[#F5B041]/60 bg-[#171207] text-[#F5B041]'
                                      }`}
                                    >
                                      <div className="uppercase font-bold">
                                        Verification Status: {selectedFinding.verificationResult.verificationStatus.replace('_', ' ')}
                                      </div>
                                      <div className="text-[#D9F2E6]">{selectedFinding.verificationResult.summary}</div>
                                      <div className="text-[11px] text-[#84A899]">
                                        Scanners run: {selectedFinding.verificationResult.scannersExecuted.join(', ') || 'None'} · Remaining findings: {selectedFinding.verificationResult.remainingFindingCount}
                                      </div>
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })()
                          ) : (
                            <>
                              <div>
                                <div className="font-mono text-[11px] text-[#34F5A5] uppercase">
                                  Recommended Static Guidance
                                </div>
                                <p className="mt-1 text-sm text-[#D9F2E6] leading-relaxed">
                                  {selectedFinding.recommendedFix}
                                </p>
                              </div>

                              <div className="border border-[#1A2E27] bg-[#050807] overflow-hidden">
                                <div className="px-3.5 py-2 border-b border-[#1A2E27] bg-[#080D0B] font-mono text-[11px] text-[#34F5A5]">
                                  Suggested Secure Pattern (click Generate Fix above for an OpenCode unified diff)
                                </div>
                                <div className="p-4 font-mono text-xs leading-5 overflow-x-auto">
                                  {(selectedFinding.aiReview?.suggestedSecureCode ?? selectedFinding.suggestedCode)
                                    .split('\n')
                                    .map((line, i) => (
                                      <div key={i} className="whitespace-pre text-[#D9F2E6]">
                                        {renderHighlightedLine(line, `fix-${selectedFinding.id}-${i}`)}
                                      </div>
                                    ))}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
