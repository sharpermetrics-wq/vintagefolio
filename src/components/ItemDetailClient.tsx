'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Check,
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  Tag,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  InventoryItem,
  isResearchResult,
  ItemPhoto,
  ListedOnEntry,
  ListingPlatform,
  PREDEFINED_AESTHETICS,
  ResearchJob,
  ResearchMode,
} from '@/lib/types';
import { useResearchRunner } from '@/lib/use-research-runner';
import { ResearchResultView } from './ResearchResultView';
import { PostReadyPhotos } from './PostReadyPhotos';
import { CoverStudio } from './CoverStudio';
import { mergeVisibleOrder, visiblePhotos } from '@/lib/visible-photos';
import {
  computeMargin,
  computeStaleDays,
  formatMoney,
  getActiveListingsNeedingDelist,
  isItemSold,
} from '@/lib/ledger';
import { putBackPatch } from '@/lib/sold';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { resizeImageToJpeg } from '@/lib/image-resize';
import { deletePhotoObjects, uploadPhotoObjects } from '@/lib/photo-upload';
import { signedUrlCache } from '@/lib/signed-url-cache';
import { computeContentHash, cn } from '@/lib/utils';
import { HangTag } from './HangTag';
import { AestheticLabel } from './AestheticLabel';
import { StaleBadge } from './StaleBadge';
import { readInventoryReturn, writeInventoryReturn } from '@/lib/inventory-return';
import { ebayCompsToListings } from '@/lib/comps';
import type { WorkspaceContext } from '@/lib/workspace';

interface ItemDetailClientProps {
  initialItem: InventoryItem;
  userEmail?: string | null;
  ledgerId: string;
  workspace: WorkspaceContext;
  /** ledger.cover_credits from the session (Cover Studio badge). */
  coverCredits?: number;
}

const PLATFORMS: { id: ListingPlatform; label: string; badge: string; bg: string }[] = [
  { id: 'marketplace', label: 'Marketplace', badge: 'M', bg: '#2A5675' },
  { id: 'ebay', label: 'eBay', badge: 'e', bg: '#8A5300' },
  { id: 'etsy', label: 'Etsy', badge: 'E', bg: '#9A3A1E' },
  { id: 'other', label: 'Other', badge: '+', bg: '#4A443B' },
];

