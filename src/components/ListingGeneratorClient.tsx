'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  RefreshCw,
  Share2,
  Undo2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import {
  ETSY_MAX_TAGS,
  formatCopyAllText,
  getTitleLimitStatus,
  LISTING_PLATFORMS,
  LISTING_TONES,
} from '@/lib/listings';
import {
  buildStoreZip,
  canShareFiles,
  preparePackImages,
  sortPhotosCoverFirst,
  triggerBlobDownload,
} from '@/lib/photo-zip';
import type {
  InventoryItem,
  ItemPhoto,
  ListedOnEntry,
  ListingDraftPlatform,
  ListingDrafts,
  ListingPlatformKey,
  ListingTone,
  ResearchJob,
} from '@/lib/types';
import { HangTag } from './HangTag';
import { CoverStudio } from './CoverStudio';
import { visiblePhotos } from '@/lib/visible-photos';
import type { WorkspaceContext } from '@/lib/workspace';

interface ListingGeneratorClientProps {
  initialItem: InventoryItem;
  userEmail?: string | null;
  ledgerId: string;
  workspace: WorkspaceContext;
  /** ledger.cover_credits from the session (Cover Studio badge). */
  coverCredits?: number;
}

function emptyPlatformDraft(): ListingDraftPlatform {
  return { title: '', body: '', fields: [] };
}

const DRAFT_CONFLICT = 'Listing drafts changed in another tab or during a rewrite. Copy any unsaved text, reload this page, and review the latest drafts.';
const SAVE_FAILED = 'Could not save your listing edits. Try again.';

function sameDraftValue(a: unknown, b: unknown) {
  // JSONB and generation responses need not order object keys the same way.
  const json = (value: unknown) => JSON.stringify(value, (_key, entry) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : entry
  );
  return json(a) === json(b);
}

