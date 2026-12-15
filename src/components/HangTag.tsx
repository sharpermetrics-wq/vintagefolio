import { cn } from '@/lib/utils';

interface HangTagProps {
  code: string;
  size?: 'sm' | 'lg';
  tone?: 'day' | 'night';
  className?: string;
}

export function HangTag({
  code,
  size = 'sm',
  tone = 'day',
  className,
}: HangTagProps) {
  return (
    <span
      className={cn(
        'relative inline-flex items-center rounded-r-[4px] font-mono font-medium tabular-nums select-none',
        '[clip-path:polygon(7px_0,100%_0,100%_100%,7px_100%,0_50%)]',
        size === 'lg' ? 'h-[26px] pl-[20px] pr-2.5 text-[13px]' : 'h-[22px] pl-[18px] pr-2 text-[12px]',
        tone === 'night'
          ? 'bg-brass-night text-night'
          : 'bg-brass-tint text-ink',
        className
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute left-[7px] size-[6px] rounded-full ring-[1.5px]',
          tone === 'night'
            ? 'ring-night bg-night-2'
            : 'ring-brass bg-paper'
        )}
      />
      {code}
    </span>
  );
}
