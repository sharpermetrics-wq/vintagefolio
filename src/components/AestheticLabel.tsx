import { AESTHETIC_SWATCHES, AestheticName } from '@/lib/types';
import { cn } from '@/lib/utils';

interface AestheticLabelProps {
  aesthetic?: string | null;
  className?: string;
  showDotOnly?: boolean;
}

export function AestheticLabel({
  aesthetic,
  className,
  showDotOnly = false,
}: AestheticLabelProps) {
  const name = (aesthetic || 'Classic Vintage') as AestheticName;
  const swatch = AESTHETIC_SWATCHES[name] ?? AESTHETIC_SWATCHES['Classic Vintage'];

  if (showDotOnly) {
    return (
      <span
        aria-hidden
        className={cn('inline-block size-2 rounded-full shrink-0', className)}
        style={{ backgroundColor: swatch.ink }}
      />
    );
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-[13px] font-medium',
        className
      )}
      style={{ color: swatch.ink }}
    >
      <span
        aria-hidden
        className="inline-block size-2 rounded-full shrink-0"
        style={{ backgroundColor: swatch.ink }}
      />
      <span>{name}</span>
    </span>
  );
}
