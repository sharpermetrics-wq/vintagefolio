'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Images,
  Loader2,
  Plus,
  Tag,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { uploadPhotoObjects } from '@/lib/photo-upload';
import { computeNextItemNumber } from '@/lib/staging';
import {
  evaluateSourcingVerdict,
  selectCheapestPlatformFee,
  type TargetMargin,
} from '@/lib/sourcing';
import {
  isSourcingResult,
  type ResearchJob,
  type SourcingResult,
} from '@/lib/types';
import type { WorkspaceContext, WorkspaceCurrency } from '@/lib/workspace';

interface CapturedShot {
  id: string;
  file: Blob;
  previewUrl: string;
  dataUrl: string;
}

interface TripPurchase {
  itemNumber: string;
  title: string;
  pricePaid: number;
}

interface SourcingClientProps {
  ledgerId: string;
  workspace: WorkspaceContext;
  /** Remaining scan credits at page load (refreshed by the API on 402). */
  scanCredits?: number | null;
  userEmail?: string | null;
}

const MARGIN_STORAGE_KEY = 'vintagefolio:sourcing-margin';
const TRIP_STORAGE_KEY = 'vintagefolio:sourcing-trip';
const STEPS = ['Identifying…', 'Finding comps…', 'Working out your max…'];

async function blobToResizedDataUrl(blob: Blob, maxDim = 1024): Promise<string> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(blob);
    });
  }

  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    bitmap.close();
  }
}

