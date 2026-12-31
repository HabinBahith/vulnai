import { useState } from 'react';
import type { VulnAiSettings } from '../types/vulnai';
import { isLoopbackUrl } from '../utils/scanner';
import { SectionHeader } from './StatusBadge';

interface SettingsViewProps {
  settings: VulnAiSettings;
  onSaveSettings: (next: VulnAiSettings) => void;
  onClearLocalData: () => void;
}

export function SettingsView({ settings, onSaveSettings, onClearLocalData }: SettingsViewProps) {
  const [draft, setDraft] = useState<VulnAiSettings>(settings);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const checks = [
      { label: 'FastAPI Bridge URL', res: isLoopbackUrl(draft.companionUrl) },
      { label: 'Magnitude URL', res: isLoopbackUrl(draft.magnitudeUrl) },
      { label: 'OpenCode URL', res: isLoopbackUrl(draft.opencodeUrl) },
    ];
    const invalid = checks.find((c) => !c.res.valid);
    if (invalid) {
      setError(`${invalid.label}: ${invalid.res.reason}`);
      setMessage(null);
      return;
    }

    onSaveSettings({
      ...draft,
      companionUrl: checks[0].res.normalized,
      magnitudeUrl: checks[1].res.normalized,
      opencodeUrl: checks[2].res.normalized,
    });
    setError(null);
    setMessage('Settings saved locally.');
    window.setTimeout(() => setMessage(null), 2500);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Settings"
        description="Configure loopback endpoints for the Python FastAPI bridge, Magnitude inference engine, and optional OpenCode coding agent."
      />

      <form onSubmit={handleSave} className="border border-[#1A2E27] bg-[#0B110F] p-5 sm:p-6 space-y-5 max-w-3xl">
        <div className="space-y-4">
          <div>
            <label htmlFor="setting-companion-url" className="block font-mono text-xs text-[#84A899] mb-1">
              Python FastAPI Bridge URL
            </label>
            <input
              id="setting-companion-url"
              type="text"
              value={draft.companionUrl}
              onChange={(e) => setDraft({ ...draft, companionUrl: e.target.value })}
              className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="setting-magnitude-url" className="block font-mono text-xs text-[#84A899] mb-1">
                Magnitude Engine URL (Primary AI)
              </label>
              <input
                id="setting-magnitude-url"
                type="text"
                value={draft.magnitudeUrl}
                onChange={(e) => setDraft({ ...draft, magnitudeUrl: e.target.value })}
                className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
              />
            </div>

            <div>
              <label htmlFor="setting-opencode-url" className="block font-mono text-xs text-[#84A899] mb-1">
                OpenCode Agent URL (Optional)
              </label>
              <input
                id="setting-opencode-url"
                type="text"
                value={draft.opencodeUrl}
                onChange={(e) => setDraft({ ...draft, opencodeUrl: e.target.value })}
                className="w-full bg-[#060908] border border-[#1A2E27] px-3 py-2 font-mono text-xs text-[#D9F2E6]"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-[#1A2E27] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-mono text-xs text-[#D9F2E6]">Subtle CRT Scanline Overlay</div>
              <div className="text-xs text-[#84A899]">Toggle retro terminal scanlines on or off.</div>
            </div>
            <button
              type="button"
              onClick={() => setDraft({ ...draft, crtScanlines: !draft.crtScanlines })}
              className={`px-3.5 py-1.5 font-mono text-xs border ${
                draft.crtScanlines
                  ? 'border-[#34F5A5] bg-[#34F5A5]/15 text-[#34F5A5]'
                  : 'border-[#1A2E27] bg-[#060908] text-[#84A899]'
              }`}
            >
              {draft.crtScanlines ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>

        {error ? <div className="font-mono text-xs text-[#FF5470]">{error}</div> : null}
        {message ? <div className="font-mono text-xs text-[#34F5A5]">{message}</div> : null}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#1A2E27]">
          <button
            type="button"
            onClick={onClearLocalData}
            className="px-3.5 py-2 border border-[#FF5470]/40 font-mono text-xs text-[#FF5470] hover:bg-[#FF5470]/10"
          >
            Reset Local Workstation Data
          </button>
          <button
            type="submit"
            className="px-4 py-2 bg-[#34F5A5] text-[#04100B] font-mono text-xs font-semibold hover:bg-[#57F8B6]"
          >
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
