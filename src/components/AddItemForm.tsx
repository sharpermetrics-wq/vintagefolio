'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  Camera,
  Upload,
  Trash2,
  Star,
  Sparkles,
  Loader2,
  AlertTriangle,
  RotateCcw,
  Check,
  Plus,
} from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import {
  CompListing,
  isResearchResult,
  ResearchJob,
  ResearchMode,
  ResearchResult,
} from '@/lib/types';
import { makeDraftItemNumber } from '@/lib/drafts';
import { computeNextItemNumber } from '@/lib/staging';
import { resizeImageToJpeg } from '@/lib/image-resize';
import { useResearchRunner } from '@/lib/use-research-runner';
import { computeContentHash, cn } from '@/lib/utils';
import { hashImageBlob } from '@/lib/dhash-browser';
import { deletePhotoObjects, uploadItemPhoto } from '@/lib/photo-upload';
import {
  buildTextProbe,
  fetchPhotoMatches,
  fetchTextMatches,
  mergeMatches,
  signThumbPaths,
  visibleMatches,
  type DupeMatch,
} from '@/lib/dupes';
import { DuplicateBanner } from './DuplicateBanner';
import { ItemDetailsFields, PurchaseFields, type ItemFormValues } from './ItemDetailsFields';
import { ResearchResultView } from './ResearchResultView';
import { ebayCompsToListings } from '@/lib/comps';
import type { WorkspaceContext } from '@/lib/workspace';

interface AddItemFormProps {
  suggestedItemNumber: string;
  userEmail?: string | null;
  ledgerId: string;
  workspace: WorkspaceContext;
  stagedCount?: number;
  showStagingLink?: boolean;
}

interface PendingPhoto {
  id: string;
  previewUrl: string;
  blob: Blob;
  dhash?: string | null;
  uploadedPath?: string;
}

