import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { expect, it, vi } from 'vitest';

type Handler = (event: Record<string, unknown>) => void;
function loadWorker() {
  const handlers: Record<string, Handler> = {};
  const self = {
    addEventListener: (type: string, fn: Handler) => { handlers[type] = fn; },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined) },
  };
  vm.runInNewContext(readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8'), { self });
  return { self, handlers };
}

it('activates immediately and claims open clients', async () => {
  const { self, handlers } = loadWorker();
  handlers.install({});
  expect(self.skipWaiting).toHaveBeenCalled();
  let pending: Promise<unknown> = Promise.resolve();
  handlers.activate({ waitUntil: (p: Promise<unknown>) => { pending = p; } });
  await pending;
  expect(self.clients.claim).toHaveBeenCalled();
});

it('registers no push or notification handlers', () => {
  const { handlers } = loadWorker();
  expect(Object.keys(handlers).sort()).toEqual(['activate', 'install']);
});
