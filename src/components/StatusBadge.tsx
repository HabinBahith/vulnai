import type { ConnectionState, SeverityLevel } from '../types/vulnai';

export function ConnectionStatusText({
  state,
  labelOverride,
}: {
  state: ConnectionState;
  labelOverride?: string;
}) {
  const map: Record<ConnectionState, { color: string; symbol: string; text: string }> = {
    online: { color: 'text-[#34F5A5]', symbol: '■', text: 'CONNECTED' },
    checking: { color: 'text-[#F5B041]', symbol: '◆', text: 'CHECKING' },
    offline: { color: 'text-[#FF5470]', symbol: '□', text: 'OFFLINE' },
    error: { color: 'text-[#FF5470]', symbol: '▲', text: 'ERROR' },
  };
  const cfg = map[state];
  return (
    <span className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium tracking-wide whitespace-nowrap ${cfg.color}`}>
      <span aria-hidden="true" className="text-[10px] leading-none">{cfg.symbol}</span>
      <span>{labelOverride ?? cfg.text}</span>
    </span>
  );
}

export function SeverityText({ severity }: { severity: SeverityLevel }) {
  const colorMap: Record<SeverityLevel, string> = {
    Critical: 'text-[#FF5470]',
    High: 'text-[#F5B041]',
    Medium: 'text-[#29E3F5]',
    Low: 'text-[#34F5A5]',
    Info: 'text-[#84A899]',
  };
  return (
    <span className={`font-mono text-xs font-semibold uppercase tracking-wider whitespace-nowrap ${colorMap[severity]}`}>
      {severity}
    </span>
  );
}

export function SectionHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#1A2E27] pb-4">
      <div className="min-w-0">
        <h2 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-[#D9F2E6]">
          {title}
        </h2>
        {description ? (
          <p className="mt-1 text-sm text-[#84A899] max-w-3xl leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}
