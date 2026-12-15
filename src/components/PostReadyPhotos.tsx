'use client';

import { useEffect, useRef, useState } from 'react';
import { Wand2 } from 'lucide-react';
import type { ItemPhoto } from '@/lib/types';

interface PhotoJob {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  result?: { photos?: { status: string }[] } | null;
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = window.setTimeout(done, 1500);
    signal.addEventListener('abort', done, { once: true });
  });
}

async function getJob(url: string, signal: AbortSignal): Promise<PhotoJob | null> {
  const res = await fetch(url, { signal, cache: 'no-store' });
  if (res.status >= 400 && res.status < 500) return null;
  if (!res.ok) throw new Error('Photo status unavailable');
  return (await res.json()).job;
}

export function PostReadyPhotos({ itemId, enabled, photos, uploading, onPhotos }: {
  itemId: string;
  enabled: boolean;
  photos: ItemPhoto[];
  uploading: boolean;
  onPhotos: (photos: ItemPhoto[]) => void;
}) {
  const url = `/api/photos/post-ready?itemId=${encodeURIComponent(itemId)}`;
  const [phase, setPhase] = useState<'checking' | 'idle' | 'running' | 'undoing'>('checking');
  const [message, setMessage] = useState('');
  const operation = useRef<AbortController | null>(null);
  const hasOriginal = photos.some(p => p.kind === 'original');
  const hasPostReady = photos.some(p => p.kind === 'enhanced' && p.background == null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    operation.current = controller;
    const { signal } = controller;
    void (async () => {
      try {
        const job = await getJob(url, signal);
        if (signal.aborted) return;
        if (job?.status === 'queued' || job?.status === 'running') {
          setPhase('running');
          await waitForJob(url, job.id, signal, onPhotos, setMessage);
        }
      } catch {
        // A failed initial lookup shouldn't prevent enqueue, which also deduplicates.
        if (!signal.aborted) setMessage('Could not check photo status.');
      } finally {
        if (!signal.aborted) {
          operation.current = null;
          setPhase('idle');
        }
      }
    })();
    return () => {
      operation.current?.abort();
      operation.current = null;
    };
  }, [enabled, url, onPhotos]);

  async function act(undo: boolean) {
    if (!enabled || phase !== 'idle' || operation.current || uploading) return;
    const controller = new AbortController();
    operation.current = controller;
    const { signal } = controller;
    setPhase(undo ? 'undoing' : 'running');
    setMessage('');
    try {
      const res = await fetch(`/api/photos/post-ready${undo ? '/undo' : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId }), signal,
      });
      if (!res.ok) throw new Error('Photo request failed');
      if (undo) await refreshPhotos(url, signal, onPhotos);
      else {
        const { jobId } = await res.json();
        await waitForJob(url, jobId, signal, onPhotos, setMessage);
      }
    } catch {
      if (!signal.aborted) setMessage(undo ? 'Could not undo. Try again.' : 'Could not make photos post-ready.');
    } finally {
      if (!signal.aborted) {
        operation.current = null;
        setPhase('idle');
      }
    }
  }

  const disabled = !enabled || phase !== 'idle' || uploading;
  const buttonClass = 'inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-[8px] border border-line bg-surface px-3 text-[13px] text-ink hover:bg-sunken disabled:opacity-40';
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} disabled={disabled || !hasOriginal} onClick={() => void act(false)}>
          <Wand2 className="size-3.5 shrink-0" aria-hidden="true" />
          Make post-ready
        </button>
        {hasPostReady && (
          <button type="button" className={buttonClass} disabled={disabled} onClick={() => void act(true)}>Undo</button>
        )}
      </div>
      <p role="status" className="min-h-5 break-words text-[13px] leading-5 text-ink-2">
        {phase === 'running' ? 'Making photos post-ready…' : phase === 'undoing' ? 'Undoing…' : message}
      </p>
    </div>
  );
}

async function refreshPhotos(url: string, signal: AbortSignal, onPhotos: (photos: ItemPhoto[]) => void) {
  const res = await fetch(`${url}&photos=1`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error('Could not refresh photos');
  const { photos } = await res.json();
  if (!signal.aborted) onPhotos(photos);
}

async function waitForJob(url: string, id: string, signal: AbortSignal,
  onPhotos: (photos: ItemPhoto[]) => void, setMessage: (message: string) => void) {
  while (!signal.aborted) {
    await pause(signal);
    if (signal.aborted) return;
    let job;
    try {
      job = await getJob(`${url}&jobId=${encodeURIComponent(id)}`, signal);
    } catch {
      continue; // Match research polling: keep going on transient network errors.
    }
    if (signal.aborted) return;
    if (!job || job.status === 'failed') {
      setMessage('Could not make photos post-ready.');
      return;
    }
    if (job.status === 'done') {
      try {
        await refreshPhotos(url, signal, onPhotos);
        if (!signal.aborted && job.result?.photos?.some(p => p.status === 'error')) {
          setMessage('Some photos could not be made post-ready.');
        }
      } catch {
        if (!signal.aborted) setMessage('Photos are ready. Reload to see them.');
      }
      return;
    }
  }
}
