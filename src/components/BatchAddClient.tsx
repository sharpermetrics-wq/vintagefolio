'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronRight,
  Combine,
  Loader2,
  RotateCcw,
  Split,
  Upload,
  X,
} from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import {
  canCombine,
  groupingReducer,
  initialGroupingState,
  includedPhotoCount,
  plannedItems,
  summaryText,
  MAX_BATCH_PHOTOS,
} from '@/lib/batch-grouping';
import {
  batchProgress,
  cardTitle,
  checkedIds,
  deriveCardStatus,
  initialReviewState,
  isUnderPriceFloor,
  partitionForBulkAdd,
  reviewReducer,
  waitingText,
  type CardStatus,
  type ReviewCard,
} from '@/lib/batch-review';
import { loadBatchDrafts, latestJobByItem, type BatchLoad } from '@/lib/batch-load';
import { addDraftToInventory, discardDrafts, saveDraftFields, type FinalizeValues } from '@/lib/draft-actions';
import { makeDraftItemNumber } from '@/lib/drafts';
import { hashImageBlob } from '@/lib/dhash-browser';
import { PHOTO_DUPLICATE_MAX_DISTANCE, findLocalDuplicatePairs } from '@/lib/dhash';
import {
  buildTextProbe,
  fetchPhotoMatches,
  fetchTextMatches,
  findCardDuplicates,
  loadDismissed,
  mergeMatches,
  saveDismissed,
  signThumbPaths,
  visibleMatches,
  type DupeMatch,
} from '@/lib/dupes';
import { resizeImageToJpeg } from '@/lib/image-resize';
import { uploadItemPhoto } from '@/lib/photo-upload';
import { useResearchRunner } from '@/lib/use-research-runner';
import {
  CompListing,
  InventoryItem,
  isResearchResult,
  ResearchResult,
} from '@/lib/types';
import { computeContentHash, cn } from '@/lib/utils';
import { DuplicateBanner } from './DuplicateBanner';
import { ItemDetailsFields, PurchaseFields, type ItemFormValues } from './ItemDetailsFields';
import { ResearchResultView } from './ResearchResultView';
import { ebayCompsToListings } from '@/lib/comps';
import type { WorkspaceContext } from '@/lib/workspace';

interface BatchAddClientProps {
  userEmail?: string | null;
  ledgerId: string;
  workspace: WorkspaceContext;
  /** Called when the number of waiting drafts changes so the tab badge stays accurate. */
  onWaitingChange?: (count: number) => void;
}

interface PendingBatchPhoto {
  id: string;
  previewUrl: string;
  blob: Blob;
  dhash: string | null;
}

const BTN_PRIMARY =
  'min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-semibold text-[15px] px-4 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const BTN_SECONDARY =
  'min-h-[44px] rounded-[8px] border border-line-strong bg-surface hover:bg-sunken text-ink font-medium text-[15px] px-4 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

const STATUS_STYLE: Record<CardStatus, string> = {
  queued: 'bg-sunken text-ink-2',
  scanning: 'bg-info-tint text-info',
  ready: 'bg-pos-tint text-pos',
  failed: 'bg-crit-tint text-crit',
};
const STATUS_LABEL: Record<CardStatus, string> = {
  queued: 'Queued',
  scanning: 'Scanning',
  ready: 'Ready',
  failed: 'Failed',
};

function itemToValues(item: InventoryItem, result: ResearchResult | null): ItemFormValues {
  return {
    itemNumber: item.item_number,
    title: cardTitle(item, result),
    askingPrice: item.asking_price != null ? String(item.asking_price) : '',
    aesthetic: item.assigned_aesthetic || result?.assigned_aesthetic || 'Classic Vintage',
    dateListed: item.date_listed || new Date().toISOString().slice(0, 10),
    description: item.description || (result && result.description !== 'UNKNOWN' ? result.description : ''),
    purchasePrice: item.purchase_price != null ? String(item.purchase_price) : '',
    storageLocation: item.storage_location || '',
    conditionNotes: item.condition_notes || '',
  };
}

function valuesToFinalize(v: ItemFormValues): FinalizeValues {
  return {
    title: v.title,
    description: v.description,
    askingPrice: v.askingPrice,
    purchasePrice: v.purchasePrice,
    storageLocation: v.storageLocation,
    conditionNotes: v.conditionNotes,
    aesthetic: v.aesthetic,
    dateListed: v.dateListed,
  };
}

