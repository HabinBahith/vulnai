import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { fetchHfModelDetail } from '../services/api';
import type { ConnectionState, ExperienceMode, HfModelDetail, HfModelSummary } from '../types/vulnai';
import {
  buildDownloadInstructions,
  estimateHardwareRequirements,
  formatCompactNumber,
  safeExternalUrl,
} from '../utils/scanner';
import { ConnectionStatusText, SectionHeader } from './StatusBadge';

interface HuggingFaceExplorerViewProps {
  mode: ExperienceMode;
  hfState: ConnectionState;
  models: HfModelSummary[];
  error: string | null;
  onSearch: (opts: {
    search: string;
    author: string;
    pipelineTag: string;
    sort: 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
    ggufOnly: boolean;
  }) => void;
}

export function HuggingFaceExplorerView({
  mode,
  hfState,
  models,
  error,
  onSearch,
}: HuggingFaceExplorerViewProps) {
  const [searchQuery, setSearchQuery] = useState('qwen2.5-coder');
  const [authorFilter, setAuthorFilter] = useState('');
  const [pipelineTag, setPipelineTag] = useState('text-generation');
  const [sort, setSort] = useState<'downloads' | 'likes' | 'lastModified' | 'trendingScore'>('downloads');
  const [ggufOnly, setGgufOnly] = useState(true);
  const [capabilityFilter, setCapabilityFilter] = useState<'all' | 'code' | 'security'>('all');
  const [licenseFilter, setLicenseFilter] = useState('all');
  const [paramFilter, setParamFilter] = useState<'all' | 'small' | 'medium' | 'large'>('all');

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inspectModal, setInspectModal] = useState<{
    summary: HfModelSummary;
    detail: HfModelDetail | null;
    loading: boolean;
    error: string | null;
    approvedReview: boolean;
  } | null>(null);

  const availableLicenses = useMemo(() => {
    const set = new Set<string>();
    models.forEach((m) => {
      if (m.license) set.add(m.license);
    });
    return Array.from(set).sort();
  }, [models]);

  const displayedModels = useMemo(() => {
    return models.filter((m) => {
      if (capabilityFilter === 'code' && !m.isCodeFocused) return false;
      if (capabilityFilter === 'security' && !m.isSecurityFocused) return false;
      if (licenseFilter !== 'all' && m.license !== licenseFilter) return false;
      if (paramFilter !== 'all') {
        const match = m.parameterCount?.match(/(\d+(?:\.\d+)?)\s*([BM])/i);
        const billions = match
          ? match[2].toUpperCase() === 'B'
            ? Number(match[1])
            : Number(match[1]) / 1000
          : null;
        if (billions === null) return false;
        if (paramFilter === 'small' && billions > 4) return false;
        if (paramFilter === 'medium' && (billions <= 4 || billions > 14)) return false;
        if (paramFilter === 'large' && billions <= 14) return false;
      }
      return true;
    });
  }, [models, capabilityFilter, licenseFilter, paramFilter]);

  const triggerSearch = (overrides?: Partial<{
    search: string;
    author: string;
    pipelineTag: string;
    sort: 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
    ggufOnly: boolean;
  }>) => {
    onSearch({
      search: overrides?.search ?? searchQuery,
      author: overrides?.author ?? authorFilter,
      pipelineTag: overrides?.pipelineTag ?? pipelineTag,
      sort: overrides?.sort ?? sort,
      ggufOnly: overrides?.ggufOnly ?? ggufOnly,
    });
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(key);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const openCompatibilityModal = async (model: HfModelSummary) => {
    setInspectModal({
      summary: model,
      detail: null,
      loading: true,
      error: null,
      approvedReview: false,
    });
    const res = await fetchHfModelDetail(model.id);
    setInspectModal((prev) =>
      prev && prev.summary.id === model.id
        ? {
            ...prev,
            loading: false,
            detail: res.model ?? null,
            error: res.connected ? null : res.error ?? 'Failed to inspect repository metadata.',
          }
        : prev
    );
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Hugging Face Explorer"
        description="Live repository discovery backed by the Hugging Face Hub API. Inspect formats, licenses, and hardware fit before pulling models locally."
        actions={<ConnectionStatusText state={hfState} labelOverride={hfState === 'online' ? 'HUB CONNECTED' : undefined} />}
      />

      {/* Search & Filter Toolbar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          triggerSearch();
        }}
        className="border border-[#1A2E27] bg-[#0B110F] p-4 sm:p-5 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label htmlFor="hf-search-input" className="block font-mono text-[11px] text-[#84A899] mb-1">
              Search Model Name or Topic
            </label>
            <div className="relative">
              <Search className="h-4 w-4 text-[#84A899] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="hf-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="e.g. qwen2.5-coder, llama, deepseek, security"
                className="w-full bg-[#060908] border border-[#1A2E27] pl-9 pr-3 py-2 font-mono text-xs text-[#D9F2E6] placeholder:text-[#526E62]"
              />
            </div>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="hf-author-input" className="block font-mono text-[11px] text-[#84A899] mb-1">
              Author
            </label>
            <input
              id="hf-author-input"
              type="text"
              value={authorFilter}
              onChange={(e) => setAuthorFilter(e.target.value)}
              placeholder="e.g. Qwen"
              className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6] placeholder:text-[#526E62]"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="hf-sort-select" className="block font-mono text-[11px] text-[#84A899] mb-1">
              Browse / Sort
            </label>
            <select
              id="hf-sort-select"
              value={sort}
              onChange={(e) => {
                const next = e.target.value as 'downloads' | 'likes' | 'lastModified' | 'trendingScore';
                setSort(next);
                triggerSearch({ sort: next });
              }}
              className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
            >
              <option value="downloads">Most Downloaded</option>
              <option value="trendingScore">Trending</option>
              <option value="lastModified">Recently Updated</option>
              <option value="likes">Most Liked</option>
            </select>
          </div>

          <div className="md:col-span-3 flex items-end gap-2">
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#29E3F5] text-[#041013] font-mono text-xs font-semibold hover:bg-[#5BEBF8] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Search Hub
            </button>
          </div>
        </div>

        {/* Quick Preset Filters */}
        <div className="space-y-2.5 pt-2 border-t border-[#1A2E27]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setGgufOnly(!ggufOnly);
                triggerSearch({ ggufOnly: !ggufOnly });
              }}
              className={`px-3 py-1.5 font-mono text-xs border transition-colors whitespace-nowrap ${
                ggufOnly
                  ? 'bg-[#34F5A5]/15 text-[#34F5A5] border-[#34F5A5]/60'
                  : 'border-[#1A2E27] text-[#84A899] hover:text-[#D9F2E6]'
              }`}
            >
              GGUF Only: {ggufOnly ? 'ON' : 'OFF'}
            </button>

            {(['all', 'code', 'security'] as const).map((cap) => (
              <button
                key={cap}
                type="button"
                onClick={() => setCapabilityFilter(cap)}
                className={`px-3 py-1.5 font-mono text-xs border transition-colors capitalize whitespace-nowrap ${
                  capabilityFilter === cap
                    ? 'bg-[#29E3F5]/15 text-[#29E3F5] border-[#29E3F5]/60'
                    : 'border-[#1A2E27] text-[#84A899] hover:text-[#D9F2E6]'
                }`}
              >
                {cap === 'all' ? 'All Capabilities' : `${cap}-focused`}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                setSearchQuery('security');
                setGgufOnly(false);
                setCapabilityFilter('all');
                triggerSearch({ search: 'security', ggufOnly: false });
              }}
              className="px-3 py-1.5 font-mono text-xs border border-[#1A2E27] text-[#84A899] hover:text-[#34F5A5] whitespace-nowrap"
            >
              Preset: Security Models
            </button>
          </div>

          {mode === 'advanced' ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by task pipeline"
                value={pipelineTag}
                onChange={(e) => {
                  setPipelineTag(e.target.value);
                  triggerSearch({ pipelineTag: e.target.value });
                }}
                className="bg-[#060908] border border-[#1A2E27] px-2.5 py-1.5 font-mono text-xs text-[#D9F2E6]"
              >
                <option value="text-generation">Task: text-generation</option>
                <option value="all">Task: All</option>
                <option value="text2text-generation">Task: text2text</option>
              </select>

              <select
                aria-label="Filter by parameter count"
                value={paramFilter}
                onChange={(e) => setParamFilter(e.target.value as 'all' | 'small' | 'medium' | 'large')}
                className="bg-[#060908] border border-[#1A2E27] px-2.5 py-1.5 font-mono text-xs text-[#D9F2E6]"
              >
                <option value="all">Params: Any</option>
                <option value="small">Params: ≤ 4B</option>
                <option value="medium">Params: 4B – 14B</option>
                <option value="large">Params: &gt; 14B</option>
              </select>

              <select
                aria-label="Filter by license"
                value={licenseFilter}
                onChange={(e) => setLicenseFilter(e.target.value)}
                className="bg-[#060908] border border-[#1A2E27] px-2.5 py-1.5 font-mono text-xs text-[#D9F2E6]"
              >
                <option value="all">License: Any</option>
                {availableLicenses.map((lic) => (
                  <option key={lic} value={lic}>
                    {lic}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
      </form>

      {error ? (
        <div className="border border-[#FF5470]/50 bg-[#1A090C] p-4 font-mono text-xs text-[#FF5470]">
          Hugging Face Hub API error: {error}
        </div>
      ) : null}

      {/* Model Grid */}
      {hfState === 'checking' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-48 border border-[#1A2E27] bg-[#0B110F] p-5 animate-pulse" />
          ))}
        </div>
      ) : displayedModels.length === 0 ? (
        <div className="border border-[#1A2E27] bg-[#0B110F] p-8 text-center space-y-2">
          <div className="font-display text-base font-semibold text-[#D9F2E6]">
            No matching Hugging Face repositories
          </div>
          <p className="text-xs text-[#84A899]">
            Adjust your search query or clear the capability/GGUF filters to query live Hub models again.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {displayedModels.map((model) => {
            const href = safeExternalUrl(model.url);
            const cmds = buildDownloadInstructions(model);
            return (
              <article
                key={model.id}
                className="border border-[#1A2E27] bg-[#0B110F] p-5 flex flex-col justify-between gap-4 hover:border-[#274A3E] transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-mono text-sm font-semibold text-[#D9F2E6] break-words">
                        {model.name}
                      </h3>
                      <div className="mt-0.5 font-mono text-[11px] text-[#84A899] truncate">
                        {model.author}
                        {model.license ? ` · ${model.license}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {model.gated ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#F5B041]">
                          <Lock className="h-3 w-3" />
                          Gated
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-[#34F5A5]">Public</span>
                      )}
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`View ${model.id} on Hugging Face`}
                          className="p-1 text-[#84A899] hover:text-[#29E3F5]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-[#84A899] tabular-nums">
                    <span className="text-[#29E3F5]">{model.parameterCount ?? 'Size unknown'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatCompactNumber(model.downloads)} downloads</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatCompactNumber(model.likes)} likes</span>
                    {model.lastModified ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(model.lastModified).toLocaleDateString()}</span>
                      </>
                    ) : null}
                  </div>

                  <div className="font-mono text-[11px] text-[#84A899] space-y-1 pt-2 border-t border-[#1A2E27]">
                    <div>
                      Format: <span className="text-[#D9F2E6]">{model.formats.length > 0 ? model.formats.join(', ') : 'See repo'}</span>
                    </div>
                    <div>
                      Runtimes: <span className="text-[#D9F2E6]">{model.compatibleRuntimes.length > 0 ? model.compatibleRuntimes.join(', ') : 'Verify repo files'}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-[#1A2E27]">
                  <button
                    type="button"
                    onClick={() => void openCompatibilityModal(model)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[#34F5A5]/60 bg-[#34F5A5]/10 font-mono text-[11px] text-[#34F5A5] hover:bg-[#34F5A5]/20 whitespace-nowrap"
                  >
                    <ShieldCheck className="h-3 w-3" />
                    Compatibility
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(model.id, `id-${model.id}`)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#1A2E27] font-mono text-[11px] text-[#D9F2E6] hover:border-[#29E3F5] whitespace-nowrap"
                  >
                    {copiedId === `id-${model.id}` ? <Check className="h-3 w-3 text-[#34F5A5]" /> : <Copy className="h-3 w-3" />}
                    {copiedId === `id-${model.id}` ? 'Copied' : 'Copy ID'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(cmds.hfCli, `cmd-${model.id}`)}
                    className="px-2.5 py-1.5 border border-[#1A2E27] font-mono text-[11px] text-[#84A899] hover:text-[#D9F2E6] whitespace-nowrap ml-auto"
                  >
                    {copiedId === `cmd-${model.id}` ? 'Copied' : 'Copy CLI'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Compatibility & Safe Installation Review Modal */}
      {inspectModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Compatibility inspection for ${inspectModal.summary.id}`}
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto border border-[#274A3E] bg-[#0B110F] p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#1A2E27] pb-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-[#D9F2E6]">
                  Repository Compatibility Review
                </h3>
                <div className="font-mono text-xs text-[#29E3F5] break-all mt-0.5">
                  {inspectModal.summary.id}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close compatibility modal"
                onClick={() => setInspectModal(null)}
                className="p-1.5 text-[#84A899] hover:text-[#D9F2E6]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {inspectModal.loading ? (
              <div className="py-8 font-mono text-xs text-[#84A899]">
                Inspecting live repository metadata from Hugging Face Hub...
              </div>
            ) : inspectModal.error ? (
              <div className="border border-[#FF5470]/40 bg-[#1A090C] p-3 font-mono text-xs text-[#FF5470]">
                {inspectModal.error}
              </div>
            ) : (
              (() => {
                const detail = inspectModal.detail ?? {
                  ...inspectModal.summary,
                  fileCount: 0,
                  ggufFiles: [],
                  topFiles: [],
                  config: null,
                  sha: null,
                };
                const est = estimateHardwareRequirements(detail);
                const cmds = buildDownloadInstructions(detail);

                return (
                  <div className="space-y-4 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                      <div className="border border-[#1A2E27] bg-[#060908] p-3">
                        <div className="text-[11px] text-[#84A899]">Access</div>
                        <div className={detail.gated ? 'text-[#F5B041] mt-1' : 'text-[#34F5A5] mt-1'}>
                          {detail.gated ? `Gated (${detail.gatedMode})` : 'Public'}
                        </div>
                      </div>
                      <div className="border border-[#1A2E27] bg-[#060908] p-3">
                        <div className="text-[11px] text-[#84A899]">License</div>
                        <div className="text-[#D9F2E6] mt-1 truncate">{detail.license ?? 'Unspecified'}</div>
                      </div>
                      <div className="border border-[#1A2E27] bg-[#060908] p-3">
                        <div className="text-[11px] text-[#84A899]">Est. Min RAM</div>
                        <div className="text-[#29E3F5] mt-1 tabular-nums">
                          {est.minRamGb !== null ? `${est.minRamGb} GB` : 'Unknown'}
                        </div>
                      </div>
                      <div className="border border-[#1A2E27] bg-[#060908] p-3">
                        <div className="text-[11px] text-[#84A899]">Recommended</div>
                        <div className="text-[#34F5A5] mt-1 tabular-nums">
                          {est.recommendedRamGb !== null ? `${est.recommendedRamGb} GB` : 'Unknown'}
                        </div>
                      </div>
                    </div>

                    <p className="text-[#84A899] leading-relaxed">{est.note}</p>

                    <div className="border border-[#1A2E27] bg-[#060908] p-3.5 font-mono space-y-1">
                      <div className="text-[11px] text-[#84A899]">Runtime Compatibility</div>
                      <div className="text-[#D9F2E6]">
                        {detail.compatibleRuntimes.length > 0
                          ? detail.compatibleRuntimes.join(' · ')
                          : 'No standard local runtime verified from file extensions.'}
                      </div>
                      {detail.ggufFiles.length > 0 ? (
                        <div className="pt-2 text-[11px] text-[#34F5A5]">
                          Verified GGUF variants ({detail.ggufFiles.length}): {detail.ggufFiles.slice(0, 4).map((f) => f.filename).join(', ')}
                        </div>
                      ) : null}
                    </div>

                    <label className="flex items-start gap-2.5 cursor-pointer border border-[#F5B041]/40 bg-[#141008] p-3">
                      <input
                        type="checkbox"
                        checked={inspectModal.approvedReview}
                        onChange={(e) =>
                          setInspectModal((prev) =>
                            prev ? { ...prev, approvedReview: e.target.checked } : prev
                          )
                        }
                        className="mt-0.5 accent-[#34F5A5]"
                      />
                      <span className="text-[#D9F2E6] leading-relaxed">
                        I have reviewed the repository license ({detail.license ?? 'unspecified'}) and access rules. Show manual local download instructions (VULNAI does not automatically execute repository code or fake downloads).
                      </span>
                    </label>

                    {inspectModal.approvedReview ? (
                      <div className="space-y-3 font-mono">
                        <div className="border border-[#1A2E27] bg-[#060908] p-3">
                          <div className="text-[11px] text-[#84A899] mb-1">Hugging Face CLI Download</div>
                          <div className="text-[#34F5A5] break-all">{cmds.hfCli}</div>
                        </div>
                        <div className="border border-[#1A2E27] bg-[#060908] p-3">
                          <div className="text-[11px] text-[#84A899] mb-1">llama.cpp / GGUF Local Server</div>
                          <div className="text-[#29E3F5] break-all">{cmds.llamaCpp}</div>
                        </div>
                        <div className="border border-[#1A2E27] bg-[#060908] p-3 text-[11px] text-[#84A899]">
                          Manage installed local models directly inside Magnitude; Hugging Face Explorer is strictly for model discovery and metadata inspection.
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })()
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