function mergeDraftEdits(base: ListingDrafts, local: ListingDrafts, current: ListingDrafts) {
  const merged = { ...current };
  const saved = { ...base };
  const copyField = <K extends keyof ListingDraftPlatform,>(
    key: K, before: ListingDraftPlatform, edited: ListingDraftPlatform,
    remote: ListingDraftPlatform, next: ListingDraftPlatform, nextBase: ListingDraftPlatform,
  ) => {
    if (sameDraftValue(edited[key], before[key])) return false;
    if (!sameDraftValue(remote[key], before[key])) throw new Error(DRAFT_CONFLICT);
    next[key] = nextBase[key] = edited[key];
    return true;
  };
  for (const { key } of LISTING_PLATFORMS) {
    const before = base[key] ?? emptyPlatformDraft();
    const edited = local[key] ?? emptyPlatformDraft();
    const remote = current[key] ?? emptyPlatformDraft();
    const next = { ...remote };
    const nextBase = { ...before };
    let changed = false;
    for (const field of ['title', 'body', 'tags', 'fields'] as const) {
      changed = copyField(field, before, edited, remote, next, nextBase) || changed;
    }
    if (changed) {
      merged[key] = next;
      saved[key] = nextBase;
    }
    if (local.copied?.[key] && !base.copied?.[key]) {
      merged.copied = { ...merged.copied, [key]: true };
      saved.copied = { ...saved.copied, [key]: true };
    }
  }
  return { merged, saved };
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ListingGeneratorClient({
  initialItem,
  userEmail,
  ledgerId,
  workspace,
  coverCredits = 0,
}: ListingGeneratorClientProps) {
  const router = useRouter();
  const [item, setItem] = useState<InventoryItem>(initialItem);
  const replacePhotos = useCallback((photos: ItemPhoto[]) => setItem((prev) => ({ ...prev, photos })), []);
  const [drafts, setDrafts] = useState<ListingDrafts>(() => initialItem.listing_drafts ?? {});
  const latestDrafts = useRef(drafts);
  // Keep the baseline for what the tab has seen, not the whole last server row.
  const savedDrafts = useRef(drafts);
  const replaceDrafts = useCallback((value: ListingDrafts) => {
    latestDrafts.current = value;
    setDrafts(value);
  }, []);
  const [activeTab, setActiveTab] = useState<ListingPlatformKey>('marketplace');
  const [tone, setTone] = useState<ListingTone>(initialItem.listing_drafts?.tone ?? 'warm');
  const [copiedBlock, setCopiedBlock] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const generatingRef = useRef(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<{
    platform: ListingPlatformKey;
    draft: ListingDraftPlatform;
    rewritten: ListingDraftPlatform;
    token: string;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [packBusy, setPackBusy] = useState(false);
  const [markingListed, setMarkingListed] = useState(false);
  const supportsShare = useSyncExternalStore(
    () => () => {},
    () => canShareFiles(),
    () => false
  );

  const tabRefs = useRef<Record<ListingPlatformKey, HTMLButtonElement | null>>({
    marketplace: null,
    ebay: null,
    etsy: null,
  });
  const autoTriggeredRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const orderedPhotos = useMemo(
    () => sortPhotosCoverFirst(visiblePhotos(item.photos)),
    [item.photos]
  );
  const coverPhoto = orderedPhotos[0];

  const pendingSave = useRef<Promise<string | null> | null>(null);
  const saveConflict = useRef(false);
  const persistDrafts = useCallback(
    (expectedMarketplace?: ListingDraftPlatform) => {
      if (!isSupabaseConfigured()) return Promise.resolve(SAVE_FAILED);
      const local = latestDrafts.current;
      // Diff after earlier same-tab saves advance the baseline, not at blur/click time.
      const save = (pendingSave.current ?? Promise.resolve(null)).then(async (previousError) => {
        if (expectedMarketplace && previousError) return previousError;
        if (saveConflict.current) return DRAFT_CONFLICT;
        try {
          const base = savedDrafts.current;
          const hasEdits = !sameDraftValue(base, mergeDraftEdits(base, local, base).saved);
          if (!hasEdits && !expectedMarketplace) {
            setSaveError(null);
            setSaveState('saved');
            return null;
          }
          if (hasEdits) setSaveState('saving');
          const client = createClient();
          const { data, error } = await client.from('items')
            .select('listing_drafts').eq('id', item.id).eq('ledger_id', item.ledger_id).is('deleted_at', null).single();
          if (error || !data) throw new Error(SAVE_FAILED);
          const current = data.listing_drafts as ListingDrafts;
          const { merged, saved } = mergeDraftEdits(base, local, current);
          if (hasEdits && !sameDraftValue(merged, current)) {
            const { data: updated, error: updateError } = await client.rpc('save_listing_drafts', {
              p_item_id: item.id, p_ledger_id: item.ledger_id, p_expected: current, p_drafts: merged,
            });
            if (updateError) throw new Error(SAVE_FAILED);
            if (!updated) throw new Error(DRAFT_CONFLICT);
          }
          savedDrafts.current = saved;
          setSaveError(null);
          setSaveState('saved');
          if (expectedMarketplace) {
            if (!sameDraftValue(expectedMarketplace, merged.marketplace)) return DRAFT_CONFLICT;
            if (generatingRef.current || !sameDraftValue(expectedMarketplace, latestDrafts.current.marketplace)) {
              return 'Your Marketplace draft is still changing. Review it and try sending again.';
            }
          }
          return null;
        } catch (err) {
          const conflict = err instanceof Error && err.message === DRAFT_CONFLICT;
          if (conflict) saveConflict.current = true;
          const message = conflict ? DRAFT_CONFLICT : SAVE_FAILED;
          setSaveError(message);
          setSaveState('error');
          return message;
        }
      }).finally(() => {
        if (pendingSave.current === save) pendingSave.current = null;
      });
      pendingSave.current = save;
      return save;
    },
    [item.id, item.ledger_id]
  );

  const runGeneration = useCallback(
    async (targetPlatform: 'all' | ListingPlatformKey, targetTone: ListingTone) => {
      if (generatingRef.current) return;
      generatingRef.current = true;
      setGenerating(true);
      setGenError(null);
      setUndoSnapshot(null);
      const previous = targetPlatform !== 'all' ? latestDrafts.current[targetPlatform] : undefined;

      const acceptGeneratedDrafts = async (result: ListingDrafts) => {
        const { tone, generated_at, engine, model_used } = result;
        const generated: ListingDrafts = { tone, generated_at, engine, model_used };
        // The run route returns the merged row. Only the requested
        // platforms are newly generated; don't adopt other platforms from it.
        for (const { key } of LISTING_PLATFORMS) {
          if ((targetPlatform === 'all' || targetPlatform === key) && result[key]) {
            generated[key] = result[key];
          }
        }
        savedDrafts.current = { ...savedDrafts.current, ...generated };
        replaceDrafts({ ...latestDrafts.current, ...generated });
        if (targetPlatform === 'all' || !previous || !generated[targetPlatform] || !result.generated_at) return;

        // OLD comes from the rewrite's actual UPDATE, not a read before inference.
        const { data } = await createClient().from('items')
          .select('listing_drafts,listing_rewrite').eq('id', item.id).eq('ledger_id', item.ledger_id)
          .is('deleted_at', null).maybeSingle();
        const record = data?.listing_rewrite as { token: string; before: ListingDrafts } | null | undefined;
        if (record && sameDraftValue(data?.listing_drafts, result)
          && sameDraftValue(record.before[targetPlatform], previous)
          && !sameDraftValue(generated[targetPlatform], previous)) {
          setUndoSnapshot({ platform: targetPlatform, draft: previous, rewritten: generated[targetPlatform], token: record.token });
        }
      };

      try {
        // Save all current input before starting a server-side rewrite.
        const flushError = await persistDrafts();
        if (flushError) throw new Error(flushError);

        const enqRes = await fetch('/api/listings/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            itemId: item.id,
            tone: targetTone,
            platform: targetPlatform,
          }),
        });
        const enqData = (await enqRes.json()) as {
          job?: ResearchJob;
          error?: string;
        };
        if (!enqRes.ok || !enqData.job) {
          throw new Error(enqData.error || 'Failed to start listing generation');
        }

        const jobId = enqData.job.id;
        const runRes = await fetch('/api/listings/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId }),
        });
        const runData = (await runRes.json()) as {
          drafts?: ListingDrafts;
          job?: ResearchJob;
          error?: string;
        };
        if (!runRes.ok) {
          throw new Error(runData.error || 'Listing generation failed');
        }
        if (runData.drafts) {
          await acceptGeneratedDrafts(runData.drafts);
          return;
        }

        // Another tab already claimed this job: wait briefly for its result.
        const startMs = Date.now();
        while (Date.now() - startMs < 75_000) {
          await new Promise((r) => setTimeout(r, 1500));
          const stRes = await fetch(`/api/research/status?jobIds=${encodeURIComponent(jobId)}`);
          if (!stRes.ok) continue;
          const stData = (await stRes.json()) as { jobs?: ResearchJob[] };
          const job = stData.jobs?.[0];
          if (!job) continue;
          if (job.status === 'done') {
            await acceptGeneratedDrafts((job.result ?? {}) as ListingDrafts);
            return;
          }
          if (job.status === 'failed') {
            throw new Error(job.error || 'Listing generation failed');
          }
        }

        throw new Error('Listing generation timed out. Please try again.');
      } catch (err) {
        setGenError(err instanceof Error ? err.message : 'Listing generation failed');
      } finally {
        generatingRef.current = false;
        setGenerating(false);
      }
    },
    [item.id, item.ledger_id, persistDrafts, replaceDrafts]
  );

  useEffect(() => {
    if (autoTriggeredRef.current) return;
    const hasAnyDraft = Boolean(drafts.marketplace || drafts.ebay || drafts.etsy);
    if (!hasAnyDraft && !generating) {
      // Mark as triggered inside the timer, not before it: React StrictMode runs
      // setup → cleanup → setup in development, and setting the ref before the
      // first timer is cleared would permanently suppress auto-generation.
      const timer = setTimeout(() => {
        if (autoTriggeredRef.current) return;
        autoTriggeredRef.current = true;
        void runGeneration('all', tone);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [drafts.ebay, drafts.etsy, drafts.marketplace, generating, runGeneration, tone]);

  const currentDraft: ListingDraftPlatform =
    drafts[activeTab] ?? emptyPlatformDraft();

  const titleStatus = getTitleLimitStatus(currentDraft.title, activeTab);

  const updateCurrentDraft = (patch: Partial<ListingDraftPlatform>) => {
    if (generatingRef.current) return;
    if (undoSnapshot?.platform === activeTab) setUndoSnapshot(null);
    const prev = latestDrafts.current;
    replaceDrafts({
      ...prev,
      [activeTab]: {
        ...(prev[activeTab] ?? emptyPlatformDraft()),
        ...patch,
      },
    });
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx =
      (idx + (e.key === 'ArrowRight' ? 1 : -1) + LISTING_PLATFORMS.length) %
      LISTING_PLATFORMS.length;
    const nextPlatform = LISTING_PLATFORMS[nextIdx].key;
    setActiveTab(nextPlatform);
    tabRefs.current[nextPlatform]?.focus();
  };

  const markTabCopied = async (platform: ListingPlatformKey) => {
    const current = latestDrafts.current;
    if (generatingRef.current || current.copied?.[platform]) return;
    replaceDrafts({ ...current, copied: { ...current.copied, [platform]: true } });
    await persistDrafts();
  };

  const handleCopyBlock = async (blockId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBlock(blockId);
      await markTabCopied(activeTab);
      setTimeout(() => {
        setCopiedBlock((cur) => (cur === blockId ? null : cur));
      }, 1600);
    } catch {
      showToast('Could not access clipboard');
    }
  };

  const handleCopyAll = async () => {
    const text = formatCopyAllText(currentDraft, activeTab);
    try {
      await navigator.clipboard.writeText(text);
      await markTabCopied(activeTab);
      const label =
        LISTING_PLATFORMS.find((p) => p.key === activeTab)?.label ?? activeTab;
      showToast(
        activeTab === 'etsy' && currentDraft.tags?.length
          ? `Title + description + tags copied for ${label}`
          : `Title + description copied for ${label}`
      );
    } catch {
      showToast('Could not access clipboard');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    if (generatingRef.current) return;
    if (undoSnapshot?.platform === activeTab) setUndoSnapshot(null);
    const nextTags = (currentDraft.tags ?? []).filter((t) => t !== tagToRemove);
    const nextDrafts: ListingDrafts = {
      ...drafts,
      [activeTab]: { ...currentDraft, tags: nextTags },
    };
    replaceDrafts(nextDrafts);
    void persistDrafts();
  };

  const handleUndoRewrite = async () => {
    if (generatingRef.current || !undoSnapshot) return;
    const { platform, draft, rewritten, token } = undoSnapshot;
    if (!sameDraftValue(latestDrafts.current[platform], rewritten)) return;
    generatingRef.current = true;
    setGenerating(true);
    setGenError(null);
    setUndoSnapshot(null);
    try {
      const pendingError = await pendingSave.current;
      if (pendingError) throw new Error(pendingError);
      const { data, error } = await createClient().rpc('undo_listing_rewrite', {
        p_item_id: item.id, p_ledger_id: item.ledger_id, p_token: token, p_platform: platform, p_seen_before: draft,
      });
      if (error) throw new Error(SAVE_FAILED);
      if (!data) throw new Error(DRAFT_CONFLICT);
      savedDrafts.current = { ...savedDrafts.current, [platform]: draft };
      replaceDrafts({ ...latestDrafts.current, [platform]: draft });
      showToast('Previous draft restored');
    } catch (err) {
      setGenError(err instanceof Error ? err.message : SAVE_FAILED);
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const handleDownloadPack = async () => {
    if (orderedPhotos.length === 0) {
      showToast('No photos on this item');
      return;
    }
    setPackBusy(true);
    try {
      const entries = await preparePackImages(orderedPhotos, item.item_number);
      if (entries.length === 0) {
        showToast('Photos could not be loaded');
        return;
      }

      if (supportsShare) {
        try {
          const files = entries.map(
            (e) => new File([new Uint8Array(e.data)], e.name, { type: 'image/jpeg' })
          );
          if (navigator.canShare?.({ files })) {
            await navigator.share({
              files,
              title: `${item.item_number} photos`,
            });
            showToast(`Shared ${entries.length} photos`);
            return;
          }
        } catch (shareErr) {
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            return;
          }
        }
      }

      const zipBlob = buildStoreZip(entries);
      const filename = `${item.item_number}-photos.zip`;
      triggerBlobDownload(zipBlob, filename);
      showToast(`${filename} downloading · ${entries.length} photos`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to prepare photo pack');
    } finally {
      setPackBusy(false);
    }
  };

  const handleMarkListed = async () => {
    setMarkingListed(true);
    try {
      const existing = Array.isArray(item.listed_on) ? item.listed_on : [];
      const today = todayIsoDate();
      const hasEntry = existing.some((e) => e.platform === activeTab);
      const nextListedOn: ListedOnEntry[] = hasEntry
        ? existing.map((e) =>
            e.platform === activeTab
              ? { ...e, listed_at: e.listed_at || today, delisted_at: null }
              : e
          )
        : [...existing, { platform: activeTab, listed_at: today, delisted_at: null }];

      if (isSupabaseConfigured()) {
        const supabase = createClient();
        const { error } = await supabase
          .from('items')
          .update({
            listed_on: nextListedOn,
            updated_by: userEmail ?? null,
          })
          .eq('id', item.id)
          .eq('ledger_id', ledgerId);
        if (error) throw error;
      }

      router.push(`/item/${item.id}`);
      router.refresh();
    } catch {
      showToast('Failed to mark as listed');
      setMarkingListed(false);
    }
  };

  return (
    <div className="pt-4 pb-[calc(96px+env(safe-area-inset-bottom))] lg:py-6">
      <header className="flex items-center gap-3 pb-4">
        <Link
          href={`/item/${item.id}`}
          aria-label="Back to item"
          className="size-11 -m-0.5 rounded-[8px] flex items-center justify-center text-ink-2 hover:bg-sunken active:bg-sunken active:opacity-70"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="font-display text-[22px] lg:text-[28px] font-medium text-ink flex-1 min-w-0">
          Listings
          <span className="ml-2 align-middle text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-3">
            {workspace.currency}
          </span>
        </h1>
        <span
          role="status"
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold',
            generating && 'bg-info-tint text-info',
            !generating && saveState === 'saved' && 'bg-pos-tint text-pos',
            !generating && saveState === 'saving' && 'bg-info-tint text-info',
            !generating && saveState === 'error' && 'bg-crit-tint text-crit'
          )}
        >
          {generating ? (
            'Generating…'
          ) : saveState === 'saved' ? (
            <>
              <Check className="size-3.5" />
              Edits saved
            </>
          ) : saveState === 'saving' ? (
            'Saving…'
          ) : (
            'Not saved'
          )}
        </span>
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="min-w-0">
          <div className="flex items-center gap-3 p-3 rounded-[12px] bg-surface shadow-e1 mb-4">
            <div className="size-12 rounded-[8px] bg-sunken overflow-hidden shrink-0">
              {coverPhoto?.signed_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={coverPhoto.signed_url}
                  alt={item.title || item.item_number}
                  className="size-full object-cover"
                />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <HangTag code={item.item_number} />
              </div>
              <div className="text-[15px] font-semibold text-ink truncate mt-0.5">
                {item.title || item.description || item.item_number}
              </div>
            </div>
            {item.asking_price !== null && item.asking_price !== undefined && (
              <span className="text-[14px] text-ink-3 num shrink-0">
                ${Math.round(item.asking_price)}
              </span>
            )}
          </div>

          <div
            className="flex gap-1 border-b border-line mb-4 overflow-x-auto"
            role="tablist"
            aria-label="Platform"
          >
            {LISTING_PLATFORMS.map((p, idx) => {
              const selected = activeTab === p.key;
              const isCopied = Boolean(drafts.copied?.[p.key]);
              return (
                <button
                  key={p.key}
                  ref={(el) => {
                    tabRefs.current[p.key] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${p.key}`}
                  aria-selected={selected}
                  aria-controls="listing-tabpanel"
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(p.key)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={cn(
                    'relative flex items-center gap-2 min-h-[48px] px-3.5 text-[15px] font-semibold whitespace-nowrap transition-colors cursor-pointer',
                    selected ? 'text-ink' : 'text-ink-3 hover:text-ink'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 rounded-full',
                      isCopied ? 'bg-pos' : 'bg-line-strong'
                    )}
                  />
                  <span>{p.label}</span>
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="absolute left-2.5 right-2.5 bottom-0 h-[2px] rounded-full bg-forest"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div
            className="flex flex-wrap items-center gap-2 mb-4"
            role="group"
            aria-label="Rewrite tone"
          >
            {LISTING_TONES.map((t) => {
              const pressed = tone === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => setTone(t.key)}
                  className={cn(
                    'min-h-[36px] px-3 rounded-[8px] text-[14px] font-medium transition-colors cursor-pointer',
                    pressed
                      ? 'bg-forest-tint text-forest ring-1 ring-inset ring-forest'
                      : 'bg-surface text-ink-2 ring-1 ring-inset ring-line hover:text-ink'
                  )}
                >
                  {t.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={generating}
              onClick={() => runGeneration(activeTab, tone)}
              className="min-h-[36px] px-3 rounded-[8px] text-[14px] font-medium bg-surface text-ink-2 ring-1 ring-inset ring-line hover:text-ink inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={cn('size-4', generating && 'animate-spin')} />
              Rewrite
            </button>
            {undoSnapshot && undoSnapshot.platform === activeTab && (
              <button
                type="button"
                onClick={handleUndoRewrite}
                disabled={generating}
                className="min-h-[36px] px-3 rounded-[8px] text-[14px] font-medium text-forest hover:bg-forest-tint inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Undo2 className="size-4" />
                Undo rewrite
              </button>
            )}
          </div>

          {genError && (
            <div
              role="alert"
              className="mb-4 rounded-[12px] bg-crit-tint p-3 text-[14px] text-crit flex items-center justify-between gap-3"
            >
              <span>{genError}</span>
              <button
                type="button"
                onClick={() => runGeneration(activeTab, tone)}
                className="font-semibold underline shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {saveError && <p role="alert" className="mb-4 text-[14px] text-crit">{saveError}</p>}

          <div
            id="listing-tabpanel"
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
            className="space-y-3"
          >
            <div className="p-3.5 rounded-[12px] bg-surface shadow-e1">
              <div className="flex items-center gap-2 mb-2">
                <span className="flex-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2">
                  Title
                </span>
                <span
                  className={cn(
                    'text-[12px] num',
                    titleStatus.over ? 'text-crit font-semibold' : 'text-ink-3'
                  )}
                >
                  {titleStatus.length}/{titleStatus.limit}
                </span>
                <CopyButton
                  label="title"
                  copied={copiedBlock === 'title'}
                  onClick={() => handleCopyBlock('title', currentDraft.title)}
                />
              </div>
              <textarea
                rows={2}
                aria-label="Title"
                value={currentDraft.title}
                disabled={generating}
                onChange={(e) => updateCurrentDraft({ title: e.target.value })}
                onBlur={() => { if (!generatingRef.current) void persistDrafts(); }}
                placeholder={generating ? 'Writing title…' : 'Listing title'}
                className="w-full bg-transparent border-0 p-0 resize-none font-semibold text-[16px] leading-[24px] text-ink focus:outline-none"
              />
            </div>

            <div className="p-3.5 rounded-[12px] bg-surface shadow-e1">
              <div className="flex items-center gap-2 mb-2">
                <span className="flex-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2">
                  Description
                </span>
                <CopyButton
                  label="description"
                  copied={copiedBlock === 'body'}
                  onClick={() => handleCopyBlock('body', currentDraft.body)}
                />
              </div>
              <textarea
                rows={activeTab === 'etsy' ? 11 : 8}
                aria-label="Description"
                value={currentDraft.body}
                disabled={generating}
                onChange={(e) => updateCurrentDraft({ body: e.target.value })}
                onBlur={() => { if (!generatingRef.current) void persistDrafts(); }}
                placeholder={generating ? 'Writing description…' : 'Listing description'}
                className="w-full bg-transparent border-0 p-0 resize-y text-[16px] leading-[24px] text-ink focus:outline-none"
              />
            </div>


            {activeTab === 'etsy' && (
              <div className="p-3.5 rounded-[12px] bg-surface shadow-e1">
                <div className="flex items-center gap-2 mb-2">
                  <span className="flex-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2">
                    Tags
                  </span>
                  <span className="text-[12px] text-ink-3 num">
                    {(currentDraft.tags ?? []).length}/{ETSY_MAX_TAGS}
                  </span>
                  <CopyButton
                    label="tags"
                    copied={copiedBlock === 'tags'}
                    onClick={() =>
                      handleCopyBlock('tags', (currentDraft.tags ?? []).join(', '))
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(currentDraft.tags ?? []).map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 h-[30px] pl-2.5 pr-1.5 rounded-full bg-sunken text-[14px] text-ink-2"
                    >
                      <span>{tag}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTag(tag)}
                        disabled={generating}
                        aria-label={`Remove tag ${tag}`}
                        className="size-5 rounded-full flex items-center justify-center hover:bg-line text-ink-3 hover:text-ink cursor-pointer"
                      >
                        <X className="size-3.5" />
                      </button>
                    </span>
                  ))}
                  {(currentDraft.tags ?? []).length === 0 && (
                    <span className="text-[14px] text-ink-3">
                      {generating ? 'Generating tags…' : 'No tags'}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="p-3.5 rounded-[12px] bg-surface shadow-e1">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-2">
                  Fields to fill
                </span>
              </div>
              {currentDraft.fields && currentDraft.fields.length > 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  {currentDraft.fields.map((f, idx) => (
                    <div key={`${f.label}-${idx}`}>
                      <div className="text-[13px] text-ink-3">{f.label}</div>
                      <div className="text-[15px] font-semibold text-ink num">
                        {f.value}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[14px] text-ink-3">
                  {generating
                    ? 'Preparing platform specifics…'
                    : 'Platform fields will appear after generation.'}
                </p>
              )}
            </div>
          </div>
        </div>

        <aside className="lg:sticky lg:top-6 space-y-4">
          <section
            aria-labelledby="pk-h"
            className="p-4 rounded-[20px] bg-surface shadow-e1"
          >
            <div className="flex items-baseline gap-2">
              <h2 id="pk-h" className="text-[17px] font-semibold text-ink flex-1">
                Photo pack
              </h2>
              <span className="text-[14px] text-ink-3 num">
                {orderedPhotos.length} photo{orderedPhotos.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5 my-3">
              {orderedPhotos.slice(0, 4).map((p, idx) => (
                <div
                  key={p.id}
                  className="relative aspect-square rounded-[8px] bg-sunken overflow-hidden"
                >
                  {(p.thumb_url ?? p.signed_url) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.thumb_url ?? p.signed_url}
                      alt={`Photo ${idx + 1}`}
                      className="size-full object-cover"
                    />
                  )}
                  {idx === 3 && orderedPhotos.length > 4 && (
                    <span className="absolute inset-0 bg-ink/55 text-white text-[13px] font-semibold flex items-center justify-center">
                      +{orderedPhotos.length - 4}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={packBusy || orderedPhotos.length === 0}
              onClick={handleDownloadPack}
              className="w-full min-h-[44px] rounded-[8px] bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-sunken font-semibold text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer"
            >
              {supportsShare ? (
                <Share2 className="size-5" />
              ) : (
                <Download className="size-5" />
              )}
              <span>
                {packBusy
                  ? 'Preparing…'
                  : supportsShare
                    ? 'Save to Photos'
                    : 'Download .zip'}
              </span>
            </button>
            <p className="text-[13px] leading-[18px] text-ink-3 mt-2.5">
              2048 px long edge, cover first. On a phone, “Save to Photos” opens the share sheet.
            </p>
          </section>

          <CoverStudio
            itemId={item.id}
            photos={item.photos ?? []}
            initialCredits={coverCredits}
            enabled={isSupabaseConfigured()}
            onPhotos={replacePhotos}
          />

          <div className="hidden lg:flex gap-2">
            <button
              type="button"
              onClick={handleCopyAll}
              className="flex-1 min-h-[44px] rounded-[8px] bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-sunken font-semibold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Copy className="size-4" />
              Copy all
            </button>
            <button
              type="button"
              disabled={markingListed}
              onClick={handleMarkListed}
              className="flex-1 min-h-[44px] rounded-[8px] bg-forest hover:bg-forest-2 text-white font-semibold text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Check className="size-4" />
              {markingListed ? 'Saving…' : 'Mark listed'}
            </button>
          </div>
        </aside>
      </div>

      {/* Floating phone action bar: sits above the bottom nav (76px + safe area); the page's
          bottom padding keeps the final card scrollable clear of it. */}
      <div className="lg:hidden sticky z-20 bottom-[calc(84px+env(safe-area-inset-bottom))] flex gap-2 p-2.5 rounded-[20px] bg-surface shadow-e3 mt-6">
        <button
          type="button"
          onClick={handleCopyAll}
          className="flex-1 min-h-[44px] rounded-[8px] bg-surface text-ink ring-1 ring-inset ring-line-strong font-semibold text-[15px] inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Copy className="size-4" />
          Copy all
        </button>
        <button
          type="button"
          disabled={markingListed}
          onClick={handleMarkListed}
          className="flex-1 min-h-[44px] rounded-[8px] bg-forest text-white font-semibold text-[15px] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          <Check className="size-4" />
          {markingListed ? 'Saving…' : 'Mark listed'}
        </button>
      </div>

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 bottom-[calc(152px+env(safe-area-inset-bottom))] lg:bottom-8 z-50 px-3.5 py-2.5 rounded-[10px] bg-ink text-paper text-[14px] font-medium shadow-e3"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}

function CopyButton({
  label,
  copied,
  onClick,
}: {
  label: string;
  copied: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Copy ${label}`}
      className="relative inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-[8px] text-[14px] font-semibold text-forest bg-forest-tint hover:bg-forest-tint/80 transition-transform active:scale-95 cursor-pointer"
    >
      <span className="relative size-4">
        <Copy
          className={cn(
            'size-4 absolute inset-0 transition-all duration-200',
            copied ? 'opacity-0 scale-50' : 'opacity-100 scale-100'
          )}
        />
        <Check
          className={cn(
            'size-4 absolute inset-0 transition-all duration-200',
            copied ? 'opacity-100 scale-100' : 'opacity-0 scale-50'
          )}
        />
      </span>
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}