function listingHref(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function ItemDetailClient({ initialItem, userEmail, ledgerId, workspace, coverCredits = 0 }: ItemDetailClientProps) {
  const router = useRouter();
  const [returnOrigin, setReturnOrigin] = useState<'/' | '/sold'>('/');
  useEffect(() => {
    const saved = readInventoryReturn();
    if (saved?.itemId === initialItem.id) {
      // Restoring the return origin after mount avoids a hydration mismatch on the
      // Back link; behaviour is asserted in inventory-return.test.tsx.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReturnOrigin(saved.origin);
      writeInventoryReturn({ ...saved, entered: true });
    } else {
      writeInventoryReturn(null);
    }
  }, [initialItem.id]);
  const [item, setItem] = useState<InventoryItem>(initialItem);
  const [photos, setPhotos] = useState<ItemPhoto[]>(initialItem.photos ?? []);
  const [activePhotoIdx, setActivePhotoIdx] = useState(() => Math.max(0, visiblePhotos(initialItem.photos).findIndex(photo => photo.is_cover)));
  const replacePhotoGallery = useCallback((next: ItemPhoto[]) => {
    setPhotos(next);
    setActivePhotoIdx(Math.max(0, visiblePhotos(next).findIndex(photo => photo.is_cover)));
  }, []);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<{ message: string; error: boolean } | null>(null);
  const saveResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveInFlight = useRef(false);
  const queuedPatch = useRef<Partial<InventoryItem> | null>(null);
  const latestPersist = useRef<((patch: Partial<InventoryItem>) => Promise<void>) | null>(null);

  useEffect(
    () => () => {
      if (saveResetTimer.current) clearTimeout(saveResetTimer.current);
    },
    []
  );

  const flashSaveState = (next: 'saved' | 'error', message: string) => {
    if (saveResetTimer.current) clearTimeout(saveResetTimer.current);
    setSaveState(next);
    setSaveToast({ message, error: next === 'error' });
    saveResetTimer.current = setTimeout(() => {
      setSaveToast(null);
      setSaveState((current) => (current === 'saved' ? 'idle' : current));
    }, 2500);
  };

  // Editable details
  const [title, setTitle] = useState(item.title);
  const [purchasePrice, setPurchasePrice] = useState(
    item.purchase_price !== null && item.purchase_price !== undefined
      ? String(item.purchase_price)
      : ''
  );
  const [askingPrice, setAskingPrice] = useState(
    item.asking_price !== null && item.asking_price !== undefined
      ? String(item.asking_price)
      : ''
  );
  const [storageLocation, setStorageLocation] = useState(item.storage_location ?? '');
  const [dateListed, setDateListed] = useState(item.date_listed ?? '');
  const [aesthetic, setAesthetic] = useState(item.assigned_aesthetic ?? 'Classic Vintage');
  const [description, setDescription] = useState(item.description ?? '');
  const [conditionNotes, setConditionNotes] = useState(item.condition_notes ?? '');
  const [listedOn, setListedOn] = useState<ListedOnEntry[]>(item.listed_on ?? []);

  // Sold inline form
  const [soldFormOpen, setSoldFormOpen] = useState(false);
  const [soldPriceInput, setSoldPriceInput] = useState(
    item.asking_price !== null && item.asking_price !== undefined
      ? String(item.asking_price)
      : ''
  );
  const [soldPlatformInput, setSoldPlatformInput] = useState<string>('marketplace');
  const [soldDateInput, setSoldDateInput] = useState(
    () => new Date().toISOString().slice(0, 10)
  );

  // Delete dialog
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteLock = useRef(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lastRequestedMode, setLastRequestedMode] = useState<ResearchMode>('fast');
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  const {
    isRunning: researchRunning,
    enqueueError,
    startResearch,
    getLatestJobForItem,
  } = useResearchRunner({
    onJobDone: (job: ResearchJob) => {
      const r = job.result;
      if (!isResearchResult(r)) return;
      const mappedComps = ebayCompsToListings(r.ebayComps, {
        idPrefix: job.id,
        itemId: item.id,
        ledgerId,
        capturedAt: r.finished_at,
        workspace,
      });

      setItem((prev) => ({
        ...prev,
        description: r.description,
        title: prev.title.trim() ? prev.title : r.description.slice(0, 80),
        assigned_aesthetic: r.assigned_aesthetic,
        aesthetic_auto: r.assigned_aesthetic,
        analysis_background: r.background,
        analysis_estimated_price: r.estimatedPrice,
        analysis_time_frame: r.timeFrame,
        analysis_rating: r.rating,
        analysis_profit_potential: r.profitPotential,
        analysis_recommended_platform: r.recommendedPlatform,
        comps: mappedComps,
        latest_research: job,
      }));

      setDescription(r.description);
      setAesthetic(r.assigned_aesthetic);
      if (!title.trim() && r.description !== 'UNKNOWN') {
        setTitle(r.description.slice(0, 80));
      }
      router.refresh();
    },
  });

  const activeResearchJob = getLatestJobForItem(item.id);
  const rawLatestResult =
    (activeResearchJob?.status === 'done' ? activeResearchJob.result : null) ??
    item.latest_research?.result ??
    null;
  const latestResult = isResearchResult(rawLatestResult) ? rawLatestResult : null;

  const handleRunResearch = (mode: ResearchMode) => {
    setLastRequestedMode(mode);
    void startResearch([item.id], mode);
  };

  const sold = isItemSold(item);
  const staleDays = computeStaleDays(dateListed, item.status);
  const margin = computeMargin(
    purchasePrice !== '' ? Number(purchasePrice) : null,
    sold
      ? item.sold_price ?? null
      : askingPrice !== ''
        ? Number(askingPrice)
        : null
  );

  const delistReminders = getActiveListingsNeedingDelist({
    status: item.status,
    sold_platform: item.sold_platform,
    listed_on: listedOn,
  });

  // Display list: originals replaced by a post-ready copy are hidden (see visible-photos.ts).
  const shownPhotos = useMemo(() => visiblePhotos(photos), [photos]);
  const activePhoto = shownPhotos[activePhotoIdx] ?? shownPhotos[0];
  const activeIsPostReady = activePhoto?.kind === 'enhanced' && activePhoto.background == null;
  // Generated copies don't consume one of the user's upload slots.
  const uploadSlots = 8 - photos.filter(photo => photo.kind !== 'enhanced' || photo.background != null).length;

  const persistUpdate = async (patch: Partial<InventoryItem>) => {
    if (!isSupabaseConfigured()) return;
    if (saveInFlight.current) {
      // Never drop a save (e.g. a platform toggle during an in-flight save):
      // queue it and run it with the latest state once the current one finishes.
      queuedPatch.current = { ...(queuedPatch.current ?? {}), ...patch };
      return;
    }
    saveInFlight.current = true;
    if (saveResetTimer.current) {
      clearTimeout(saveResetTimer.current);
      saveResetTimer.current = null;
    }
    setSaveToast(null);
    setSaveState('saving');
    setSaveError(null);

    try {
      const supabase = createClient();
      const merged = {
        title: patch.title ?? title.trim(),
        description: patch.description ?? description.trim(),
        date_listed: patch.date_listed ?? dateListed,
        purchase_price:
          patch.purchase_price !== undefined
            ? patch.purchase_price
            : purchasePrice !== ''
              ? Number(purchasePrice)
              : null,
        asking_price:
          patch.asking_price !== undefined
            ? patch.asking_price
            : askingPrice !== ''
              ? Number(askingPrice)
              : null,
        storage_location: patch.storage_location ?? storageLocation.trim(),
        condition_notes: patch.condition_notes ?? conditionNotes.trim(),
        assigned_aesthetic: patch.assigned_aesthetic ?? aesthetic,
        listed_on: patch.listed_on ?? listedOn,
        status: patch.status ?? item.status,
        sold_date: patch.sold_date !== undefined ? patch.sold_date : item.sold_date,
        sold_price: patch.sold_price !== undefined ? patch.sold_price : item.sold_price,
        sold_platform:
          patch.sold_platform !== undefined ? patch.sold_platform : item.sold_platform,
        updated_by: userEmail ?? item.updated_by ?? null,
      };

      const content_hash = await computeContentHash(merged);

      const { data, error } = await supabase
        .from('items')
        .update({ ...merged, content_hash })
        .eq('id', item.id)
        .select('*')
        .single();

      if (error || !data) {
        throw new Error(error?.message || 'Failed to save changes');
      }

      setItem((prev) => ({ ...prev, ...(data as InventoryItem) }));
      flashSaveState('saved', 'Changes saved');
      // The inventory list is client-cached for 30s; refresh so Back shows this save.
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Save failed';
      flashSaveState('error', message);
      setSaveError(message);
    } finally {
      saveInFlight.current = false;
      const queued = queuedPatch.current;
      if (queued) {
        queuedPatch.current = null;
        void latestPersist.current?.(queued);
      }
    }
  };
  useEffect(() => {
    latestPersist.current = persistUpdate;
  });

  const saving = saveState === 'saving';

  const handleTogglePlatform = async (platform: ListingPlatform) => {
    const existing = listedOn.find((e) => e.platform === platform);
    const today = new Date().toISOString().slice(0, 10);
    let next: ListedOnEntry[];

    if (existing && existing.listed_at && !existing.delisted_at) {
      next = listedOn.map((e) =>
        e.platform === platform ? { ...e, delisted_at: today } : e
      );
    } else if (existing) {
      next = listedOn.map((e) =>
        e.platform === platform
          ? { ...e, listed_at: today, delisted_at: null }
          : e
      );
    } else {
      next = [...listedOn, { platform, listed_at: today, delisted_at: null }];
    }

    setListedOn(next);
    await persistUpdate({ listed_on: next });
  };

  const handlePlatformFieldChange = (
    platform: ListingPlatform,
    field: 'url' | 'other_name',
    value: string
  ) => {
    const existing = listedOn.find((e) => e.platform === platform);
    const next = existing
      ? listedOn.map((e) => (e.platform === platform ? { ...e, [field]: value } : e))
      : [...listedOn, { platform, [field]: value }];
    setListedOn(next);
  };

  const handleMarkDelisted = async (platform: ListingPlatform) => {
    const today = new Date().toISOString().slice(0, 10);
    const next = listedOn.map((e) =>
      e.platform === platform ? { ...e, delisted_at: today } : e
    );
    setListedOn(next);
    await persistUpdate({ listed_on: next });
  };

  const handleConfirmSold = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = soldPriceInput !== '' ? Number(soldPriceInput) : 0;
    await persistUpdate({
      status: 'sold',
      sold_price: price,
      sold_platform: soldPlatformInput,
      sold_date: soldDateInput,
    });
    setSoldFormOpen(false);
  };

  const handlePutBack = async () => {
    if (
      !window.confirm(
        'Sale fell through? This puts the item back in unsold inventory and clears the sold price and date.'
      )
    ) {
      return;
    }
    await persistUpdate(putBackPatch());
    setSoldFormOpen(false);
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0 || !isSupabaseConfigured()) return;

    const remaining = Math.max(0, uploadSlots);
    const toUpload = files.slice(0, remaining);
    if (toUpload.length === 0) return;

    setUploadingPhoto(true);
    setSaveError(null);

    try {
      const supabase = createClient();
      const added: ItemPhoto[] = [];

      for (let i = 0; i < toUpload.length; i += 1) {
        const { blob } = await resizeImageToJpeg(toUpload[i], 1600, 0.85);
        const { path, thumbPath } = await uploadPhotoObjects(ledgerId, { itemId: item.id }, blob);

        const sortOrder = photos.length + i;
        const isCover = photos.length === 0 && i === 0;

        const { data: row, error: rowErr } = await supabase
          .from('item_photos')
          .insert({
            item_id: item.id,
            ledger_id: ledgerId,
            storage_path: path,
            thumb_path: thumbPath,
            sort_order: sortOrder,
            is_cover: isCover,
            kind: 'original',
          })
          .select('*')
          .single();

        if (rowErr || !row) {
          await deletePhotoObjects([path, thumbPath]);
          throw new Error(rowErr?.message || 'Photo save failed');
        }

        const signed = await signedUrlCache.get([path, thumbPath]);

        added.push({
          ...(row as ItemPhoto),
          signed_url: signed[path],
          thumb_url: (thumbPath && signed[thumbPath]) || signed[path],
        });
      }

      setPhotos((prev) => [...prev, ...added]);
      setActivePhotoIdx(shownPhotos.length);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSetCover = async (photoId: string) => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    const updated = photos.map((p) => ({ ...p, is_cover: p.id === photoId }));
    setPhotos(updated);
    await Promise.all(
      updated.map((p) =>
        supabase.from('item_photos').update({ is_cover: p.is_cover }).eq('id', p.id)
      )
    );
  };

  const handleMovePhoto = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= shownPhotos.length || !isSupabaseConfigured()) return;

    const copy = [...shownPhotos];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    // Hidden originals stay right before their post-ready copy so Undo restores them in place.
    const reindexed = mergeVisibleOrder(photos, copy);
    setPhotos(reindexed);
    setActivePhotoIdx(targetIdx);

    const supabase = createClient();
    await Promise.all(
      reindexed.map((p) =>
        supabase.from('item_photos').update({ sort_order: p.sort_order }).eq('id', p.id)
      )
    );
  };

  const handleRemovePhoto = async (photoId: string) => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    await supabase
      .from('item_photos')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', photoId);

    const remaining = photos.filter((p) => p.id !== photoId);
    const remainingShown = visiblePhotos(remaining);
    if (remainingShown.length > 0 && !remainingShown.some((p) => p.is_cover)) {
      const nextCover = remainingShown[0].id;
      const at = remaining.findIndex((p) => p.id === nextCover);
      remaining[at] = { ...remaining[at], is_cover: true };
      await supabase
        .from('item_photos')
        .update({ is_cover: true })
        .eq('id', nextCover);
    }
    setPhotos(remaining);
    setActivePhotoIdx(0);
  };

  const handleSoftDelete = async () => {
    if (deleteLock.current) return;
    deleteLock.current = true;
    setDeletePending(true);
    setDeleteError(null);
    try {
      if (!isSupabaseConfigured()) throw new Error('Service is not configured');
      const { data, error } = await createClient()
        .from('items')
        .update({ deleted_at: new Date().toISOString(), updated_by: userEmail ?? null })
        .eq('id', item.id)
        .select('id');
      if (error) throw new Error(error.message);
      if (data?.length !== 1 || data[0].id !== item.id) throw new Error('Could not confirm deletion. The item may have changed or you may not have access.');
      router.push('/');
      router.refresh();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete item. Please try again.');
    } finally {
      deleteLock.current = false;
      setDeletePending(false);
    }
  };

  return (
    <div className="py-4 lg:py-6 pb-24 lg:pb-6">
      {/* Topbar */}
      <header className="flex items-center gap-3 pb-4">
        <Link
          href={returnOrigin}
          aria-label={returnOrigin === '/sold' ? 'Back to Sold Vault' : 'Back to inventory'}
          className="size-11 lg:-m-0.5 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken active:bg-sunken active:opacity-70"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div className="flex-1 min-w-0">
          <AestheticLabel aesthetic={aesthetic} />
        </div>
        <span
          role="status"
          aria-live="polite"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium border',
            saveState === 'idle' && 'bg-surface border-line text-ink-3',
            saveState === 'saved' && 'bg-surface border-line text-ink-2',
            saveState === 'saving' && 'bg-info-tint border-info/20 text-info',
            saveState === 'error' && 'bg-crit-tint border-crit/20 text-crit'
          )}
        >
          {saveState === 'idle' && 'Ready'}
          {saveState === 'saved' && (
            <>
              <Check className="size-3.5 text-pos" />
              Saved
            </>
          )}
          {saveState === 'saving' && (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              Saving…
            </>
          )}
          {saveState === 'error' && 'Not saved · Retry'}
        </span>
      </header>

      {saveError && (
        <div role="alert" className="mb-4 rounded-[12px] bg-crit-tint p-3 text-[14px] text-crit flex items-center justify-between gap-3">
          <span>{saveError}</span>
          <button
            type="button"
            disabled={saving}
            onClick={() => persistUpdate({})}
            className="shrink-0 min-h-[44px] lg:min-h-[36px] rounded-[8px] border border-crit/30 px-3 text-[13px] font-medium cursor-pointer disabled:opacity-60"
          >
            Retry
          </button>
        </div>
      )}

      {saveToast && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'fixed bottom-[calc(84px+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-40 rounded-full px-4 py-2 text-[14px] font-medium shadow-e3 lg:bottom-6',
            saveToast.error ? 'bg-crit text-white' : 'bg-ink text-white'
          )}
        >
          {saveToast.message}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10 lg:items-start">
        {/* Left: Photos */}
        <section aria-label="Photos" className="min-w-0 lg:sticky lg:top-6 space-y-3">
          <div
            onTouchStart={(e) => setTouchStartX(e.touches[0]?.clientX ?? null)}
            onTouchEnd={(e) => {
              if (touchStartX === null || shownPhotos.length <= 1) return;
              const endX = e.changedTouches[0]?.clientX ?? touchStartX;
              const delta = endX - touchStartX;
              if (delta < -40) {
                setActivePhotoIdx((idx) => (idx + 1) % shownPhotos.length);
              } else if (delta > 40) {
                setActivePhotoIdx((idx) => (idx - 1 + shownPhotos.length) % shownPhotos.length);
              }
              setTouchStartX(null);
            }}
            className="relative aspect-square w-full overflow-hidden rounded-[20px] bg-sunken outline outline-1 -outline-offset-1 outline-ink/10 touch-pan-y"
          >
            {activePhoto?.signed_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={activePhoto.signed_url}
                alt={item.title || item.item_number}
                className={cn('h-full w-full', activeIsPostReady ? 'object-contain' : 'object-cover')}
              />
            ) : (
              <div className="h-full w-full flex items-center justify-center text-ink-3 font-mono text-[13px]">
                No photos yet
              </div>
            )}

            {activePhoto?.kind === 'enhanced' && (
              <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-[6px] bg-info-tint text-info px-2.5 py-1 text-[12px] font-semibold">
                <Wand2 className="size-3.5" />
                {activeIsPostReady ? 'Post-ready' : 'Background edited · item untouched'}
              </span>
            )}
          </div>

          {/* Thumbnails + basic controls */}
          <div className="flex items-center gap-2 overflow-x-auto py-1">
            {shownPhotos.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                aria-current={idx === activePhotoIdx ? 'true' : undefined}
                onClick={() => setActivePhotoIdx(idx)}
                className={cn(
                  'relative size-[64px] shrink-0 rounded-[8px] overflow-hidden bg-sunken cursor-pointer',
                  idx === activePhotoIdx && 'ring-2 ring-forest ring-offset-2 ring-offset-paper'
                )}
              >
                {(p.thumb_url ?? p.signed_url) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.thumb_url ?? p.signed_url}
                    alt={`Photo ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                )}
                {p.is_cover && (
                  <span className="absolute left-1 top-1 size-4 rounded-full bg-forest text-white flex items-center justify-center">
                    <Star className="size-2.5 fill-current" />
                  </span>
                )}
              </button>
            ))}

            {uploadSlots > 0 && (
              <label className="size-[64px] shrink-0 rounded-[8px] border border-dashed border-line-strong bg-surface hover:bg-sunken flex flex-col items-center justify-center text-ink-2 cursor-pointer text-[11px] gap-1">
                <Camera className="size-4" />
                <span>{uploadingPhoto ? '…' : 'Camera'}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  disabled={uploadingPhoto}
                  onChange={handlePhotoUpload}
                  className="sr-only"
                />
              </label>
            )}
            {uploadSlots > 0 && (
              <label className="size-[64px] shrink-0 rounded-[8px] border border-dashed border-line-strong bg-surface hover:bg-sunken flex flex-col items-center justify-center text-ink-2 cursor-pointer text-[11px] gap-1">
                <Upload className="size-4" />
                <span>{uploadingPhoto ? '…' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={uploadingPhoto}
                  onChange={handlePhotoUpload}
                  className="sr-only"
                />
              </label>
            )}
          </div>

          {activePhoto && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleMovePhoto(activePhotoIdx, -1)}
                disabled={activePhotoIdx === 0}
                aria-label="Move photo left"
                className="min-h-[44px] lg:min-h-[36px] rounded-[8px] border border-line bg-surface px-2.5 text-[13px] text-ink-2 hover:bg-sunken disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="size-4" />
                Left
              </button>
              <button
                type="button"
                onClick={() => handleMovePhoto(activePhotoIdx, 1)}
                disabled={activePhotoIdx >= shownPhotos.length - 1}
                aria-label="Move photo right"
                className="min-h-[44px] lg:min-h-[36px] rounded-[8px] border border-line bg-surface px-2.5 text-[13px] text-ink-2 hover:bg-sunken disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                Right
                <ChevronRight className="size-4" />
              </button>
              {!activePhoto.is_cover && (
                <button
                  type="button"
                  onClick={() => handleSetCover(activePhoto.id)}
                  className="min-h-[44px] lg:min-h-[36px] rounded-[8px] border border-line bg-surface px-3 text-[13px] text-ink hover:bg-sunken inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Star className="size-3.5" />
                  Make cover
                </button>
              )}
              <button
                type="button"
                onClick={() => handleRemovePhoto(activePhoto.id)}
                className="min-h-[44px] lg:min-h-[36px] rounded-[8px] border border-line bg-surface px-3 text-[13px] text-crit hover:bg-crit-tint/40 inline-flex items-center gap-1.5 ml-auto cursor-pointer"
              >
                <Trash2 className="size-3.5" />
                Remove
              </button>
            </div>
          )}
          <PostReadyPhotos key={item.id} itemId={item.id} enabled={isSupabaseConfigured()}
            photos={photos} uploading={uploadingPhoto} onPhotos={replacePhotoGallery} />
          <CoverStudio itemId={item.id} photos={photos} initialCredits={coverCredits}
            enabled={isSupabaseConfigured() && !uploadingPhoto} onPhotos={replacePhotoGallery} />
        </section>

        {/* Right: Content */}
        <div className="min-w-0 space-y-5">
          {/* Head */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <HangTag code={item.item_number} size="lg" />
              <AestheticLabel aesthetic={aesthetic} />
              {sold ? (
                <span className="inline-flex items-center gap-1 rounded-[4px] bg-pos-tint text-pos px-2 py-0.5 text-[12px] font-semibold">
                  <Check className="size-3.5" />
                  Sold
                </span>
              ) : (
                <StaleBadge days={staleDays} />
              )}
            </div>
            <h1 className="font-display text-[24px] lg:text-[28px] leading-[32px] font-medium text-ink">
              {title || item.item_number}
            </h1>
            {(item.created_by || item.updated_by) && (
              <p className="text-[13px] text-ink-3">
                {item.created_by ? `Added by ${item.created_by}` : ''}
                {item.created_by && item.updated_by ? ' · ' : ''}
                {item.updated_by ? `edited by ${item.updated_by}` : ''}
              </p>
            )}
          </div>

          {/* Money strip */}
          <div className="grid grid-cols-3 gap-px bg-line rounded-[12px] overflow-hidden border border-line">
            <div className="bg-surface p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">
                Paid
              </div>
              <div className="font-display text-[20px] font-medium tabular-nums text-ink">
                {purchasePrice !== '' ? formatMoney(Number(purchasePrice)) : '—'}
              </div>
            </div>
            <div className="bg-surface p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">
                {sold ? 'Sold' : 'Asking'}
              </div>
              <div className="font-display text-[20px] font-medium tabular-nums text-ink">
                {sold && item.sold_price !== null && item.sold_price !== undefined
                  ? formatMoney(Number(item.sold_price))
                  : askingPrice !== ''
                    ? formatMoney(Number(askingPrice))
                    : '—'}
              </div>
            </div>
            <div className="bg-surface p-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">
                Margin
              </div>
              <div
                className={cn(
                  'font-display text-[20px] font-medium tabular-nums',
                  margin !== null && margin >= 0 ? 'text-pos' : 'text-crit'
                )}
              >
                {margin !== null ? formatMoney(margin, true) : '—'}
              </div>
            </div>
          </div>

          {/* Research & Comparable Listings Panel */}
          <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Wand2 className="size-4 text-ink-2" />
              <h2 className="text-[17px] font-semibold text-ink flex-1">Research</h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={researchRunning || photos.length === 0}
                  onClick={() => handleRunResearch('fast')}
                  className="min-h-[36px] rounded-[8px] bg-forest hover:bg-forest/90 text-white px-3 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {researchRunning && lastRequestedMode === 'fast' ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="size-3.5" />
                  )}
                  Fast
                </button>
                <button
                  type="button"
                  disabled={researchRunning || photos.length === 0}
                  onClick={() => handleRunResearch('detailed')}
                  className="min-h-[36px] rounded-[8px] border border-line-strong bg-paper hover:bg-sunken text-ink px-3 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {researchRunning && lastRequestedMode === 'detailed' ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="size-3.5 text-forest" />
                  )}
                  Detailed
                </button>
              </div>
            </div>

            {photos.length === 0 && (
              <p className="text-[13px] text-ink-3">
                Add at least one photo to run Fast or Detailed research.
              </p>
            )}

            {/* Progress state while running */}
            {activeResearchJob &&
              (activeResearchJob.status === 'queued' ||
                activeResearchJob.status === 'running') && (
                <div
                  role="status"
                  className="rounded-[12px] bg-sunken border border-line p-3 space-y-2"
                >
                  <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                    <Loader2 className="size-4 animate-spin text-forest" />
                    <span>
                      {activeResearchJob.status === 'queued'
                        ? 'Queued…'
                        : `Working (${activeResearchJob.mode === 'detailed' ? 'detailed' : 'fast'} mode)…`}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-line overflow-hidden">
                    <div
                      className={cn(
                        'h-full rounded-full bg-forest transition-all duration-500',
                        activeResearchJob.status === 'queued' ? 'w-1/3' : 'w-3/4'
                      )}
                    />
                  </div>
                </div>
              )}

            {/* Error state (never silent) */}
            {(enqueueError || activeResearchJob?.status === 'failed') && (
              <div
                role="alert"
                className="rounded-[12px] bg-crit-tint p-3 text-[13px] text-crit flex items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                  <span>
                    {enqueueError ||
                      activeResearchJob?.error ||
                      'Research failed. Please try again.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleRunResearch(lastRequestedMode)}
                  className="shrink-0 min-h-[32px] rounded-[6px] bg-surface border border-crit/30 px-2.5 text-[12px] font-semibold text-crit hover:bg-paper inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="size-3" />
                  Retry
                </button>
              </div>
            )}

            <ResearchResultView
              itemForDefaults={item}
              latestResult={latestResult}
            />
          </section>

          {/* Listed-on Tracker & Mark Sold */}
          <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-4">
            <div className="flex items-center gap-2">
              <Tag className="size-4 text-ink-2" />
              <h2 className="text-[17px] font-semibold text-ink flex-1">Listed on</h2>
              <span className="text-[13px] text-ink-3 tabular-nums">
                {listedOn.filter((e) => e.listed_at && !e.delisted_at).length} of 4 live
              </span>
              <Link
                href={`/item/${item.id}/listings`}
                className="min-h-[36px] px-3 rounded-[8px] bg-forest hover:bg-forest-2 text-white text-[13px] font-semibold inline-flex items-center gap-1.5"
              >
                Write listings
              </Link>
            </div>

            {delistReminders.length > 0 && (
              <div
                role="alert"
                className="rounded-[12px] bg-crit-tint p-3.5 text-crit text-[14px] flex items-start gap-2.5"
              >
                <AlertTriangle className="size-5 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">
                    Sold on {item.sold_platform || 'another platform'}. Delist it elsewhere.
                  </p>
                  <p className="mt-0.5 text-[13px]">
                    Still live on{' '}
                    <strong>
                      {delistReminders.map((r) => r.other_name || r.platform).join(', ')}
                    </strong>
                    . Mark them delisted once removed.
                  </p>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {PLATFORMS.map((p) => {
                const entry = listedOn.find((e) => e.platform === p.id);
                const isLive = Boolean(entry?.listed_at && !entry?.delisted_at);
                const soldHere = sold && item.sold_platform === p.id;
                const needsDelist = sold && isLive && !soldHere;
                const href = listingHref(entry?.url);

                return (
                  <div
                    key={p.id}
                    className={cn(
                      'rounded-[12px] p-3 space-y-2',
                      needsDelist ? 'bg-crit-tint' : 'bg-paper'
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="size-7 rounded-[6px] text-white font-bold text-[12px] flex items-center justify-center shrink-0"
                        style={{ backgroundColor: p.bg }}
                      >
                        {p.badge}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-medium text-ink">{p.label}</div>
                        <div
                          className={cn(
                            'text-[12px]',
                            needsDelist
                              ? 'text-crit font-semibold'
                              : soldHere
                                ? 'text-pos font-medium'
                                : 'text-ink-3'
                          )}
                        >
                          {soldHere
                            ? `Sold here · ${item.sold_date}`
                            : needsDelist
                              ? 'Still live. Delist now.'
                              : isLive
                                ? `Live · since ${entry?.listed_at}`
                                : entry?.delisted_at
                                  ? `Delisted · ${entry.delisted_at}`
                                  : 'Not listed'}
                        </div>
                      </div>

                      {needsDelist ? (
                        <button
                          type="button"
                          onClick={() => handleMarkDelisted(p.id)}
                          className="min-h-[36px] rounded-[8px] bg-crit text-white px-3 text-[13px] font-medium cursor-pointer"
                        >
                          Mark delisted
                        </button>
                      ) : (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isLive}
                          aria-label={`Toggle ${p.label} listing`}
                          onClick={() => handleTogglePlatform(p.id)}
                          className={cn(
                            'relative w-11 h-[26px] rounded-full transition-colors duration-200 cursor-pointer shrink-0',
                            isLive ? 'bg-forest' : 'bg-line-strong'
                          )}
                        >
                          <span
                            className={cn(
                              'absolute top-[3px] left-[3px] size-5 rounded-full bg-white shadow transition-transform duration-200',
                              isLive && 'translate-x-[18px]'
                            )}
                          />
                        </button>
                      )}
                    </div>

                    {href && (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] items-center text-[13px] font-semibold text-forest underline"
                      >Open listing</a>
                    )}

                    {isLive && (
                      <div className="grid gap-2 sm:grid-cols-2 pt-1">
                        {p.id === 'other' && (
                          <input
                            type="text"
                            placeholder="Platform name (e.g. Poshmark)"
                            value={entry?.other_name ?? ''}
                            onChange={(e) =>
                              handlePlatformFieldChange(p.id, 'other_name', e.target.value)
                            }
                            onBlur={() => persistUpdate({ listed_on: listedOn })}
                            className="min-h-[36px] rounded-[6px] border border-line bg-surface px-2.5 text-[14px] text-ink"
                          />
                        )}
                        <input
                          type="url"
                          placeholder="Listing URL (optional)"
                          value={entry?.url ?? ''}
                          onChange={(e) =>
                            handlePlatformFieldChange(p.id, 'url', e.target.value)
                          }
                          onBlur={() => persistUpdate({ listed_on: listedOn })}
                          className={cn(
                            'min-h-[36px] rounded-[6px] border border-line bg-surface px-2.5 text-[14px] text-ink',
                            p.id !== 'other' && 'sm:col-span-2'
                          )}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {sold && (
              <button
                type="button"
                onClick={handlePutBack}
                className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper hover:bg-sunken text-ink font-medium text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Undo2 className="size-4" />
                Sale fell through — put back
              </button>
            )}

            {!sold && !soldFormOpen && (
              <button
                type="button"
                onClick={() => setSoldFormOpen(true)}
                className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper hover:bg-sunken text-ink font-medium text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Check className="size-4" />
                Mark as sold
              </button>
            )}

            {soldFormOpen && (
              <form
                onSubmit={handleConfirmSold}
                className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-line"
              >
                <label className="block">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                    Sold for ({workspace.currency})
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    required
                    inputMode="decimal"
                    value={soldPriceInput}
                    onChange={(e) => setSoldPriceInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] tabular-nums"
                  />
                </label>

                <label className="block">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                    Sold on
                  </span>
                  <select
                    value={soldPlatformInput}
                    onChange={(e) => setSoldPlatformInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px]"
                  >
                    <option value="marketplace">Marketplace</option>
                    <option value="ebay">eBay</option>
                    <option value="etsy">Etsy</option>
                    <option value="in_person">In person</option>
                    <option value="other">Other</option>
                  </select>
                </label>

                <label className="block">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                    Sold date
                  </span>
                  <input
                    type="date"
                    required
                    value={soldDateInput}
                    onChange={(e) => setSoldDateInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px]"
                  />
                </label>

                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    className="flex-1 min-h-[44px] lg:min-h-[42px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-medium text-[14px] cursor-pointer"
                  >
                    Confirm sale
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoldFormOpen(false)}
                    className="min-h-[44px] lg:min-h-[42px] rounded-[8px] border border-line px-3 text-[14px] text-ink-2 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* Details Form */}
          <section className="rounded-[20px] bg-surface p-5 shadow-e1 border border-line space-y-4">
            <h2 className="text-[17px] font-semibold text-ink">Details</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block sm:col-span-2">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Title
                </span>
                <input
                  type="text"
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px]"
                />
              </label>

              <label className="block">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Paid ({workspace.currency})
                </span>
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={purchasePrice}
                  onChange={(e) => setPurchasePrice(e.target.value)}
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] tabular-nums"
                />
              </label>

              <label className="block">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Asking ({workspace.currency})
                </span>
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={askingPrice}
                  onChange={(e) => setAskingPrice(e.target.value)}
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px] tabular-nums"
                />
              </label>

              <label className="block">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Storage location
                </span>
                <input
                  type="text"
                  value={storageLocation}
                  onChange={(e) => setStorageLocation(e.target.value)}
                  placeholder="Bin B3, Shelf 2..."
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px]"
                />
              </label>

              <label className="block">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Date listed
                </span>
                <input
                  type="date"
                  value={dateListed}
                  onChange={(e) => setDateListed(e.target.value)}
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px]"
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Aesthetic
                </span>
                <select
                  value={aesthetic}
                  onChange={(e) => setAesthetic(e.target.value)}
                  className="w-full min-h-[44px] rounded-[8px] border border-line-strong bg-paper px-3 text-[16px]"
                >
                  {PREDEFINED_AESTHETICS.map((a) => (
                    <option key={a} value={a}>
                      {a}
                      {item.aesthetic_auto === a ? ' (suggested)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block sm:col-span-2">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Description
                </span>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-[8px] border border-line-strong bg-paper p-3 text-[16px]"
                />
              </label>

              <label className="block sm:col-span-2">
                <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2 mb-1">
                  Condition notes (private)
                </span>
                <textarea
                  rows={2}
                  value={conditionNotes}
                  onChange={(e) => setConditionNotes(e.target.value)}
                  className="w-full rounded-[8px] border border-line-strong bg-paper p-3 text-[16px]"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => persistUpdate({})}
                disabled={saving}
                className="min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-medium text-[15px] px-5 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {saving && <Loader2 className="size-4 animate-spin" />}
                {saving ? 'Saving…' : 'Save changes'}
              </button>

              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="min-h-[44px] lg:min-h-[40px] rounded-[8px] px-3 text-[14px] text-crit hover:bg-crit-tint/40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="size-4" />
                Delete item
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Sticky mobile Save bar */}
      <div className="fixed bottom-[calc(60px+env(safe-area-inset-bottom))] left-0 right-0 z-20 bg-surface/95 backdrop-blur border-t border-line px-4 py-3 lg:hidden">
        <button
          type="button"
          onClick={() => persistUpdate({})}
          disabled={saving}
          className="w-full min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-semibold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {saving && <Loader2 className="size-4 animate-spin" />}
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>

      {/* Confirm soft delete dialog */}
      {confirmDeleteOpen && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="del-title"
          className="fixed inset-0 z-50 bg-ink/40 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-[20px] bg-surface p-6 shadow-e3 space-y-4">
            <h2 id="del-title" className="font-display text-[20px] font-medium text-ink">
              Delete {item.item_number}?
            </h2>
            <p className="text-[14px] text-ink-2">
              This removes the item from your active inventory (soft delete).
            </p>
            {deleteError && <p role="alert" className="text-[14px] text-crit">{deleteError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deletePending}
                onClick={() => { setConfirmDeleteOpen(false); setDeleteError(null); }}
                className="min-h-[44px] lg:min-h-[40px] rounded-[8px] border border-line-strong px-4 text-[14px] font-medium text-ink cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletePending}
                onClick={handleSoftDelete}
                className="min-h-[44px] lg:min-h-[40px] rounded-[8px] bg-crit text-white px-4 text-[14px] font-medium cursor-pointer"
              >
                {deletePending ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
