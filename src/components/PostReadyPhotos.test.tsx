// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ItemPhoto } from '@/lib/types';
import { PostReadyPhotos } from './PostReadyPhotos';

const original = { id: 'original', kind: 'original', is_cover: true } as ItemPhoto;
const copy = { id: 'copy', kind: 'enhanced', background: null } as ItemPhoto;
const edited = { id: 'edited', kind: 'enhanced', background: 'linen' } as ItemPhoto;
const fetchMock = vi.fn();
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
const make = () => button('Make post-ready')!;
const status = () => host.querySelector('[role="status"]')?.textContent;

function Gallery({ initial }: { initial: ItemPhoto[] }) {
  const [photos, setPhotos] = useState(initial);
  return <PostReadyPhotos itemId="item" enabled photos={photos} uploading={false} onPhotos={setPhotos} />;
}
const render = (photos: ItemPhoto[]) => act(async () => { root.render(<Gallery initial={photos} />); });
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(1500); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('disables Make post-ready for an empty gallery', async () => {
  fetchMock.mockResolvedValue(reply({ job: null }));
  await render([]);
  expect(make().disabled).toBe(true);
  expect(button('Undo')).toBeUndefined();
});

it('does not show Undo for a background edit', async () => {
  fetchMock.mockResolvedValue(reply({ job: null }));
  await render([original, edited]);
  expect(make().disabled).toBe(false);
  expect(button('Undo')).toBeUndefined();
});

it('disables duplicate clicks, polls, refreshes the gallery, and supports one-tap Undo', async () => {
  fetchMock.mockResolvedValueOnce(reply({ job: null }))
    .mockResolvedValueOnce(reply({ jobId: 'job' }, 202))
    .mockResolvedValueOnce(reply({ job: { status: 'running' } }))
    .mockResolvedValueOnce(reply({ job: { status: 'done' } }))
    .mockResolvedValueOnce(reply({ photos: [original, copy] }))
    .mockResolvedValueOnce(reply({ ok: true }))
    .mockResolvedValueOnce(reply({ photos: [original] }));
  await render([original]);
  await act(async () => { make().click(); make().click(); });
  expect(make().disabled).toBe(true);
  expect(status()).toBe('Making photos post-ready…');
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await tick();
  expect(make().disabled).toBe(true);
  await tick();
  expect(button('Undo')?.disabled).toBe(false);
  await act(async () => { button('Undo')?.click(); });
  expect(fetchMock).toHaveBeenCalledWith('/api/photos/post-ready/undo', expect.objectContaining({ method: 'POST' }));
  expect(button('Undo')).toBeUndefined();
  expect(make().disabled).toBe(false);
});

it('resumes an existing job, retries a transient error and reports failure plainly', async () => {
  fetchMock.mockResolvedValueOnce(reply({ job: { id: 'job', status: 'queued' } }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(reply({ job: { status: 'failed' } }));
  await render([original]);
  expect(make().disabled).toBe(true);
  await tick();
  expect(make().disabled).toBe(true);
  await tick();
  expect(status()).toBe('Could not make photos post-ready.');
  expect(make().disabled).toBe(false);
  expect(button('Undo')).toBeUndefined();
});