export function AddItemForm({
  suggestedItemNumber,
  userEmail,
  ledgerId,
  workspace,
  stagedCount = 0,
  showStagingLink = false,
}: AddItemFormProps) {
  const router = useRouter();
  const [itemNumber, setItemNumber] = useState(suggestedItemNumber);
  const [title, setTitle] = useState('');
  const [aesthetic, setAesthetic] = useState<string>('Classic Vintage');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [askingPrice, setAskingPrice] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const [dateListed, setDateListed] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [conditionNotes, setConditionNotes] = useState('');
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);

  // Scan / draft state
  const [scanMode, setScanMode] = useState<ResearchMode>('fast');
  const [draftId, setDraftId] = useState<string | null>(null);
  const [uploadedPaths, setUploadedPaths] = useState<string[]>([]);
  const [scanPreparerRunning, setScanPreparerRunning] = useState(false);
  const [scanResult, setScanResult] = useState<ResearchResult | null>(null);
  const [scanComps, setScanComps] = useState<CompListing[]>([]);
  const [aestheticAuto, setAestheticAuto] = useState<string | null>(null);

  // Duplicate checks (warn, never block)
  const [photoMatches, setPhotoMatches] = useState<DupeMatch[]>([]);
  const [textMatches, setTextMatches] = useState<DupeMatch[]>([]);
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const photoCheckSeq = useRef(0);
  const draftIdRef = useRef<string | null>(null);
  const titleRef = useRef('');
  useEffect(() => {
    draftIdRef.current = draftId;
  }, [draftId]);
  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [savedItem, setSavedItem] = useState<{ id: string; itemNumber: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runTextCheck = async (r: ResearchResult) => {
    if (!isSupabaseConfigured()) return;
    const effectiveTitle = titleRef.current.trim() || r.description.slice(0, 80);
    const probe = buildTextProbe(r, effectiveTitle === 'UNKNOWN' ? '' : effectiveTitle);
    if (!probe) return;
    try {
      const matches = await fetchTextMatches(createClient(), probe, draftIdRef.current);
      setTextMatches(matches);
      const urls = await signThumbPaths(matches.map((m) => m.thumbPath ?? ''));
      setThumbUrls((prev) => ({ ...prev, ...urls }));
    } catch {
      // Duplicate check is advisory; a failure must never disturb the scan result.
    }
  };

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
        itemId: job.item_id ?? draftId ?? '',
        ledgerId,
        capturedAt: r.finished_at,
        workspace,
      });
      setScanResult(r);
      setScanComps(mappedComps);
      setAestheticAuto(r.assigned_aesthetic);
      if (r.assigned_aesthetic) setAesthetic(r.assigned_aesthetic);
      if (r.description && r.description !== 'UNKNOWN') {
        setDescription(r.description);
        setTitle((prev) => (prev.trim() ? prev : r.description.slice(0, 80)));
      }
      void runTextCheck(r);
    },
  });

  const formValues: ItemFormValues = {
    itemNumber,
    title,
    askingPrice,
    aesthetic,
    dateListed,
    description,
    purchasePrice,
    storageLocation,
    conditionNotes,
  };
  const applyFormPatch = (patch: Partial<ItemFormValues>) => {
    if (patch.itemNumber !== undefined) setItemNumber(patch.itemNumber);
    if (patch.title !== undefined) setTitle(patch.title);
    if (patch.askingPrice !== undefined) setAskingPrice(patch.askingPrice);
    if (patch.aesthetic !== undefined) setAesthetic(patch.aesthetic);
    if (patch.dateListed !== undefined) setDateListed(patch.dateListed);
    if (patch.description !== undefined) setDescription(patch.description);
    if (patch.purchasePrice !== undefined) setPurchasePrice(patch.purchasePrice);
    if (patch.storageLocation !== undefined) setStorageLocation(patch.storageLocation);
    if (patch.conditionNotes !== undefined) setConditionNotes(patch.conditionNotes);
  };

  const activeJob = draftId ? getLatestJobForItem(draftId) : undefined;
  const isScanning = scanPreparerRunning || researchRunning;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, 8 - photos.length);
    const toProcess = files.slice(0, remainingSlots);
    setError(null);

    try {
      const processed: PendingPhoto[] = [];
      for (const file of toProcess) {
        const { blob } = await resizeImageToJpeg(file, 1600, 0.85);
        processed.push({
          id: crypto.randomUUID(),
          previewUrl: URL.createObjectURL(blob),
          blob,
          dhash: await hashImageBlob(blob),
        });
      }
      setPhotos((prev) => [...prev, ...processed]);
      void checkPhotoDuplicates([...photos, ...processed]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process image');
    } finally {
      e.target.value = '';
    }
  };

  const checkPhotoDuplicates = useCallback(async (current: PendingPhoto[]) => {
    const seq = (photoCheckSeq.current += 1);
    const hashes = current.map((p) => p.dhash).filter((h): h is string => Boolean(h));
    if (hashes.length === 0 || !isSupabaseConfigured()) {
      setPhotoMatches([]);
      return;
    }
    try {
      const byHash = await fetchPhotoMatches(createClient(), hashes);
      if (seq !== photoCheckSeq.current) return;
      const merged = mergeMatches([...byHash.values()]);
      setPhotoMatches(merged);
      const urls = await signThumbPaths(merged.map((m) => m.thumbPath ?? ''));
      if (seq === photoCheckSeq.current) setThumbUrls((prev) => ({ ...prev, ...urls }));
    } catch {
      // Advisory only.
    }
  }, []);

  const removePhoto = (id: string) => {
    const remaining = photos.filter((p) => p.id !== id);
    const target = photos.find((p) => p.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    setPhotos(remaining);
    void checkPhotoDuplicates(remaining);
  };

  const makeCover = (id: string) => {
    setPhotos((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      if (idx <= 0) return prev;
      const copy = [...prev];
      const [picked] = copy.splice(idx, 1);
      return [picked, ...copy];
    });
  };

  const resetForm = (nextNumber?: string) => {
    for (const p of photos) URL.revokeObjectURL(p.previewUrl);
    setPhotos([]);
    setTitle('');
    setAesthetic('Classic Vintage');
    setPurchasePrice('');
    setAskingPrice('');
    setStorageLocation('');
    setDateListed(new Date().toISOString().slice(0, 10));
    setDescription('');
    setConditionNotes('');
    setDraftId(null);
    setUploadedPaths([]);
    setScanResult(null);
    setScanComps([]);
    setAestheticAuto(null);
    setPhotoMatches([]);
    setTextMatches([]);
    setDismissedKeys([]);
    photoCheckSeq.current += 1;
    setSavedItem(null);
    setError(null);
    if (nextNumber) setItemNumber(nextNumber);
  };

  const uploadPhotosForItem = async (
    targetItemId: string,
    currentPhotos: PendingPhoto[]
  ): Promise<{ updatedPhotos: PendingPhoto[]; newPaths: string[] }> => {
    const supabase = createClient();
    const updatedPhotos: PendingPhoto[] = [];
    const newPaths: string[] = [];

    for (let i = 0; i < currentPhotos.length; i += 1) {
      const photo = currentPhotos[i];
      if (photo.uploadedPath) {
        await supabase
          .from('item_photos')
          .update({ sort_order: i, is_cover: i === 0 })
          .eq('item_id', targetItemId)
          .eq('ledger_id', ledgerId)
          .eq('storage_path', photo.uploadedPath);
        updatedPhotos.push(photo);
        continue;
      }

      const path = await uploadItemPhoto(supabase, ledgerId, targetItemId, photo.blob, {
        sortOrder: i,
        isCover: i === 0,
        dhash: photo.dhash ?? null,
      });

      newPaths.push(path);
      updatedPhotos.push({ ...photo, uploadedPath: path });
    }

    return { updatedPhotos, newPaths };
  };

  const handleScan = async (overrideMode?: ResearchMode) => {
    const modeToUse = overrideMode ?? scanMode;
    if (photos.length === 0) {
      setError('Add at least one photo before scanning.');
      return;
    }
    if (!isSupabaseConfigured()) {
      setError('Supabase is not configured. Add env vars in .env.local.');
      return;
    }

    setScanPreparerRunning(true);
    setError(null);

    try {
      const supabase = createClient();
      let targetDraftId = draftId;

      if (!targetDraftId) {
        const placeholderNum = makeDraftItemNumber();
        const payloadBase = {
          ledger_id: ledgerId,
          item_number: placeholderNum,
          title: title.trim(),
          description: description.trim(),
          date_listed: dateListed,
          purchase_price: purchasePrice !== '' ? Number(purchasePrice) : null,
          asking_price: askingPrice !== '' ? Number(askingPrice) : null,
          status: 'unsold' as const,
          is_draft: true,
          storage_location: storageLocation.trim(),
          condition_notes: conditionNotes.trim(),
          assigned_aesthetic: aesthetic,
          created_by: userEmail ?? null,
          updated_by: userEmail ?? null,
        };
        const content_hash = await computeContentHash(payloadBase);
        const { data: createdDraft, error: draftErr } = await supabase
          .from('items')
          .insert({ ...payloadBase, content_hash })
          .select('id')
          .single();

        if (draftErr || !createdDraft) {
          throw new Error(draftErr?.message || 'Failed to start scan draft');
        }
        targetDraftId = createdDraft.id;
        setDraftId(createdDraft.id);
      }

      const resolvedDraftId = targetDraftId as string;
      const { updatedPhotos, newPaths } = await uploadPhotosForItem(resolvedDraftId, photos);
      setPhotos(updatedPhotos);
      if (newPaths.length > 0) {
        setUploadedPaths((prev) => [...prev, ...newPaths]);
      }

      await startResearch([resolvedDraftId], modeToUse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setScanPreparerRunning(false);
    }
  };

  const handleAddToInventory = async () => {
    if (!draftId) return;
    if (!isSupabaseConfigured()) {
      setError('Supabase is not configured. Add env vars in .env.local.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const supabase = createClient();
      const { data: existingNums } = await supabase
        .from('items')
        .select('item_number')
        .eq('ledger_id', ledgerId)
        .eq('is_draft', false)
        .is('deleted_at', null);

      const finalItemNumber = computeNextItemNumber(
        (existingNums ?? []).map((r) => String(r.item_number || '')),
        workspace.sku_prefix
      );

      const payloadBase = {
        ledger_id: ledgerId,
        item_number: finalItemNumber,
        title: title.trim() || finalItemNumber,
        description: description.trim(),
        date_listed: dateListed,
        purchase_price: purchasePrice !== '' ? Number(purchasePrice) : null,
        asking_price: askingPrice !== '' ? Number(askingPrice) : null,
        storage_location: storageLocation.trim(),
        condition_notes: conditionNotes.trim(),
        assigned_aesthetic: aesthetic,
        is_draft: false,
        updated_by: userEmail ?? null,
      };
      const content_hash = await computeContentHash(payloadBase);

      const { error: updateErr } = await supabase
        .from('items')
        .update({ ...payloadBase, content_hash })
        .eq('id', draftId)
        .eq('ledger_id', ledgerId);

      if (updateErr) {
        throw new Error(updateErr.message);
      }

      setSavedItem({ id: draftId, itemNumber: finalItemNumber });
      setDraftId(null);
      setUploadedPaths([]);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add item to inventory');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelDraft = async () => {
    setCancelling(true);
    setError(null);

    try {
      if (draftId && isSupabaseConfigured()) {
        const supabase = createClient();
        const { data: photoRows } = await supabase
          .from('item_photos')
          .select('storage_path, thumb_path')
          .eq('item_id', draftId)
          .eq('ledger_id', ledgerId);
        const { error: deleteErr } = await supabase
          .from('items')
          .delete()
          .eq('id', draftId)
          .eq('ledger_id', ledgerId)
          .eq('is_draft', true);
        // Objects go only after their rows are gone (the delete route refuses live photos).
        if (!deleteErr) {
          await deletePhotoObjects([
            ...uploadedPaths,
            ...(photoRows ?? []).flatMap((p) => [p.storage_path as string, p.thumb_path as string | null]),
          ]);
        }
      }
      resetForm(suggestedItemNumber);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel draft');
    } finally {
      setCancelling(false);
    }
  };

  const discardThisOne = () => {
    if (draftId) void handleCancelDraft();
    else resetForm(suggestedItemNumber);
  };

  const handleSaveWithoutScanning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured()) {
      setError('Supabase is not configured. Add env vars in .env.local.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const supabase = createClient();
      const payloadBase = {
        ledger_id: ledgerId,
        item_number: itemNumber.trim() || suggestedItemNumber,
        title: title.trim() || itemNumber.trim() || 'Untitled piece',
        description: description.trim(),
        date_listed: dateListed,
        purchase_price: purchasePrice !== '' ? Number(purchasePrice) : null,
        asking_price: askingPrice !== '' ? Number(askingPrice) : null,
        status: 'unsold' as const,
        is_draft: false,
        storage_location: storageLocation.trim(),
        condition_notes: conditionNotes.trim(),
        assigned_aesthetic: aesthetic,
        created_by: userEmail ?? null,
        updated_by: userEmail ?? null,
      };

      const content_hash = await computeContentHash(payloadBase);

      const { data: createdItem, error: insertError } = await supabase
        .from('items')
        .insert({ ...payloadBase, content_hash })
        .select('id')
        .single();

      if (insertError || !createdItem) {
        throw new Error(insertError?.message || 'Failed to create item');
      }

      await uploadPhotosForItem(createdItem.id, photos);

      router.push(`/item/${createdItem.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save item');
      setSubmitting(false);
    }
  };

  if (savedItem) {
    const nextNum = computeNextItemNumber([savedItem.itemNumber], workspace.sku_prefix);
    return (
      <div className="py-4 lg:py-6 max-w-2xl space-y-5">
        <div className="rounded-[20px] bg-surface p-6 shadow-e1 border border-line space-y-4 text-center">
          <div className="mx-auto size-12 rounded-full bg-pos-tint text-pos flex items-center justify-center">
            <Check className="size-6" />
          </div>
          <div>
            <h1 className="font-display text-[26px] font-medium text-ink">
              Added {savedItem.itemNumber}
            </h1>
            <p className="mt-1 text-[15px] text-ink-2">
              Saved to inventory with research attached.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
            <button
              type="button"
              onClick={() => resetForm(nextNum)}
              className="min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-semibold text-[15px] px-5 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus className="size-4" />
              Add another
            </button>
            <Link
              href={`/item/${savedItem.id}`}
              className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken text-ink font-medium text-[15px] px-5 inline-flex items-center justify-center"
            >
              View item
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="py-4 lg:py-6 max-w-2xl pb-28 lg:pb-10">
      <header className="flex flex-wrap items-center gap-3 pb-4">
        <Link
          href="/"
          aria-label="Back to inventory"
          className="size-11 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken active:bg-sunken active:opacity-70 shrink-0"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="font-display text-[26px] font-medium text-ink flex-1 min-w-0">
          Add item
        </h1>
        {showStagingLink && (
          <Link
            href="/add?staging=1"
            className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken px-3.5 inline-flex items-center gap-2 text-[14px] font-medium text-ink"
          >
            <span>Batch stage photos</span>
            {stagedCount > 0 && (
              <span className="rounded-full bg-forest text-white text-[12px] font-semibold px-2 py-0.5 tabular-nums">
                {stagedCount}
              </span>
            )}
          </Link>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-[12px] bg-crit-tint p-3.5 text-[15px] text-crit"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSaveWithoutScanning} className="space-y-5">
        {/* 1. Photos */}
        <section className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold text-ink">Photos</h2>
            <span className="text-[13px] text-ink-3 tabular-nums">
              {photos.length} / 8 · 1600px JPEG
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5">
            <label className="min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white text-[15px] font-medium px-4 inline-flex items-center justify-center gap-2 cursor-pointer">
              <Camera className="size-4 shrink-0" />
              <span>Take photo</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
            <label className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken text-ink text-[15px] font-medium px-4 inline-flex items-center justify-center gap-2 cursor-pointer">
              <Upload className="size-4 shrink-0" />
              <span>Upload</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>
          </div>

          {photos.length > 0 && (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 pt-1">
              {photos.map((p, idx) => (
                <div
                  key={p.id}
                  className="relative aspect-square rounded-[8px] overflow-hidden bg-sunken border border-line"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.previewUrl}
                    alt={`Pending photo ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                  {idx === 0 && (
                    <span className="absolute left-1.5 top-1.5 rounded-[4px] bg-forest text-white px-1.5 py-0.5 text-[11px] font-semibold">
                      Cover
                    </span>
                  )}
                  <div className="absolute right-1 bottom-1 flex gap-1">
                    {idx !== 0 && (
                      <button
                        type="button"
                        onClick={() => makeCover(p.id)}
                        title="Make cover"
                        aria-label="Make cover"
                        className="size-8 rounded-[6px] bg-ink/75 text-white flex items-center justify-center cursor-pointer"
                      >
                        <Star className="size-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removePhoto(p.id)}
                      title="Remove photo"
                      aria-label="Remove photo"
                      className="size-8 rounded-[6px] bg-crit/90 text-white flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <DuplicateBanner
            matches={visibleMatches(photoMatches, dismissedKeys)}
            thumbUrls={thumbUrls}
            onDismiss={(m) => setDismissedKeys((prev) => [...prev, m.key])}
            onDiscard={discardThisOne}
            discarding={cancelling}
          />

          <PurchaseFields values={formValues} onChange={applyFormPatch} currency={workspace.currency} />
        </section>

        {/* 2. Scan control */}
        <section className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-semibold text-ink">Scan for details</h2>
              <p className="text-[14px] text-ink-3">
                Identify maker, value &amp; live eBay comps before saving.
              </p>
            </div>

            <div
              className="inline-flex rounded-[8px] border border-line-strong bg-paper p-0.5"
              role="group"
              aria-label="Scan speed"
            >
              <button
                type="button"
                onClick={() => setScanMode('fast')}
                className={cn(
                  'min-h-[44px] lg:min-h-[40px] px-3.5 rounded-[6px] text-[14px] font-semibold cursor-pointer transition-colors',
                  scanMode === 'fast'
                    ? 'bg-forest text-white'
                    : 'text-ink-2 hover:text-ink'
                )}
              >
                Fast
              </button>
              <button
                type="button"
                onClick={() => setScanMode('detailed')}
                className={cn(
                  'min-h-[44px] lg:min-h-[40px] px-3.5 rounded-[6px] text-[14px] font-semibold cursor-pointer transition-colors',
                  scanMode === 'detailed'
                    ? 'bg-forest text-white'
                    : 'text-ink-2 hover:text-ink'
                )}
              >
                Detailed
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={isScanning || photos.length === 0 || submitting}
            onClick={() => handleScan()}
            className="w-full min-h-[48px] rounded-[12px] bg-forest hover:bg-forest-2 text-white font-semibold text-[16px] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isScanning ? (
              <>
                <Loader2 className="size-5 animate-spin" />
                <span>Scanning ({scanMode})…</span>
              </>
            ) : (
              <>
                <Sparkles className="size-5" />
                <span>{scanResult ? 'Re-scan item' : 'Scan'}</span>
              </>
            )}
          </button>

          {activeJob &&
            (activeJob.status === 'queued' || activeJob.status === 'running') && (
              <div
                role="status"
                className="rounded-[12px] bg-sunken border border-line p-3.5 space-y-2"
              >
                <div className="flex items-center gap-2 text-[14px] font-medium text-ink">
                  <Loader2 className="size-4 animate-spin text-forest" />
                  <span>
                    {activeJob.status === 'queued'
                      ? 'Queued…'
                      : `Working (${activeJob.mode === 'detailed' ? 'detailed' : 'fast'} mode)…`}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-line overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full bg-forest transition-all duration-500',
                      activeJob.status === 'queued' ? 'w-1/3' : 'w-3/4'
                    )}
                  />
                </div>
              </div>
            )}

          {(enqueueError || activeJob?.status === 'failed') && (
            <div
              role="alert"
              className="rounded-[12px] bg-crit-tint p-3.5 text-[14px] text-crit flex items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="size-4 shrink-0 mt-0.5" />
                <span>
                  {enqueueError || activeJob?.error || 'Scan failed. Please try again.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleScan()}
                className="shrink-0 min-h-[44px] lg:min-h-[40px] rounded-[6px] bg-surface border border-crit/30 px-3 text-[13px] font-semibold text-crit hover:bg-paper inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="size-3.5" />
                Retry
              </button>
            </div>
          )}

          {/* 3. Inline Full Research Results */}
          {scanResult && (
            <div className="pt-2 border-t border-line space-y-4">
              <ResearchResultView
                estimatedPrice={scanResult.estimatedPrice}
                timeFrame={scanResult.timeFrame}
                rating={scanResult.rating}
                profitPotential={scanResult.profitPotential}
                recommendedPlatform={scanResult.recommendedPlatform}
                background={scanResult.background}
                comps={scanComps}
                latestResult={scanResult}
              />
              <DuplicateBanner
                matches={visibleMatches(textMatches, dismissedKeys)}
                thumbUrls={thumbUrls}
                onDismiss={(m) => setDismissedKeys((prev) => [...prev, m.key])}
                onDiscard={discardThisOne}
                discarding={cancelling}
              />
            </div>
          )}
        </section>

        <ItemDetailsFields
          values={formValues}
          onChange={applyFormPatch}
          heading={scanResult ? 'Review & edit before adding' : 'Item details'}
          aestheticAuto={aestheticAuto}
          showItemNumber={!draftId}
          currency={workspace.currency}
        />

        {/* Sticky bottom action bar on mobile, inline on desktop */}
        <div className="fixed bottom-[calc(60px+env(safe-area-inset-bottom))] left-0 right-0 z-20 bg-surface/95 backdrop-blur border-t border-line px-4 py-3 lg:static lg:bg-transparent lg:backdrop-blur-none lg:border-0 lg:p-0">
          <div className="max-w-2xl mx-auto flex flex-wrap items-center gap-3">
            {draftId ? (
              <>
                <button
                  type="button"
                  disabled={submitting || cancelling}
                  onClick={handleAddToInventory}
                  className="flex-1 min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-semibold text-[15px] px-5 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  <span>{submitting ? 'Adding…' : 'Add to inventory'}</span>
                </button>
                <button
                  type="button"
                  disabled={submitting || cancelling}
                  onClick={handleCancelDraft}
                  className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken text-ink font-medium text-[15px] px-4 cursor-pointer disabled:opacity-60"
                >
                  {cancelling ? 'Cancelling…' : 'Cancel'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="submit"
                  disabled={submitting || isScanning}
                  className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken text-ink font-medium text-[15px] px-5 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Saving…' : 'Add without scanning'}
                </button>
                <Link
                  href="/"
                  className="min-h-[44px] rounded-[8px] px-4 inline-flex items-center text-[15px] text-ink-2 hover:text-ink"
                >
                  Cancel
                </Link>
              </>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