export function SourcingClient({
  ledgerId,
  workspace,
  scanCredits = null,
  userEmail,
}: SourcingClientProps) {
  const currency: WorkspaceCurrency = workspace.currency;
  const [margin, setMargin] = useState<TargetMargin>(3);
  const [creditsLeft, setCreditsLeft] = useState<number | null>(scanCredits);
  const [outOfCredits, setOutOfCredits] = useState(scanCredits === 0);
  const [shots, setShots] = useState<CapturedShot[]>([]);
  const [queryText, setQueryText] = useState('');
  const [phase, setPhase] = useState<'capture' | 'loading' | 'result'>('capture');
  const [stepIdx, setStepIdx] = useState(0);
  const [result, setResult] = useState<SourcingResult | null>(null);
  const [tagPriceInput, setTagPriceInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingBought, setSavingBought] = useState(false);
  const [tripPurchases, setTripPurchases] = useState<TripPurchase[]>([]);
  const [tripSheetOpen, setTripSheetOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rollInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2800);
  }, []);

  // Load persisted target margin and session trip tally
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const savedMargin = localStorage.getItem(MARGIN_STORAGE_KEY);
        if (savedMargin === '2' || savedMargin === '3' || savedMargin === '4') {
          setMargin(Number(savedMargin) as TargetMargin);
        }
        const savedTrip = sessionStorage.getItem(TRIP_STORAGE_KEY);
        if (savedTrip) {
          const parsed = JSON.parse(savedTrip) as TripPurchase[];
          if (Array.isArray(parsed)) setTripPurchases(parsed);
        }
      } catch {
        // Ignore storage errors
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Start environment camera when in capture phase
  useEffect(() => {
    if (phase !== 'capture') {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        .then((stream) => {
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => {});
          }
          setCameraReady(true);
        })
        .catch(() => {
          setCameraReady(false);
        });
    }

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [phase]);

  const handleMarginChange = (m: TargetMargin) => {
    setMargin(m);
    try {
      localStorage.setItem(MARGIN_STORAGE_KEY, String(m));
    } catch {
      // Ignore
    }
  };

  const addFilesAsShots = async (files: FileList | File[]) => {
    const incoming = Array.from(files).slice(0, 4 - shots.length);
    const added: CapturedShot[] = [];
    for (const f of incoming) {
      const dataUrl = await blobToResizedDataUrl(f, 1024);
      added.push({
        id: crypto.randomUUID(),
        file: f,
        previewUrl: URL.createObjectURL(f),
        dataUrl,
      });
    }
    if (added.length > 0) {
      setShots((prev) => [...prev, ...added].slice(0, 4));
    }
  };

  const handleShutter = async () => {
    if (cameraReady && videoRef.current && videoRef.current.videoWidth > 0) {
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.9)
        );
        if (blob) {
          const dataUrl = await blobToResizedDataUrl(blob, 1024);
          setShots((prev) =>
            [
              ...prev,
              {
                id: crypto.randomUUID(),
                file: blob,
                previewUrl: URL.createObjectURL(blob),
                dataUrl,
              },
            ].slice(0, 4)
          );
          return;
        }
      }
    }
    cameraFileInputRef.current?.click();
  };

  const handleCheck = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (shots.length === 0 && !queryText.trim()) return;

    setPhase('loading');
    setStepIdx(0);
    setErrorMsg(null);

    const stepTimer = setInterval(() => {
      setStepIdx((i) => (i + 1 < STEPS.length ? i + 1 : i));
    }, 1800);

    try {
      const res = await fetch('/api/research/enqueue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'sourcing',
          query: queryText.trim() || undefined,
          imageDataUrls: shots.map((s) => s.dataUrl),
        }),
      });
      if (res.status === 402) {
        setOutOfCredits(true);
        setCreditsLeft(0);
        throw new Error('Out of scan credits. Add more in Settings to keep scanning.');
      }
      const data = (await res.json().catch(() => ({}))) as {
        jobs?: ResearchJob[];
        error?: string;
      };

      if (!res.ok || !data.jobs?.[0]) {
        throw new Error(data.error || 'Failed to start sourcing check');
      }

      // Runs the AI inside the Vercel function (Gemini, DeepSeek fallback).
      const runRes = await fetch('/api/research/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobId: data.jobs[0].id }),
      });
      const runData = (await runRes.json().catch(() => ({}))) as {
        job?: ResearchJob;
        error?: string;
        refunded?: boolean;
      };
      if (runRes.status === 402) {
        setOutOfCredits(true);
        setCreditsLeft(0);
        throw new Error('Out of scan credits. Add more in Settings to keep scanning.');
      }
      let job: ResearchJob = runData.job ?? data.jobs[0];
      setCreditsLeft((prev) => (prev === null ? prev : Math.max(0, prev - (runData.refunded ? 0 : 1))));

      // Someone else (second tab) may still be running it: wait for their result.
      const startedAt = Date.now();
      while (job.status === 'queued' || job.status === 'running') {
        if (Date.now() - startedAt > 90_000) throw new Error('Sourcing check timed out. Try again.');
        await new Promise((r) => setTimeout(r, 1200));
        const stRes = await fetch(`/api/research/status?jobIds=${encodeURIComponent(job.id)}`);
        const stData = (await stRes.json().catch(() => ({}))) as { jobs?: ResearchJob[] };
        if (stData.jobs?.[0]) job = stData.jobs[0];
      }

      if (job.status === 'failed' || !job.result) {
        throw new Error(job.error || 'Sourcing check failed');
      }

      if (!isSourcingResult(job.result)) {
        throw new Error('Invalid sourcing result');
      }
      setResult(job.result);
      setPhase('result');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sourcing check failed');
      setPhase('capture');
    } finally {
      clearInterval(stepTimer);
    }
  };

  const resetToCapture = (message?: string) => {
    shots.forEach((s) => URL.revokeObjectURL(s.previewUrl));
    setShots([]);
    setQueryText('');
    setResult(null);
    setTagPriceInput('');
    setPhase('capture');
    if (message) showToast(message);
  };

  const handleBoughtIt = async () => {
    if (!result) return;
    const parsedTag = parseFloat(tagPriceInput);
    const pricePaid = Number.isFinite(parsedTag) && parsedTag >= 0 ? parsedTag : 0;

    if (!isSupabaseConfigured()) {
      const nextNum = computeNextItemNumber([], workspace.sku_prefix);
      const nextTrip = [
        ...tripPurchases,
        { itemNumber: nextNum, title: result.title, pricePaid },
      ];
      setTripPurchases(nextTrip);
      resetToCapture(`Saved as ${nextNum} · $${pricePaid} · research continues at home`);
      return;
    }

    setSavingBought(true);
    try {
      const supabase = createClient();

      // Compute the next SKU number from this workspace's existing items
      const { data: existingNums } = await supabase
        .from('items')
        .select('item_number')
        .eq('ledger_id', ledgerId)
        .eq('is_draft', false)
        .is('deleted_at', null);

      const nextNumber = computeNextItemNumber(
        (existingNums ?? []).map((r) => String(r.item_number || '')),
        workspace.sku_prefix
      );

      const { data: createdItem, error: createErr } = await supabase
        .from('items')
        .insert({
          ledger_id: ledgerId,
          item_number: nextNumber,
          title: result.title.slice(0, 80),
          description: result.summary || result.title,
          purchase_price: pricePaid,
          status: 'unsold',
          staged: false,
          created_by: userEmail ?? null,
          updated_by: userEmail ?? null,
        })
        .select('id, item_number')
        .single();

      if (createErr || !createdItem) {
        throw new Error(createErr?.message || 'Failed to save item');
      }

      // Upload captured photos (full-res + 400px thumbnail) through presigned PUTs.
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i];
        const { path, thumbPath } = await uploadPhotoObjects(ledgerId, { itemId: createdItem.id }, shot.file);
        await supabase.from('item_photos').insert({
          item_id: createdItem.id,
          ledger_id: ledgerId,
          storage_path: path,
          thumb_path: thumbPath,
          sort_order: i,
          is_cover: i === 0,
          kind: 'original',
        });
      }

      // Queue a Detailed research job and run it right here (best effort; the item is saved).
      void (async () => {
        const enqRes = await fetch('/api/research/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'research', itemIds: [createdItem.id], mode: 'detailed' }),
        }).catch(() => null);
        if (!enqRes?.ok) return;
        const enqData = (await enqRes.json().catch(() => ({}))) as { jobs?: ResearchJob[] };
        const jobId = enqData.jobs?.[0]?.id;
        if (!jobId) return;
        await fetch('/api/research/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jobId }),
        }).catch(() => null);
      })();

      const nextTrip = [
        ...tripPurchases,
        { itemNumber: createdItem.item_number, title: result.title, pricePaid },
      ];
      setTripPurchases(nextTrip);
      try {
        sessionStorage.setItem(TRIP_STORAGE_KEY, JSON.stringify(nextTrip));
      } catch {
        // Ignore
      }

      resetToCapture(
        `Saved as ${createdItem.item_number} · $${pricePaid} · research continues at home`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save item');
    } finally {
      setSavingBought(false);
    }
  };

  const tripTotal = tripPurchases.reduce((sum, p) => sum + p.pricePaid, 0);

  const cheapestFee = result?.estimatedLikely
    ? selectCheapestPlatformFee(result.estimatedLikely)
    : { platform: 'marketplace' as const, fee: 0, label: 'Marketplace (local, $0 fees)' };

  const parsedTagPrice = tagPriceInput.trim() === '' ? null : parseFloat(tagPriceInput);
  const verdictInfo = result
    ? evaluateSourcingVerdict({
        likelyResale: result.estimatedLikely,
        feesCad: cheapestFee.fee,
        tagPrice:
          parsedTagPrice !== null && Number.isFinite(parsedTagPrice)
            ? parsedTagPrice
            : null,
        margin,
        confidence: result.confidence,
        compsCount: result.compsCount,
        sellTime: result.sellTime,
      })
    : null;

  return (
    <div className="night min-h-dvh bg-[var(--night)] text-[var(--night-ink)]">
      <div className="min-h-dvh flex flex-col max-w-[520px] mx-auto px-4 pb-[calc(24px+env(safe-area-inset-bottom))] lg:pt-4">
        {/* Topbar */}
        <header className="flex items-center gap-2 h-14">
          <Link
            href="/"
            aria-label="Exit sourcing"
            className="size-11 rounded-[8px] flex items-center justify-center text-[var(--night-ink-2)] hover:bg-[var(--night-3)] hover:text-[var(--night-ink)]"
          >
            <X className="size-5" />
          </Link>
          <h1 className="font-display text-[20px] leading-[26px] font-medium flex-1 text-[var(--night-ink)]">
            Quick check
          </h1>
          <button
            type="button"
            onClick={() => setTripSheetOpen(true)}
            title="Bought this trip"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full bg-[var(--night-3)] text-[var(--night-ink-2)] text-[12px] font-semibold tabular-nums cursor-pointer"
          >
            <Tag className="size-3.5" />
            <span>
              {tripPurchases.length} bought · ${Math.round(tripTotal)}
            </span>
          </button>
        </header>

        <p className="hidden lg:block text-[13px] text-[var(--night-ink-2)] mb-3">
          Sourcing is designed for phones. On desktop it opens as a narrow column for testing.
        </p>

        {/* Target Margin */}
        <div className="space-y-1.5 mb-3">
          <div className="flex items-center gap-2 text-[14px] text-[var(--night-ink-2)]">
            <span>Target margin</span>
            <div
              role="group"
              aria-label="Target margin"
              className="inline-flex p-0.5 gap-0.5 bg-[var(--night-3)] rounded-[10px]"
            >
              {([2, 3, 4] as TargetMargin[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={margin === m}
                  onClick={() => handleMarginChange(m)}
                  className={cn(
                    'min-h-[36px] px-3 rounded-[7px] text-[14px] font-medium transition-colors cursor-pointer',
                    margin === m
                      ? 'bg-[var(--night-ink)] text-[var(--night)]'
                      : 'text-[var(--night-ink-2)] hover:text-[var(--night-ink)]'
                  )}
                >
                  {m}×
                </button>
              ))}
            </div>
          </div>

          {outOfCredits && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--night-amber)] text-[var(--brass-night)] px-2.5 py-1 text-[12px] font-medium">
              <span>Out of scan credits</span>
            </div>
          )}
          {creditsLeft !== null && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--night-3)] text-[var(--brass-night)] px-2.5 py-1 text-[12px] font-medium tabular-nums">
              <span>
                {creditsLeft} {creditsLeft === 1 ? 'scan' : 'scans'} left
              </span>
            </div>
          )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mb-3 rounded-[12px] bg-[var(--night-amber)] text-[var(--pass)] px-3.5 py-2.5 text-[14px]"
          >
            {errorMsg}
          </div>
        )}

        {/* Capture Phase */}
        {phase === 'capture' && (
          <section className="flex flex-col flex-1">
            <div
              role="region"
              aria-label="Camera viewfinder"
              className="relative flex-1 min-h-[280px] rounded-[20px] overflow-hidden bg-black"
            >
              <video
                ref={videoRef}
                playsInline
                muted
                className={cn(
                  'absolute inset-0 size-full object-cover',
                  !cameraReady && 'hidden'
                )}
              />
              {!cameraReady && (
                <div className="absolute inset-0 bg-gradient-to-b from-[#252620] to-[#141512] flex items-center justify-center text-[14px] text-[var(--night-ink-2)] px-6 text-center">
                  Tap the shutter to take a photo, pick from Roll, or type below.
                </div>
              )}

              {/* Reticle corners */}
              <span className="pointer-events-none absolute left-4 top-4 size-7 border-l-2 border-t-2 border-white/75 rounded-tl-[10px]" />
              <span className="pointer-events-none absolute right-4 top-4 size-7 border-r-2 border-t-2 border-white/75 rounded-tr-[10px]" />
              <span className="pointer-events-none absolute left-4 bottom-4 size-7 border-l-2 border-b-2 border-white/75 rounded-bl-[10px]" />
              <span className="pointer-events-none absolute right-4 bottom-4 size-7 border-r-2 border-b-2 border-white/75 rounded-br-[10px]" />

              <span className="pointer-events-none absolute inset-x-0 top-5 text-center text-[14px] font-semibold text-white drop-shadow">
                {shots.length === 0
                  ? 'Front, then the maker mark'
                  : shots.length === 1
                  ? 'Got it. Add the maker mark, or Check'
                  : `${shots.length} photos`}
              </span>

              {shots.length > 0 && (
                <div
                  aria-live="polite"
                  className="absolute left-3 bottom-3 flex gap-1.5"
                >
                  {shots.map((s) => (
                    <div
                      key={s.id}
                      className="size-11 rounded-[8px] overflow-hidden ring-2 ring-[var(--night)] bg-[var(--night-2)]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={s.previewUrl} alt="" className="size-full object-cover" />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <input
              ref={rollInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void addFilesAsShots(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={cameraFileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void addFilesAsShots(e.target.files);
                e.target.value = '';
              }}
            />

            <div className="grid grid-cols-[1fr_auto_1fr] items-center pt-5 pb-2 px-2">
              <button
                type="button"
                onClick={() => rollInputRef.current?.click()}
                aria-label="Pick from camera roll"
                className="justify-self-start flex flex-col items-center gap-1 min-w-[64px] min-h-[56px] pt-1.5 text-[12px] font-semibold text-[var(--night-ink-2)] hover:text-[var(--night-ink)] cursor-pointer"
              >
                <Images className="size-6" strokeWidth={1.75} />
                <span>Roll</span>
              </button>

              <button
                type="button"
                onClick={() => void handleShutter()}
                aria-label="Take photo"
                className="size-[76px] rounded-full bg-[var(--night-ink)] ring-4 ring-[var(--night)] outline outline-[3px] outline-white/55 active:scale-95 transition-transform cursor-pointer"
              />

              <button
                type="button"
                disabled={shots.length === 0 && !queryText.trim()}
                onClick={() => void handleCheck()}
                className="justify-self-end min-h-[56px] px-[18px] rounded-full bg-[var(--brass-night)] text-[var(--night)] font-bold text-[16px] inline-flex items-center gap-2 disabled:opacity-40 active:scale-95 transition-transform cursor-pointer"
              >
                <span>Check</span>
                <ArrowRight className="size-5" strokeWidth={2} />
              </button>
            </div>

            <form onSubmit={handleCheck} className="flex gap-2 mt-2">
              <label htmlFor="sourcing-query" className="sr-only">
                Or describe it
              </label>
              <input
                id="sourcing-query"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Or type it: “Pyrex butterprint 404”"
                autoComplete="off"
                className="flex-1 min-h-[44px] px-3 rounded-[8px] bg-[var(--night-3)] border border-[var(--night-border)] text-[16px] text-[var(--night-ink)] placeholder:text-[var(--night-ink-2)]"
              />
              <button
                type="submit"
                disabled={shots.length === 0 && !queryText.trim()}
                className="min-h-[44px] px-4 rounded-[8px] bg-[var(--night-3)] ring-1 ring-[var(--night-border)] text-[15px] font-semibold text-[var(--night-ink)] disabled:opacity-40 cursor-pointer"
              >
                Check
              </button>
            </form>
          </section>
        )}

        {/* Loading Phase */}
        {phase === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col gap-3 p-5 rounded-[20px] bg-[var(--night-2)]"
          >
            <div className="space-y-1">
              {STEPS.map((label, idx) => (
                <div
                  key={label}
                  className={cn(
                    'text-[14px] flex items-center gap-2',
                    idx === stepIdx
                      ? 'text-[var(--night-ink)] font-semibold'
                      : idx < stepIdx
                      ? 'text-[var(--buy)]'
                      : 'text-[var(--night-ink-2)] opacity-60'
                  )}
                >
                  {idx < stepIdx ? (
                    <Check className="size-4" />
                  ) : idx === stepIdx ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <span className="size-4 inline-block" />
                  )}
                  <span>{label}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-3.5 items-center pt-2">
              <div className="size-[72px] rounded-[12px] bg-[var(--night-3)] animate-pulse" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-4/5 rounded bg-[var(--night-3)] animate-pulse" />
                <div className="h-3 w-1/2 rounded bg-[var(--night-3)] animate-pulse" />
              </div>
            </div>
            <div className="h-16 rounded-[12px] bg-[var(--night-3)] animate-pulse" />
            <div className="h-20 rounded-[12px] bg-[var(--night-3)] animate-pulse" />
          </div>
        )}

        {/* Result Phase */}
        {phase === 'result' && result && verdictInfo && (
          <section
            aria-live="polite"
            aria-labelledby="verdict-word"
            className="flex flex-col gap-3 pt-1"
          >
            <div className="p-5 rounded-[20px] bg-[var(--night-2)] space-y-4">
              <div className="grid grid-cols-[72px_1fr] gap-3.5 items-center">
                <div className="size-[72px] rounded-[12px] bg-[var(--night-3)] overflow-hidden">
                  {shots[0]?.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={shots[0].previewUrl}
                      alt=""
                      className="size-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="min-w-0">
                  <div className="text-[15px] leading-[20px] font-semibold text-[var(--night-ink)]">
                    {result.title}
                  </div>
                  <div className="text-[13px] leading-[18px] text-[var(--night-ink-2)] mt-0.5">
                    {result.summary ? `${result.summary} · ` : ''}
                    {result.compsCount} {workspace.ebay_marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com'}{' '}
                    {result.compsCount === 1 ? 'comp' : 'comps'} · Lightning
                  </div>
                </div>
              </div>

              {/* Verdict Banner */}
              <div className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-[12px] bg-[var(--night-3)]">
                <span
                  id="verdict-word"
                  className={cn(
                    'font-display text-[34px] leading-[38px] font-semibold flex items-center gap-2.5',
                    verdictInfo.verdict === 'BUY' && 'text-[var(--buy)]',
                    verdictInfo.verdict === 'PASS' && 'text-[var(--pass)]',
                    verdictInfo.verdict === 'MAYBE' && 'text-[var(--brass-night)]'
                  )}
                >
                  {verdictInfo.verdict === 'BUY' && <Check className="size-7" strokeWidth={2.25} />}
                  {verdictInfo.verdict === 'PASS' && <X className="size-7" strokeWidth={2.25} />}
                  {verdictInfo.verdict === 'MAYBE' && (
                    <AlertTriangle className="size-7" strokeWidth={2.25} />
                  )}
                  <span>{verdictInfo.verdict}</span>
                </span>
                <span className="text-[13px] leading-[18px] text-[var(--night-ink-2)] text-right max-w-[52%]">
                  {verdictInfo.reason}
                </span>
              </div>

              {/* Low confidence warning */}
              {verdictInfo.lowConfidence && !verdictInfo.underFloor && (
                <div className="flex gap-2.5 p-3 rounded-[12px] bg-[var(--night-amber)] text-[var(--brass-night)] text-[14px] leading-[20px]">
                  <AlertTriangle className="size-5 shrink-0 mt-0.5" />
                  <span>
                    Low confidence: only {result.compsCount}{' '}
                    {workspace.ebay_marketplace === 'EBAY_CA' ? 'eBay.ca' : 'eBay.com'}{' '}
                    {result.compsCount === 1 ? 'comp' : 'comps'}. Trust your eye.
                  </span>
                </div>
              )}

              {/* Figures */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--night-ink-2)]">
                    Likely resale
                  </div>
                  <div className="font-display text-[30px] leading-[34px] font-medium tabular-nums">
                    {result.estimatedLikely != null ? `$${result.estimatedLikely}` : '—'}
                  </div>
                  <div className="text-[13px] text-[var(--night-ink-2)]">
                    {result.estimatedLow != null && result.estimatedHigh != null
                      ? `range $${result.estimatedLow}–${result.estimatedHigh}`
                      : `${currency} estimate`}
                  </div>
                </div>

                <div>
                  <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--night-ink-2)]">
                    Pay at most
                  </div>
                  <div className="font-display text-[44px] leading-[46px] font-medium tabular-nums text-[var(--brass-night)]">
                    ${verdictInfo.maxPay}
                  </div>
                  <div className="text-[13px] text-[var(--night-ink-2)]">
                    for {margin}× after fees
                  </div>
                </div>
              </div>

              {/* Tag price input + live profit */}
              <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
                <label className="block">
                  <span className="block text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--night-ink-2)] mb-1.5">
                    Tag price here
                  </span>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-[var(--night-ink-2)] pointer-events-none">
                      $
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      value={tagPriceInput}
                      onChange={(e) => setTagPriceInput(e.target.value)}
                      placeholder="0"
                      className="w-full min-h-[52px] pl-7 pr-3 rounded-[8px] bg-[var(--night-3)] border border-[var(--night-border)] text-[20px] text-[var(--night-ink)] tabular-nums"
                    />
                  </div>
                </label>

                {verdictInfo.profit !== null && (
                  <span
                    className={cn(
                      'pb-3.5 text-[14px] font-semibold tabular-nums',
                      verdictInfo.profit >= 0 ? 'text-[var(--buy)]' : 'text-[var(--pass)]'
                    )}
                  >
                    {verdictInfo.profit >= 0 ? '+' : '−'}${Math.abs(verdictInfo.profit)} profit
                  </span>
                )}
              </div>

              {/* Formula in words */}
              <div className="pt-3 border-t border-[var(--night-3)] text-[13px] leading-[19px] text-[var(--night-ink-2)]">
                Max = (resale{' '}
                <strong className="text-[var(--night-ink)]">
                  ${result.estimatedLikely ?? 0}
                </strong>{' '}
                − fees{' '}
                <strong className="text-[var(--night-ink)]">
                  ${Math.round(cheapestFee.fee)}
                </strong>
                ) ÷ <strong className="text-[var(--night-ink)]">{margin}</strong>. Cheapest:{' '}
                {cheapestFee.label}.
              </div>
            </div>

            {/* Actions */}
            <div className="grid grid-cols-[1fr_1.4fr] gap-2.5">
              <button
                type="button"
                onClick={() => resetToCapture('Passed. Nothing saved.')}
                className="min-h-[56px] rounded-[14px] bg-[var(--night-3)] text-[var(--night-ink)] font-semibold text-[16px] cursor-pointer"
              >
                Pass
              </button>
              <button
                type="button"
                disabled={savingBought}
                onClick={() => void handleBoughtIt()}
                className="min-h-[56px] rounded-[14px] bg-[var(--buy)] text-[var(--night)] font-semibold text-[16px] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {savingBought ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <Plus className="size-5" strokeWidth={2} />
                )}
                <span>Bought it</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => resetToCapture()}
              className="min-h-[44px] text-[14px] font-medium text-[var(--night-ink-2)] hover:text-[var(--night-ink)] cursor-pointer"
            >
              Check another without saving
            </button>
          </section>
        )}
      </div>

      {/* Trip Tally Sheet */}
      {tripSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Bought this trip"
          onClick={() => setTripSheetOpen(false)}
          className="fixed inset-0 z-50 bg-black/60 flex items-end justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[520px] rounded-[20px] bg-[var(--night-2)] text-[var(--night-ink)] p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-[20px] font-medium">
                This trip ({tripPurchases.length} bought · ${Math.round(tripTotal)})
              </h2>
              <button
                type="button"
                onClick={() => setTripSheetOpen(false)}
                aria-label="Close"
                className="size-11 -m-1 rounded-[8px] flex items-center justify-center text-[var(--night-ink-2)] hover:bg-[var(--night-3)] active:bg-[var(--night-3)] active:opacity-70"
              >
                <X className="size-5" />
              </button>
            </div>
            {tripPurchases.length === 0 ? (
              <p className="text-[14px] text-[var(--night-ink-2)]">
                Nothing bought yet this session.
              </p>
            ) : (
              <ul className="space-y-2 max-h-64 overflow-y-auto">
                {tripPurchases.map((p, i) => (
                  <li
                    key={`${p.itemNumber}-${i}`}
                    className="flex items-center justify-between gap-3 py-2 border-b border-[var(--night-3)] text-[14px]"
                  >
                    <span className="font-mono text-[var(--brass-night)] shrink-0">
                      {p.itemNumber}
                    </span>
                    <span className="flex-1 truncate">{p.title}</span>
                    <span className="tabular-nums font-semibold shrink-0">
                      ${p.pricePaid}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 bottom-8 z-50 px-4 py-2.5 rounded-[10px] bg-[var(--night-ink)] text-[var(--night)] text-[14px] font-medium shadow-e3"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
