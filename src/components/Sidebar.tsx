import {
  Activity,
  Cpu,
  FileText,
  FolderSearch,
  LayoutDashboard,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import type { ConnectionState, ExperienceMode, NavSection } from '../types/vulnai';
import { ConnectionStatusText } from './StatusBadge';

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  companionState: ConnectionState;
  hfState: ConnectionState;
  connectedProviderCount: number;
  findingCount: number;
  mode: ExperienceMode;
  onModeChange: (mode: ExperienceMode) => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
  onMobileOpen: () => void;
}

const PRIMARY_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  primary?: boolean;
}> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'ai-control-center', label: 'AI Models', icon: Cpu },
  { id: 'scanner', label: 'Project Scanner', icon: FolderSearch, primary: true },
  { id: 'reports', label: 'Reports', icon: FileText },
];

export function Sidebar({
  activeSection,
  onSelect,
  companionState,
  hfState,
  connectedProviderCount,
  findingCount,
  mode,
  onModeChange,
  mobileOpen,
  onMobileClose,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col bg-[#080D0B] border-r border-[#1A2E27]">
      {/* Brand Lockup */}
      <div className="flex items-center justify-between px-5 h-16 border-b border-[#1A2E27] shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelect('overview');
            onMobileClose();
          }}
          className="flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-[#29E3F5]"
        >
          <span className="flex h-8 w-8 items-center justify-center border border-[#34F5A5]/60 bg-[#34F5A5]/10 text-[#34F5A5] font-display font-bold text-sm">
            V
          </span>
          <div className="min-w-0">
            <span className="block font-display text-lg font-bold tracking-[0.14em] text-[#D9F2E6] whitespace-nowrap leading-none">
              VULNAI
            </span>
            <span className="block font-mono text-[10px] text-[#84A899] tracking-wider mt-0.5 whitespace-nowrap">
              LOCAL AI AUDITOR
            </span>
          </div>
        </button>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={onMobileClose}
          className="lg:hidden p-2 text-[#84A899] hover:text-[#D9F2E6]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Mode Switch (Low Floor, High Ceiling) */}
      <div className="px-4 py-3 border-b border-[#1A2E27]">
        <div className="text-[11px] font-mono text-[#84A899] uppercase tracking-wider mb-2">
          Interface Mode
        </div>
        <div
          role="group"
          aria-label="Interface complexity mode"
          className="grid grid-cols-2 border border-[#1A2E27] bg-[#060908] p-0.5"
        >
          <button
            type="button"
            onClick={() => onModeChange('simple')}
            className={`py-1.5 text-xs font-mono transition-colors whitespace-nowrap ${
              mode === 'simple'
                ? 'bg-[#34F5A5] text-[#04100B] font-semibold'
                : 'text-[#84A899] hover:text-[#D9F2E6]'
            }`}
          >
            Simple
          </button>
          <button
            type="button"
            onClick={() => onModeChange('advanced')}
            className={`py-1.5 text-xs font-mono transition-colors whitespace-nowrap ${
              mode === 'advanced'
                ? 'bg-[#29E3F5] text-[#041013] font-semibold'
                : 'text-[#84A899] hover:text-[#D9F2E6]'
            }`}
          >
            Advanced
          </button>
        </div>
      </div>

      {/* 4 Primary Navigation Links */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            activeSection === item.id ||
            (item.id === 'ai-control-center' && activeSection === 'huggingface');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onMobileClose();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition-colors border ${
                isActive
                  ? item.primary
                    ? 'bg-[#34F5A5]/12 text-[#34F5A5] border-[#34F5A5]/50 font-medium'
                    : 'bg-[#0F1714] text-[#D9F2E6] border-[#274A3E] font-medium'
                  : item.primary
                    ? 'border-[#1F3A30] bg-[#0B1310] text-[#34F5A5] hover:bg-[#34F5A5]/10'
                    : 'border-transparent text-[#84A899] hover:bg-[#0B110F] hover:text-[#D9F2E6]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? (item.primary ? 'text-[#34F5A5]' : 'text-[#29E3F5]') : ''}`} />
                <span className="truncate whitespace-nowrap">{item.label}</span>
              </span>
              {item.id === 'ai-control-center' ? (
                <span className="font-mono text-[11px] tabular-nums text-[#29E3F5] shrink-0">
                  {connectedProviderCount}
                </span>
              ) : null}
              {item.id === 'scanner' && findingCount > 0 ? (
                <span className="font-mono text-[11px] tabular-nums text-[#F5B041] shrink-0">
                  {findingCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Honest Connection Summary + Settings shortcut */}
      <div className="border-t border-[#1A2E27] p-4 space-y-2.5 text-xs font-mono bg-[#060908]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#84A899]">Local Bridge</span>
          <ConnectionStatusText state={companionState} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#84A899]">HF Hub</span>
          <ConnectionStatusText state={hfState} />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[#84A899]">Local Engines</span>
          <span className="text-[#D9F2E6] tabular-nums">{connectedProviderCount} online</span>
        </div>
        <button
          type="button"
          onClick={() => {
            onSelect('settings');
            onMobileClose();
          }}
          className={`w-full mt-2 pt-2.5 border-t border-[#1A2E27] flex items-center gap-2 text-left text-xs transition-colors ${
            activeSection === 'settings'
              ? 'text-[#29E3F5]'
              : 'text-[#84A899] hover:text-[#D9F2E6]'
          }`}
        >
          <Settings className="h-3.5 w-3.5 shrink-0" />
          <span>Settings</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[256px] shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Dismiss navigation overlay"
            className="fixed inset-0 bg-black/75"
            onClick={onMobileClose}
          />
          <aside className="relative z-10 w-[272px] max-w-[85vw] h-full">
            {navContent}
          </aside>
        </div>
      ) : null}
    </>
  );
}

export function TopHeader({
  sectionLabel,
  activeModelName,
  showAnalyzeButton = true,
  onOpenMobileMenu,
  onOpenScanner,
  onRefreshAll,
  isRefreshing,
}: {
  sectionLabel: string;
  activeModelName: string | null;
  showAnalyzeButton?: boolean;
  onOpenMobileMenu: () => void;
  onOpenScanner: () => void;
  onRefreshAll: () => void;
  isRefreshing: boolean;
}) {
  return (
    <header className="sticky top-0 z-40 h-16 border-b border-[#1A2E27] bg-[#060908]/95 backdrop-blur px-4 sm:px-6 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          aria-label="Open navigation menu"
          onClick={onOpenMobileMenu}
          className="lg:hidden p-2 border border-[#1A2E27] text-[#D9F2E6] hover:bg-[#0F1714]"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h1 className="font-display text-lg sm:text-xl font-semibold text-[#D9F2E6] truncate whitespace-nowrap">
            {sectionLabel}
          </h1>
          <p className="hidden sm:block text-xs font-mono text-[#84A899] truncate">
            Active Model: {activeModelName ?? 'None selected'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onRefreshAll}
          disabled={isRefreshing}
          className="inline-flex items-center gap-2 px-3 py-2 border border-[#1A2E27] bg-[#0B110F] text-xs font-mono text-[#D9F2E6] hover:border-[#274A3E] hover:bg-[#0F1714] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          <Activity className={`h-3.5 w-3.5 text-[#29E3F5] ${isRefreshing ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">{isRefreshing ? 'Checking...' : 'Check Local AI'}</span>
          <span className="sm:hidden">{isRefreshing ? '...' : 'Refresh'}</span>
        </button>
        {showAnalyzeButton ? (
          <button
            type="button"
            onClick={onOpenScanner}
            className="hidden sm:inline-flex items-center gap-2 px-3.5 py-2 bg-[#34F5A5] text-[#04100B] text-xs font-mono font-semibold hover:bg-[#57F8B6] transition-colors whitespace-nowrap shrink-0"
          >
            <FolderSearch className="h-3.5 w-3.5" />
            Analyze Project
          </button>
        ) : null}
      </div>
    </header>
  );
}
