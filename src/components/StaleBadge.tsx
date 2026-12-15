import { Clock } from 'lucide-react';
import { getStaleTier } from '@/lib/ledger';
import { cn } from '@/lib/utils';

interface StaleBadgeProps {
  days: number;
  className?: string;
}

export function StaleBadge({ days, className }: StaleBadgeProps) {
  const tier = getStaleTier(days);
  if (tier === 'none') return null;

  const label = tier === '90' ? '90d+' : tier === '60' ? '60d' : '30d';

  return (
    <span
      title={`Listed ${days} days with no sale`}
      className={cn(
        'inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] leading-[14px] font-semibold tabular-nums',
        tier === '30' && 'bg-warn-tint text-warn border border-warn/30',
        tier === '60' && 'bg-risk-tint text-risk',
        tier === '90' && 'bg-crit text-white',
        className
      )}
    >
      <Clock className="size-3 shrink-0" strokeWidth={2} aria-hidden />
      <span>{label}</span>
      <span className="sr-only"> stale, listed {days} days</span>
    </span>
  );
}
