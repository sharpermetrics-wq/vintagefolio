'use client';

import { useMemo, useState } from 'react';
import { Sparkles, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  COVER_PRESETS,
  COVER_PRESET_HINTS,
  COVER_PRESET_LABELS,
  OUT_OF_COVER_CREDITS,
  type CoverPreset,
} from '@/lib/cover-presets';
import { visiblePhotos } from '@/lib/visible-photos';
import type { ItemPhoto } from '@/lib/types';

interface CoverStudioProps {
  itemId: string;
  photos: ItemPhoto[];
  /** ledger.cover_credits from the session. */
  initialCredits: number;
  enabled: boolean;
  /** Receives the refreshed, signed gallery after a cover is made or undone. */
  onPhotos: (next: ItemPhoto[]) => void;
  className?: string;
}

interface MadeCover {
  photoId: string;
  before: string | undefined;
  after: string | undefined;
  preset: CoverPreset;
}

async function loadGallery(itemId: string): Promise<ItemPhoto[] | null> {
  const res = await fetch(`/api/photos/post-ready?itemId=${encodeURIComponent(itemId)}&photos=1`, { cache: 'no-store' });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { photos?: ItemPhoto[] } | null;
  return data?.photos ?? null;
}

/** The photo an AI cover is made from: the current cover if it is an original, else the first original. */
export function coverSourcePhoto(photos: ItemPhoto[]): ItemPhoto | undefined {
  const shown = visiblePhotos(photos);
  const originals = shown.filter((p) => p.kind === 'original');
  return originals.find((p) => p.is_cover) ?? originals[0];
}

export function CoverStudio({ itemId, photos, initialCredits, enabled, onPhotos, className }: CoverStudioProps) {
  const [preset, setPreset] = useState<CoverPreset>('linen');
  const [credits, setCredits] = useState(Math.max(0, initialCredits));
  const [busy, setBusy] = useState<'generate' | 'undo' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<MadeCover | null>(null);

  const source = useMemo(() => coverSourcePhoto(photos), [photos]);
  const outOfCredits = credits < 1;
  const canGenerate = enabled && !busy && Boolean(source) && !outOfCredits;

  const generate = async () => {
    if (!source || !canGenerate) return;
    setBusy('generate');
    setError(null);
    try {
      const res = await fetch('/api/photos/cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, sourcePhotoId: source.id, preset }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        photoId?: string;
        coverCredits?: number | null;
        photo?: ItemPhoto | null;
      };
      if (res.status === 402) {
        setCredits(0);
        setError(OUT_OF_COVER_CREDITS);
        return;
      }
      if (!res.ok || !data.photoId) {
        setError(data.error || 'Cover generation failed. Try again.');
        return;
      }
      setCredits((c) => (typeof data.coverCredits === 'number' ? data.coverCredits : Math.max(0, c - 1)));
      setMade({ photoId: data.photoId, before: source.signed_url, after: data.photo?.signed_url, preset });
      const gallery = await loadGallery(itemId);
      if (gallery) onPhotos(gallery);
    } catch {
      setError('Cover generation failed. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const undo = async () => {
    if (!made || busy) return;
    setBusy('undo');
    setError(null);
    try {
      const res = await fetch('/api/photos/cover/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, photoId: made.photoId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Could not undo the cover.');
        return;
      }
      setMade(null);
      const gallery = await loadGallery(itemId);
      if (gallery) onPhotos(gallery);
    } catch {
      setError('Could not undo the cover. Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby={`cover-studio-${itemId}`} className={cn('p-4 rounded-[20px] bg-surface shadow-e1 space-y-3', className)}>
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-forest" aria-hidden="true" />
        <h2 id={`cover-studio-${itemId}`} className="font-display text-[17px] font-semibold text-ink flex-1">
          Cover Studio
        </h2>
        <span
          className={cn(
            'inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold num',
            outOfCredits ? 'bg-sunken text-ink-3' : 'bg-forest-tint text-forest'
          )}
          aria-label={`${credits} cover credit${credits === 1 ? '' : 's'} left`}
        >
          {credits} credit{credits === 1 ? '' : 's'}
        </span>
      </div>
      <p className="text-[13px] text-ink-3">
        Swaps only the background behind your cover photo. The item, its marks and its wear stay exactly as shot.
      </p>

      <div role="radiogroup" aria-label="Cover background" className="grid grid-cols-3 gap-1.5">
        {COVER_PRESETS.map((key) => {
          const selected = preset === key;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={Boolean(busy)}
              onClick={() => setPreset(key)}
              title={COVER_PRESET_HINTS[key]}
              className={cn(
                'min-h-[44px] rounded-[8px] px-2 text-[13px] font-medium leading-tight transition-colors cursor-pointer disabled:opacity-50',
                selected
                  ? 'bg-forest-tint text-forest ring-1 ring-inset ring-forest'
                  : 'bg-paper text-ink-2 ring-1 ring-inset ring-line hover:text-ink'
              )}
            >
              {COVER_PRESET_LABELS[key]}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={generate}
        disabled={!canGenerate}
        className="w-full min-h-[44px] rounded-[8px] bg-forest text-white hover:bg-forest-2 font-semibold text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
      >
        <Sparkles className={cn('size-4', busy === 'generate' && 'animate-pulse')} />
        {busy === 'generate' ? 'Making your cover…' : 'Generate cover'}
      </button>
      {outOfCredits && (
        <p className="text-[13px] text-ink-3">You&apos;re out of cover credits, so new AI covers are paused.</p>
      )}
      {!source && !outOfCredits && <p className="text-[13px] text-ink-3">Add a photo first to make a cover.</p>}
      {error && (
        <p role="alert" className="text-[13px] text-crit">
          {error}
        </p>
      )}

      {made && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {[
              { label: 'Before', url: made.before },
              { label: COVER_PRESET_LABELS[made.preset], url: made.after },
            ].map(({ label, url }) => (
              <figure key={label} className="space-y-1">
                <div className="aspect-square rounded-[8px] bg-sunken overflow-hidden">
                  {url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={url} alt={`${label} cover`} className="size-full object-cover" />
                  )}
                </div>
                <figcaption className="text-[12px] text-ink-3 text-center">{label}</figcaption>
              </figure>
            ))}
          </div>
          <button
            type="button"
            onClick={undo}
            disabled={Boolean(busy)}
            className="w-full min-h-[44px] rounded-[8px] text-forest hover:bg-forest-tint font-semibold text-[14px] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Undo2 className="size-4" />
            {busy === 'undo' ? 'Undoing…' : 'Undo cover'}
          </button>
        </div>
      )}
    </section>
  );
}