export function BatchAddClient({ userEmail, ledgerId, workspace, onWaitingChange }: BatchAddClientProps) {
  // ---------- select stage ----------
  const [grouping, dispatchGrouping] = useReducer(groupingReducer, initialGroupingState);
  const [photoMap, setPhotoMap] = useState<Record<string, PendingBatchPhoto>>({});
  const [groupMode, setGroupMode] = useState(false);
  const [preparing, setPreparing] = useState(0);
  const [creating, setCreating] = useState<{ done: number; total: number } | null>(null);
  const [selectError, setSelectError] = useState<string | null>(null);
  const [selectMatches, setSelectMatches] = useState<Record<string, DupeMatch[]>>({});
  const [selectDismissed, setSelectDismissed] = useState<string[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const selectCheckSeq = useRef(0);

  // ---------- review stage ----------
  const [review, dispatchReview] = useReducer(reviewReducer, initialReviewState);
  const [loaded, setLoaded] = useState<BatchLoad | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(isSupabaseConfigured());
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [visualMatches, setVisualMatches] = useState<Record<string, DupeMatch[]>>({});
  const [textMatches, setTextMatches] = useState<Record<string, DupeMatch[]>>({});
  const textChecked = useRef<Set<string>>(new Set());
  const dismissedLoaded = useRef(false);

  const runner = useResearchRunner({ runConcurrency: 1 });
  const { trackJobs, startResearch, getLatestJobForItem, outOfCredits, enqueueError } = runner;

  const items = loaded?.items;
  const itemsById = useMemo(() => {
    const m: Record<string, InventoryItem> = {};
    for (const i of items ?? []) m[i.id] = i;
    return m;
  }, [items]);

  const photosByItem = loaded?.photosByItem;

  const resultFor = useCallback(
    (id: string): ResearchResult | null => {
      const job = getLatestJobForItem(id);
      return job && job.status === 'done' && isResearchResult(job.result) ? job.result : null;
    },
    [getLatestJobForItem]
  );
  const statusFor = useCallback(
    (id: string): CardStatus => deriveCardStatus(getLatestJobForItem(id)),
    [getLatestJobForItem]
  );

  // ---------- load / resume ----------
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await loadBatchDrafts(createClient(), ledgerId);
        if (cancelled) return;
        setLoaded(data);
        trackJobs(Object.values(latestJobByItem(data.jobs)));
        const cards: ReviewCard[] = data.items.map((it) => {
          const photos = data.photosByItem[it.id] ?? [];
          return {
            id: it.id,
            itemNumber: it.item_number,
            title: it.title,
            // Grid cards render the 400px thumbnail when one exists.
            photoPaths: photos.map((p) => p.thumb_path ?? p.storage_path),
            hashes: photos.map((p) => p.dhash),
          };
        });
        const dismissed = dismissedLoaded.current
          ? undefined
          : loadDismissed(typeof window === 'undefined' ? undefined : window.localStorage);
        dismissedLoaded.current = true;
        dispatchReview({ type: 'load', cards, dismissed });
        setLoadError(null);
        onWaitingChange?.(data.items.length);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Failed to load batch');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadTick]);

  useEffect(() => {
    if (typeof window === 'undefined' || !dismissedLoaded.current) return;
    saveDismissed(window.localStorage, review.dismissed);
  }, [review.dismissed]);

  // thumbnails for the cards
  useEffect(() => {
    const paths = review.order.flatMap((id) => review.cards[id]?.photoPaths.slice(0, 1) ?? []);
    const missing = paths.filter((p) => !thumbUrls[p]);
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      const urls = await signThumbPaths(missing);
      if (!cancelled) setThumbUrls((prev) => ({ ...prev, ...urls }));
    })();
    return () => {
      cancelled = true;
    };
  }, [review.order, review.cards, thumbUrls]);

  // visual duplicates against inventory for every draft photo
  useEffect(() => {
    if (review.order.length === 0 || !isSupabaseConfigured()) return;
    const all = review.order.flatMap((id) => review.cards[id].hashes).filter((h): h is string => Boolean(h));
    if (all.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        const byHash = await fetchPhotoMatches(createClient(), all);
        if (cancelled) return;
        const next: Record<string, DupeMatch[]> = {};
        for (const id of review.order) {
          const lists = review.cards[id].hashes.flatMap((h) => (h ? [byHash.get(h) ?? []] : []));
          const merged = mergeMatches(lists);
          if (merged.length > 0) next[id] = merged;
        }
        setVisualMatches(next);
        const urls = await signThumbPaths(Object.values(next).flatMap((l) => l.map((m) => m.thumbPath ?? '')));
        if (!cancelled) setThumbUrls((prev) => ({ ...prev, ...urls }));
      } catch {
        // advisory
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [review.order, review.cards]);

  const withinBatchDupes = useMemo(
    () => findCardDuplicates(review.order.map((id) => ({ id, hashes: review.cards[id].hashes }))),
    [review.order, review.cards]
  );

  // text duplicates once a scan is ready
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    for (const id of review.order) {
      if (textChecked.current.has(id)) continue;
      const result = resultFor(id);
      const item = itemsById[id];
      if (!result || !item) continue;
      textChecked.current.add(id);
      const probe = buildTextProbe(result, item.title);
      if (!probe) continue;
      void (async () => {
        try {
          const matches = await fetchTextMatches(createClient(), probe, id);
          setTextMatches((prev) => ({ ...prev, [id]: matches }));
          const urls = await signThumbPaths(matches.map((m) => m.thumbPath ?? ''));
          setThumbUrls((prev) => ({ ...prev, ...urls }));
        } catch {
          textChecked.current.delete(id);
        }
      })();
    }
  }, [review.order, itemsById, resultFor]);

  const statuses = review.order.map((id) => statusFor(id));
  const progress = batchProgress(statuses);

  // refresh item rows (worker writes title/analysis fields) when another scan finishes
  const finishedRef = useRef(0);
  useEffect(() => {
    if (progress.finished > finishedRef.current && loaded) {
      setReloadTick((t) => t + 1);
    }
    finishedRef.current = progress.finished;
  }, [progress.finished, loaded]);

  // ---------- select stage actions ----------
  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const room = Math.max(0, MAX_BATCH_PHOTOS - grouping.photos.length);
    if (room === 0) {
      setSelectError(`A batch holds at most ${MAX_BATCH_PHOTOS} photos. Continue with these first.`);
      return;
    }
    setSelectError(
      files.length > room ? `Only the first ${room} photos were added (limit ${MAX_BATCH_PHOTOS}).` : null
    );
    const accepted = files.slice(0, room);
    setPreparing((n) => n + accepted.length);
    const prepared: PendingBatchPhoto[] = [];
    for (const file of accepted) {
      try {
        const { blob } = await resizeImageToJpeg(file, 1600, 0.85);
        prepared.push({
          id: crypto.randomUUID(),
          previewUrl: URL.createObjectURL(blob),
          blob,
          dhash: await hashImageBlob(blob),
        });
      } catch (err) {
        setSelectError(err instanceof Error ? err.message : `Could not read ${file.name}`);
      } finally {
        setPreparing((n) => n - 1);
      }
    }
    if (prepared.length === 0) return;
    setPhotoMap((prev) => {
      const next = { ...prev };
      for (const p of prepared) next[p.id] = p;
      return next;
    });
    dispatchGrouping({ type: 'add', photos: prepared.map((p) => ({ id: p.id, dhash: p.dhash })) });
  };

  // visual dup check for the select stage (vs inventory)
  useEffect(() => {
    const hashes = grouping.photos.map((p) => p.dhash).filter((h): h is string => Boolean(h));
    const seq = (selectCheckSeq.current += 1);
    if (hashes.length === 0 || !isSupabaseConfigured()) return;
    (async () => {
      try {
        const byHash = await fetchPhotoMatches(createClient(), hashes);
        if (seq !== selectCheckSeq.current) return;
        const next: Record<string, DupeMatch[]> = {};
        for (const p of grouping.photos) {
          const list = p.dhash ? byHash.get(p.dhash) : undefined;
          if (list && list.length > 0) next[p.id] = list;
        }
        setSelectMatches(next);
        const urls = await signThumbPaths(Object.values(next).flatMap((l) => l.map((m) => m.thumbPath ?? '')));
        if (seq === selectCheckSeq.current) setThumbUrls((prev) => ({ ...prev, ...urls }));
      } catch {
        // advisory
      }
    })();
  }, [grouping.photos]);

  const localPairs = useMemo(
    () => findLocalDuplicatePairs(grouping.photos.map((p) => p.dhash), PHOTO_DUPLICATE_MAX_DISTANCE),
    [grouping.photos]
  );

  const photoIndexLabel = (id: string) => `photo ${grouping.photos.findIndex((p) => p.id === id) + 1}`;

  const groupIndexOf = (photoId: string) => grouping.groups.findIndex((g) => g.includes(photoId));

  const handleContinue = async () => {
    const plan = plannedItems(grouping);
    if (plan.length === 0) return;
    if (!isSupabaseConfigured()) {
      setSelectError('Supabase is not configured. Add env vars in .env.local.');
      return;
    }
    setSelectError(null);
    setCreating({ done: 0, total: plan.length });
    const supabase = createClient();
    const batchId = crypto.randomUUID();
    const createdIds: string[] = [];
    let failure: string | null = null;

    for (let n = 0; n < plan.length; n += 1) {
      const entry = plan[n];
      let draftId: string | null = null;
      try {
        const payloadBase = {
          ledger_id: ledgerId,
          item_number: makeDraftItemNumber(),
          title: '',
          description: '',
          date_listed: new Date().toISOString().slice(0, 10),
          purchase_price: null,
          asking_price: null,
          status: 'unsold' as const,
          is_draft: true,
          batch_id: batchId,
          storage_location: '',
          condition_notes: '',
          assigned_aesthetic: 'Classic Vintage',
          created_by: userEmail ?? null,
          updated_by: userEmail ?? null,
        };
        const content_hash = await computeContentHash(payloadBase);
        const { data: created, error: insertErr } = await supabase
          .from('items')
          .insert({ ...payloadBase, content_hash })
          .select('id')
          .single();
        if (insertErr || !created) throw new Error(insertErr?.message || 'Failed to create draft');
        draftId = created.id as string;

        for (let i = 0; i < entry.photoIds.length; i += 1) {
          const photo = photoMap[entry.photoIds[i]];
          await uploadItemPhoto(supabase, ledgerId, draftId, photo.blob, {
            sortOrder: i,
            isCover: i === 0,
            dhash: photo.dhash,
          });
        }
        createdIds.push(draftId);
        for (const pid of entry.photoIds) {
          URL.revokeObjectURL(photoMap[pid].previewUrl);
          dispatchGrouping({ type: 'removePhoto', photoId: pid });
        }
      } catch (err) {
        failure = err instanceof Error ? err.message : 'Failed to create item';
        if (draftId) {
          try {
            await discardDrafts(supabase, ledgerId, [draftId]);
          } catch {
            // The 7-day cleanup will collect it.
          }
        }
        break;
      }
      setCreating({ done: n + 1, total: plan.length });
    }

    if (createdIds.length > 0) {
      await startResearch(createdIds, 'fast');
      setReloadTick((t) => t + 1);
    }
    setCreating(null);
    if (failure) {
      setSelectError(
        `${createdIds.length} of ${plan.length} items were queued. Stopped on: ${failure}. The rest are still below; press Continue to retry them.`
      );
    }
  };

  // ---------- review actions ----------
  const markBusy = (ids: string[], on: boolean) =>
    setBusyIds((prev) => (on ? [...new Set([...prev, ...ids])] : prev.filter((x) => !ids.includes(x))));

  const finalizeValuesFor = (id: string): FinalizeValues => {
    const item = itemsById[id];
    return valuesToFinalize(itemToValues(item, resultFor(id)));
  };

  const dropCards = (ids: string[]) => {
    dispatchReview({ type: 'remove', ids });
    setLoaded((prev) => (prev ? { ...prev, items: prev.items.filter((i) => !ids.includes(i.id)) } : prev));
    onWaitingChange?.(Math.max(0, review.order.length - ids.length));
  };

  const addOne = async (id: string, values?: FinalizeValues): Promise<string> => {
    return addDraftToInventory(createClient(), ledgerId, workspace, id, values ?? finalizeValuesFor(id), userEmail);
  };

  const handleAddChecked = async () => {
    const ids = checkedIds(review);
    if (ids.length === 0) return;
    const { addable, skipped } = partitionForBulkAdd(ids, statusFor);
    setBulkBusy(true);
    setReviewError(null);
    const added: string[] = [];
    let failure: string | null = null;
    for (const id of addable) {
      try {
        await addOne(id);
        added.push(id);
      } catch (err) {
        failure = err instanceof Error ? err.message : 'Failed to add item';
        break;
      }
    }
    if (added.length > 0) dropCards(added);
    const parts = [`Added ${added.length} ${added.length === 1 ? 'item' : 'items'} to inventory.`];
    if (skipped.length > 0) parts.push(`${skipped.length} not added because the scan is not Ready yet.`);
    setNotice(parts.join(' '));
    if (failure) setReviewError(failure);
    setBulkBusy(false);
  };

  const handleDiscardIds = async (ids: string[]) => {
    if (ids.length === 0) return;
    setBulkBusy(true);
    setReviewError(null);
    try {
      await discardDrafts(createClient(), ledgerId, ids);
      dropCards(ids);
      setNotice(`Discarded ${ids.length} ${ids.length === 1 ? 'item' : 'items'}.`);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Failed to discard');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRetry = async (id: string) => {
    textChecked.current.delete(id);
    await startResearch([id], 'fast');
  };

  const dismissMatch = (id: string, key: string) => dispatchReview({ type: 'dismiss', id, key });

  // ---------- render helpers ----------
  const waiting = review.order.length;
  const openCard = review.openId ? review.cards[review.openId] : null;
  const openItem = review.openId ? itemsById[review.openId] : undefined;

  if (openCard && openItem) {
    return (
      <BatchDetail
        key={openCard.id}
        card={openCard}
        item={openItem}
        position={review.order.indexOf(openCard.id) + 1}
        total={review.order.length}
        status={statusFor(openCard.id)}
        result={resultFor(openCard.id)}
        errorText={getLatestJobForItem(openCard.id)?.error ?? null}
        photoMatches={visibleMatches(visualMatches[openCard.id] ?? [], review.dismissed[openCard.id] ?? [])}
        textMatches={visibleMatches(textMatches[openCard.id] ?? [], review.dismissed[openCard.id] ?? [])}
        batchMatches={(withinBatchDupes[openCard.id] ?? []).filter(
          (d) => !(review.dismissed[openCard.id] ?? []).includes(`batch:${d.otherId}`) && review.cards[d.otherId]
        )}
        cards={review.cards}
        thumbUrls={thumbUrls}
        ledgerId={ledgerId}
        workspace={workspace}
        busy={busyIds.includes(openCard.id)}
        onDismiss={(key) => dismissMatch(openCard.id, key)}
        onClose={() => dispatchReview({ type: 'close' })}
        onNext={() => dispatchReview({ type: 'next' })}
        onRetry={() => void handleRetry(openCard.id)}
        onSave={async (values) => {
          await saveDraftFields(createClient(), ledgerId, openCard.id, valuesToFinalize(values), userEmail);
          setLoaded((prev) =>
            prev
              ? {
                  ...prev,
                  items: prev.items.map((i) =>
                    i.id === openCard.id
                      ? {
                          ...i,
                          title: values.title,
                          description: values.description,
                          assigned_aesthetic: values.aesthetic,
                          asking_price: values.askingPrice !== '' ? Number(values.askingPrice) : null,
                          purchase_price: values.purchasePrice !== '' ? Number(values.purchasePrice) : null,
                          storage_location: values.storageLocation,
                          condition_notes: values.conditionNotes,
                          date_listed: values.dateListed,
                        }
                      : i
                  ),
                }
              : prev
          );
        }}
        onAdd={async (values) => {
          markBusy([openCard.id], true);
          try {
            const num = await addOne(openCard.id, valuesToFinalize(values));
            dropCards([openCard.id]);
            setNotice(`Added ${num} to inventory.`);
          } finally {
            markBusy([openCard.id], false);
          }
        }}
        onDiscard={async () => {
          markBusy([openCard.id], true);
          try {
            await discardDrafts(createClient(), ledgerId, [openCard.id]);
            dropCards([openCard.id]);
            setNotice('Discarded 1 item.');
          } finally {
            markBusy([openCard.id], false);
          }
        }}
        photos={photosByItem?.[openCard.id]?.map((p) => p.storage_path) ?? openCard.photoPaths}
      />
    );
  }

  const included = includedPhotoCount(grouping);
  const planned = plannedItems(grouping);
  const hasReview = waiting > 0;
  const checkedCount = checkedIds(review).length;

  return (
    <div className="pb-40 lg:pb-10 space-y-5">
      {/* ---------- review list ---------- */}
      {loadError && (
        <div role="alert" className="rounded-[12px] bg-crit-tint p-3.5 text-[15px] text-crit">
          {loadError}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-[12px] bg-pos-tint p-3.5 text-[15px] text-pos flex items-start justify-between gap-3">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setNotice(null)} className="size-11 -m-3 shrink-0 flex items-center justify-center cursor-pointer">
            <X className="size-4" />
          </button>
        </div>
      )}
      {reviewError && (
        <div role="alert" className="rounded-[12px] bg-crit-tint p-3.5 text-[15px] text-crit">
          {reviewError}
        </div>
      )}
      {enqueueError && (
        <div role="alert" className="rounded-[12px] bg-crit-tint p-3.5 text-[15px] text-crit">
          {enqueueError}
        </div>
      )}

      {loading && !loaded && (
        <div className="flex items-center gap-2 text-[14px] text-ink-3">
          <Loader2 className="size-4 animate-spin" /> Loading your batch…
        </div>
      )}

      {hasReview && (
        <section aria-label="Batch review" className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[16px] font-semibold text-ink">{waitingText(waiting)}</h2>
              <p className="text-[14px] text-ink-3 tabular-nums" role="status">
                {progress.label}
                {outOfCredits ? ' · out of scan credits' : ''}
              </p>
            </div>
            <label className="min-h-[44px] inline-flex items-center gap-2 text-[14px] text-ink-2 cursor-pointer">
              <input
                type="checkbox"
                className="size-5 accent-[var(--forest)]"
                checked={checkedCount === waiting && waiting > 0}
                onChange={(e) => dispatchReview({ type: 'setAllChecked', value: e.target.checked })}
              />
              Select all
            </label>
          </div>
          <div className="h-1.5 w-full rounded-full bg-line overflow-hidden" aria-hidden>
            <div
              className="h-full rounded-full bg-forest transition-all duration-500"
              style={{ width: `${progress.total ? (progress.finished / progress.total) * 100 : 0}%` }}
            />
          </div>

          <ul className="space-y-3">
            {review.order.map((id) => {
              const card = review.cards[id];
              const item = itemsById[id];
              const status = statusFor(id);
              const result = resultFor(id);
              const dismissed = review.dismissed[id] ?? [];
              const dupeCount =
                visibleMatches(visualMatches[id] ?? [], dismissed).length +
                visibleMatches(textMatches[id] ?? [], dismissed).length +
                (withinBatchDupes[id] ?? []).filter((d) => !dismissed.includes(`batch:${d.otherId}`)).length;
              const firstDupe =
                visibleMatches(textMatches[id] ?? [], dismissed)[0] ??
                visibleMatches(visualMatches[id] ?? [], dismissed)[0];
              const thumb = card.photoPaths[0] ? thumbUrls[card.photoPaths[0]] : undefined;
              const title = item ? cardTitle(item, result) : card.title || card.itemNumber;
              const under = isUnderPriceFloor(result);
              return (
                <li key={id} className="rounded-[12px] border border-line bg-paper p-3">
                  <div className="flex items-start gap-3">
                    <label className="size-11 -ml-2 -mt-1 shrink-0 flex items-center justify-center cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={`Select ${title}`}
                        className="size-5 accent-[var(--forest)]"
                        checked={Boolean(review.checked[id])}
                        onChange={() => dispatchReview({ type: 'toggleChecked', id })}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => dispatchReview({ type: 'open', id })}
                      className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer min-h-[44px]"
                      aria-label={`Open details for ${title}`}
                    >
                      <div className="size-16 shrink-0 rounded-[8px] overflow-hidden bg-sunken border border-line">
                        {thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={thumb} alt="" className="h-full w-full object-cover" />
                        ) : null}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', STATUS_STYLE[status])}>
                            {status === 'scanning' && <Loader2 className="size-3 inline animate-spin mr-1" aria-hidden />}
                            {STATUS_LABEL[status]}
                          </span>
                          {card.photoPaths.length > 1 && (
                            <span className="text-[12px] text-ink-3">{card.photoPaths.length} photos</span>
                          )}
                        </div>
                        {status === 'ready' && result ? (
                          <>
                            <p className="text-[15px] font-medium text-ink line-clamp-2">{title}</p>
                            <p className="text-[14px] text-ink-2 tabular-nums">
                              {result.estimatedPrice || 'No price range'} · Buy rating{' '}
                              {typeof result.rating === 'number' ? `${result.rating}/100` : '—'}
                            </p>
                            {under && (
                              <p className="inline-block rounded-[6px] bg-warn-tint px-2 py-0.5 text-[12px] font-semibold text-warn">
                                Under $15 — pass
                              </p>
                            )}
                          </>
                        ) : (
                          <p className="text-[14px] text-ink-3">{card.itemNumber}</p>
                        )}
                        {dupeCount > 0 && (
                          <p className="text-[13px] font-medium text-warn">
                            <AlertTriangle className="size-3.5 inline -mt-0.5 mr-1" aria-hidden />
                            {firstDupe
                              ? `${firstDupe.kind === 'photo' ? 'Looks like' : 'Possible duplicate:'} ${firstDupe.itemNumber}${firstDupe.status === 'sold' ? ' (sold)' : ''}`
                              : 'Looks like another photo in this batch'}
                            {dupeCount > 1 ? ` +${dupeCount - 1}` : ''}
                          </p>
                        )}
                      </div>
                      <ChevronRight className="size-5 text-ink-3 shrink-0 self-center" aria-hidden />
                    </button>
                  </div>
                  {status === 'failed' && (
                    <div className="mt-2 flex items-center justify-between gap-3 rounded-[8px] bg-crit-tint p-2.5 text-[13px] text-crit">
                      <span className="min-w-0">{getLatestJobForItem(id)?.error || 'Scan failed.'}</span>
                      <button
                        type="button"
                        onClick={() => void handleRetry(id)}
                        className="shrink-0 min-h-[44px] rounded-[6px] bg-surface border border-crit/30 px-3 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="size-3.5" /> Retry
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ---------- select stage ---------- */}
      <section aria-label="New batch" className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-semibold text-ink">{hasReview ? 'Add more photos' : 'New batch'}</h2>
          <span className="text-[13px] text-ink-3 tabular-nums">
            {grouping.photos.length} / {MAX_BATCH_PHOTOS}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5">
          <label className={cn(BTN_PRIMARY, 'cursor-pointer')}>
            <Camera className="size-4 shrink-0" />
            <span>Take photo</span>
            <input type="file" accept="image/*" capture="environment" onChange={handleFiles} className="sr-only" />
          </label>
          <label className={cn(BTN_SECONDARY, 'cursor-pointer')}>
            <Upload className="size-4 shrink-0" />
            <span>Upload many</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={handleFiles}
              className="sr-only"
            />
          </label>
        </div>

        {preparing > 0 && (
          <p role="status" className="flex items-center gap-2 text-[14px] text-ink-3">
            <Loader2 className="size-4 animate-spin" /> Preparing {preparing} {preparing === 1 ? 'photo' : 'photos'}…
          </p>
        )}
        {selectError && (
          <div role="alert" className="rounded-[12px] bg-crit-tint p-3.5 text-[14px] text-crit">
            {selectError}
          </div>
        )}

        {grouping.photos.length > 0 && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[15px] font-semibold text-ink tabular-nums" aria-live="polite">
                {summaryText(grouping)}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setGroupMode((m) => !m);
                    dispatchGrouping({ type: 'clearSelection' });
                  }}
                  aria-pressed={groupMode}
                  className={cn(BTN_SECONDARY, groupMode && 'bg-forest-tint border-forest')}
                >
                  <Combine className="size-4" /> {groupMode ? 'Done grouping' : 'Group photos'}
                </button>
                <button
                  type="button"
                  onClick={() => dispatchGrouping({ type: 'setAllIncluded', value: included !== grouping.photos.length })}
                  className={BTN_SECONDARY}
                >
                  {included === grouping.photos.length ? 'Uncheck all' : 'Check all'}
                </button>
              </div>
            </div>
            <p className="text-[13px] text-ink-3">
              {groupMode
                ? 'Tap two or more photos, then Combine into one item.'
                : 'One photo = one item. Uncheck a photo to leave it out.'}
            </p>

            <div className="grid grid-cols-3 gap-2.5">
              {grouping.groups.map((group, gi) => {
                const tiles = group.map((pid) => {
                  const p = photoMap[pid];
                  if (!p) return null;
                  const checked = Boolean(grouping.included[pid]);
                  const selected = grouping.selection.includes(pid);
                  const hasMatch = Boolean(selectMatches[pid]?.length) || localPairs.some(([a, b]) => grouping.photos[a].id === pid || grouping.photos[b].id === pid);
                  return (
                    <div
                      key={pid}
                      className={cn(
                        'relative aspect-square rounded-[8px] overflow-hidden bg-sunken border',
                        selected ? 'border-forest ring-2 ring-forest' : 'border-line',
                        !checked && 'opacity-45'
                      )}
                    >
                      <button
                        type="button"
                        aria-label={groupMode ? `Select ${photoIndexLabel(pid)} for grouping` : `Toggle ${photoIndexLabel(pid)}`}
                        aria-pressed={groupMode ? selected : checked}
                        onClick={() =>
                          groupMode
                            ? dispatchGrouping({ type: 'toggleSelected', photoId: pid })
                            : dispatchGrouping({ type: 'toggleIncluded', photoId: pid })
                        }
                        className="absolute inset-0 cursor-pointer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.previewUrl} alt={photoIndexLabel(pid)} className="h-full w-full object-cover" />
                      </button>
                      <span
                        aria-hidden
                        className={cn(
                          'pointer-events-none absolute left-1.5 top-1.5 size-6 rounded-[6px] border-2 flex items-center justify-center',
                          checked ? 'bg-forest border-forest text-white' : 'bg-surface/90 border-line-strong'
                        )}
                      >
                        {checked && <Check className="size-4" />}
                      </span>
                      {hasMatch && (
                        <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-[4px] bg-warn text-white px-1 text-[11px] font-bold">
                          dup?
                        </span>
                      )}
                      {groupMode && selected && (
                        <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-full bg-forest text-white size-6 flex items-center justify-center text-[12px] font-bold">
                          {grouping.selection.indexOf(pid) + 1}
                        </span>
                      )}
                    </div>
                  );
                });
                if (group.length === 1) return tiles[0];
                return (
                  <div key={group.join('-')} className="col-span-3 rounded-[12px] border border-forest/40 bg-forest-tint p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[13px] font-semibold text-forest">One item · {group.length} photos</p>
                      <button
                        type="button"
                        onClick={() => dispatchGrouping({ type: 'split', groupIndex: gi })}
                        className="min-h-[44px] rounded-[8px] border border-line-strong bg-surface px-3 text-[14px] font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Split className="size-4" /> Split
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">{tiles}</div>
                  </div>
                );
              })}
            </div>

            {/* duplicate warnings for the not-yet-uploaded photos */}
            {grouping.groups.map((group) => {
              const matches = mergeMatches(group.map((pid) => selectMatches[pid] ?? []));
              const shown = visibleMatches(matches, selectDismissed);
              if (shown.length === 0 || !group.some((pid) => grouping.included[pid])) return null;
              return (
                <div key={`dm-${group.join('-')}`} className="space-y-1">
                  <p className="text-[13px] text-ink-3">For {group.map(photoIndexLabel).join(' + ')}:</p>
                  <DuplicateBanner
                    matches={shown}
                    thumbUrls={thumbUrls}
                    onDismiss={(m) => setSelectDismissed((prev) => [...prev, m.key])}
                    onDiscard={() => {
                      for (const pid of group) if (grouping.included[pid]) dispatchGrouping({ type: 'toggleIncluded', photoId: pid });
                    }}
                    discardLabel="Leave this one out"
                  />
                </div>
              );
            })}
            {localPairs
              .filter(([a, b]) => {
                const pa = grouping.photos[a].id;
                const pb = grouping.photos[b].id;
                return (
                  groupIndexOf(pa) !== groupIndexOf(pb) &&
                  grouping.included[pa] &&
                  grouping.included[pb] &&
                  !selectDismissed.includes(`local:${pa}:${pb}`)
                );
              })
              .map(([a, b, d]) => {
                const pa = grouping.photos[a].id;
                const pb = grouping.photos[b].id;
                return (
                  <div key={`${pa}-${pb}`} role="status" className="rounded-[12px] border border-warn/30 bg-warn-tint p-3 text-[14px]">
                    <p className="font-semibold text-warn">
                      <AlertTriangle className="size-3.5 inline -mt-0.5 mr-1" aria-hidden />
                      {photoIndexLabel(pa)} looks like {photoIndexLabel(pb)} in this batch
                      <span className="font-normal text-ink-3"> ({d}/64 bits apart)</span>
                    </p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectDismissed((prev) => [...prev, `local:${pa}:${pb}`])}
                        className={BTN_SECONDARY}
                      >
                        Not a duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => dispatchGrouping({ type: 'toggleIncluded', photoId: pb })}
                        className="min-h-[44px] rounded-[8px] border border-crit/30 bg-surface px-3.5 text-[14px] font-medium text-crit cursor-pointer"
                      >
                        Leave {photoIndexLabel(pb)} out
                      </button>
                    </div>
                  </div>
                );
              })}
          </>
        )}
      </section>

      {/* ---------- sticky action bar ---------- */}
      <div className="fixed bottom-[calc(60px+env(safe-area-inset-bottom))] left-0 right-0 z-20 bg-surface/95 backdrop-blur border-t border-line px-4 py-3 lg:static lg:bg-transparent lg:backdrop-blur-none lg:border-0 lg:p-0">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center gap-3">
          {groupMode && grouping.selection.length > 0 ? (
            <>
              <button
                type="button"
                disabled={!canCombine(grouping)}
                onClick={() => dispatchGrouping({ type: 'combine' })}
                className={cn(BTN_PRIMARY, 'flex-1')}
              >
                <Combine className="size-4" /> Combine {grouping.selection.length} into one item
              </button>
              <button type="button" onClick={() => dispatchGrouping({ type: 'clearSelection' })} className={BTN_SECONDARY}>
                Clear
              </button>
            </>
          ) : (
            <>
              {grouping.photos.length > 0 && (
                <button
                  type="button"
                  disabled={planned.length === 0 || creating !== null || preparing > 0}
                  onClick={() => void handleContinue()}
                  className={cn(BTN_PRIMARY, 'flex-1')}
                >
                  {creating ? (
                    <>
                      <Loader2 className="size-4 animate-spin" /> Uploading {creating.done} of {creating.total}…
                    </>
                  ) : (
                    <>Continue — scan {planned.length} {planned.length === 1 ? 'item' : 'items'}</>
                  )}
                </button>
              )}
              {hasReview && (
                <>
                  <button
                    type="button"
                    disabled={checkedCount === 0 || bulkBusy}
                    onClick={() => void handleAddChecked()}
                    className={cn(BTN_PRIMARY, grouping.photos.length === 0 && 'flex-1')}
                  >
                    {bulkBusy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                    Add checked{checkedCount > 0 ? ` (${checkedCount})` : ''}
                  </button>
                  <button
                    type="button"
                    disabled={checkedCount === 0 || bulkBusy}
                    onClick={() => void handleDiscardIds(checkedIds(review))}
                    className={cn(BTN_SECONDARY, 'text-crit')}
                  >
                    Discard checked
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// =====================================================================================
// Detail block (same fields as the Single tab; editable)
// =====================================================================================

interface BatchDetailProps {
  card: ReviewCard;
  ledgerId: string;
  workspace: WorkspaceContext;
  item: InventoryItem;
  position: number;
  total: number;
  status: CardStatus;
  result: ResearchResult | null;
  errorText: string | null;
  photos: string[];
  photoMatches: DupeMatch[];
  textMatches: DupeMatch[];
  batchMatches: { otherId: string; distance: number }[];
  cards: Record<string, ReviewCard>;
  thumbUrls: Record<string, string>;
  busy: boolean;
  onDismiss: (key: string) => void;
  onClose: () => void;
  onNext: () => void;
  onRetry: () => void;
  onSave: (values: ItemFormValues) => Promise<void>;
  onAdd: (values: ItemFormValues) => Promise<void>;
  onDiscard: () => Promise<void>;
}

function BatchDetail({
  card,
  item,
  position,
  total,
  status,
  result,
  errorText,
  photos,
  photoMatches,
  textMatches,
  batchMatches,
  cards,
  thumbUrls,
  busy,
  onDismiss,
  onClose,
  onNext,
  onRetry,
  onSave,
  onAdd,
  onDiscard,
  ledgerId,
  workspace,
}: BatchDetailProps) {
  const [values, setValues] = useState<ItemFormValues>(() => itemToValues(item, result));
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailThumbs, setDetailThumbs] = useState<Record<string, string>>({});
  const seededFromResult = useRef(Boolean(result));

  // When the scan lands while the card is open, fill empty fields from it (never clobber edits).
  useEffect(() => {
    if (!result || seededFromResult.current) return;
    seededFromResult.current = true;
    setValues((prev) => {
      const fromResult = itemToValues({ ...item, title: prev.title.trim() ? prev.title : '', description: prev.description }, result);
      return { ...prev, title: prev.title.trim() ? prev.title : fromResult.title, description: prev.description || fromResult.description, aesthetic: touched ? prev.aesthetic : fromResult.aesthetic };
    });
  }, [result, item, touched]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const urls = await signThumbPaths(photos);
      if (!cancelled) setDetailThumbs(urls);
    })();
    return () => {
      cancelled = true;
    };
  }, [photos]);

  const comps: CompListing[] = useMemo(
    () =>
      ebayCompsToListings(result?.ebayComps, {
          idPrefix: card.id,
          itemId: card.id,
          ledgerId,
          capturedAt: result?.finished_at ?? '',
          workspace,
        }),
    [result, card.id, ledgerId, workspace]
  );

  const patch = (p: Partial<ItemFormValues>) => {
    setTouched(true);
    setValues((prev) => ({ ...prev, ...p }));
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    }
  };

  const saveThen = async (after: () => void) => {
    await run(async () => {
      if (touched) await onSave(values);
      after();
    });
  };

  return (
    <div className="pb-40 lg:pb-10 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => void saveThen(onClose)} className={BTN_SECONDARY}>
          ‹ Back to list
        </button>
        <p className="text-[14px] text-ink-3 tabular-nums">
          {position} of {total}
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-[12px] bg-crit-tint p-3.5 text-[15px] text-crit">
          {error}
        </div>
      )}

      <section className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-semibold text-ink">Photos</h2>
          <span className={cn('rounded-full px-2 py-0.5 text-[12px] font-semibold', STATUS_STYLE[status])}>
            {STATUS_LABEL[status]}
          </span>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          {photos.map((path, idx) => (
            <div key={path} className="relative aspect-square rounded-[8px] overflow-hidden bg-sunken border border-line">
              {detailThumbs[path] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={detailThumbs[path]} alt={`Photo ${idx + 1}`} className="h-full w-full object-cover" />
              )}
              {idx === 0 && (
                <span className="absolute left-1.5 top-1.5 rounded-[4px] bg-forest text-white px-1.5 py-0.5 text-[11px] font-semibold">
                  Cover
                </span>
              )}
            </div>
          ))}
        </div>

        <DuplicateBanner
          matches={photoMatches}
          thumbUrls={thumbUrls}
          onDismiss={(m) => onDismiss(m.key)}
          onDiscard={() => void run(onDiscard)}
          discarding={busy}
        />
        {batchMatches.map((d) => {
          const other = cards[d.otherId];
          const key = `batch:${d.otherId}`;
          return (
            <div key={key} role="status" className="rounded-[12px] border border-warn/30 bg-warn-tint p-3 text-[14px]">
              <p className="font-semibold text-warn">
                <AlertTriangle className="size-3.5 inline -mt-0.5 mr-1" aria-hidden />
                Looks like another item in this batch ({other.itemNumber})
              </p>
              <p className="text-[12px] text-ink-3 tabular-nums">Photo match ({d.distance}/64 bits apart)</p>
              <div className="mt-1 flex flex-wrap gap-2">
                <button type="button" onClick={() => onDismiss(key)} className={BTN_SECONDARY}>
                  Not a duplicate
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(onDiscard)}
                  className="min-h-[44px] rounded-[8px] border border-crit/30 bg-surface px-3.5 text-[14px] font-medium text-crit cursor-pointer disabled:opacity-60"
                >
                  Discard this one
                </button>
              </div>
            </div>
          );
        })}

        <PurchaseFields values={values} onChange={patch} currency={workspace.currency} />
      </section>

      <section className="rounded-[20px] bg-surface p-4 sm:p-5 shadow-e1 border border-line space-y-4">
        <h2 className="text-[16px] font-semibold text-ink">Scan result</h2>
        {(status === 'queued' || status === 'scanning') && (
          <p role="status" className="flex items-center gap-2 text-[14px] text-ink-2">
            <Loader2 className="size-4 animate-spin text-forest" />
            {status === 'queued' ? 'Queued — waiting for its turn…' : 'Scanning (fast)…'}
          </p>
        )}
        {status === 'failed' && (
          <div role="alert" className="rounded-[12px] bg-crit-tint p-3.5 text-[14px] text-crit flex items-center justify-between gap-3">
            <span>{errorText || 'Scan failed.'}</span>
            <button type="button" onClick={onRetry} className="shrink-0 min-h-[44px] rounded-[6px] bg-surface border border-crit/30 px-3 text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer">
              <RotateCcw className="size-3.5" /> Retry
            </button>
          </div>
        )}
        {result && (
          <>
            <ResearchResultView
              estimatedPrice={result.estimatedPrice}
              timeFrame={result.timeFrame}
              rating={result.rating}
              profitPotential={result.profitPotential}
              recommendedPlatform={result.recommendedPlatform}
              background={result.background}
              comps={comps}
              latestResult={result}
            />
            <DuplicateBanner
              matches={textMatches}
              thumbUrls={thumbUrls}
              onDismiss={(m) => onDismiss(m.key)}
              onDiscard={() => void run(onDiscard)}
              discarding={busy}
            />
          </>
        )}
      </section>

      <ItemDetailsFields
        values={values}
        onChange={patch}
        heading={result ? 'Review & edit before adding' : 'Item details'}
        aestheticAuto={result?.assigned_aesthetic ?? null}
        showItemNumber={false}
        currency={workspace.currency}
      />

      <div className="fixed bottom-[calc(60px+env(safe-area-inset-bottom))] left-0 right-0 z-20 bg-surface/95 backdrop-blur border-t border-line px-4 py-3 lg:static lg:bg-transparent lg:backdrop-blur-none lg:border-0 lg:p-0">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} onClick={() => void run(() => onAdd(values))} className={cn(BTN_PRIMARY, 'flex-1')}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            Add to inventory
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(onDiscard)}
            className={cn(BTN_SECONDARY, 'text-crit')}
          >
            Discard
          </button>
          {total > 1 && (
            <button type="button" disabled={busy} onClick={() => void saveThen(onNext)} className={BTN_SECONDARY}>
              Next ›
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
