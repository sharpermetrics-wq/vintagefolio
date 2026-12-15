import { beforeEach, describe, expect, it, vi } from 'vitest';

// No network: the S3 client and presigner are mocked; Supabase storage is a stub.
const s3 = vi.hoisted(() => ({ send: vi.fn(), getSignedUrl: vi.fn() }));
vi.mock('@aws-sdk/client-s3', () => {
  class Cmd {
    constructor(readonly input: Record<string, unknown>) {}
  }
  return {
    S3Client: class {
      send = s3.send;
    },
    PutObjectCommand: class extends Cmd { readonly kind = 'put'; },
    GetObjectCommand: class extends Cmd { readonly kind = 'get'; },
    DeleteObjectsCommand: class extends Cmd { readonly kind = 'delete'; },
  };
});
vi.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: s3.getSignedUrl }));

import { S3Client } from '@aws-sdk/client-s3';
import {
  assertLedgerKey,
  createR2Storage,
  createSupabaseStorage,
  isLedgerKey,
  storageProviderName,
  type LedgerStorage,
  type SupabaseStorageLike,
} from './storage';

const L = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const BAD_KEYS = [
  `${OTHER}/item/orig-1.jpg`, // another workspace
  `/${L}/item/orig-1.jpg`, // leading slash
  `${L}/../${OTHER}/x.jpg`, // traversal
  `${L}/item/..`, // traversal segment
  `${L}//x.jpg`, // empty segment
  `${L}/`, // trailing empty segment
  L, // bare prefix, no object
  `${L}x/item/a.jpg`, // prefix lookalike
  `${L}\\item\\a.jpg`, // backslashes
  `${L}/item/a\u0000.jpg`, // control char
  '',
];

describe('assertLedgerKey', () => {
  it('accepts clean keys inside the workspace', () => {
    expect(assertLedgerKey(L, `${L}/item/orig-1.jpg`)).toBe(`${L}/item/orig-1.jpg`);
    expect(isLedgerKey(L, `${L}/staging/thumb-1.webp`)).toBe(true);
  });

  it.each(BAD_KEYS)('rejects %j', (key) => {
    expect(() => assertLedgerKey(L, key)).toThrow();
    expect(isLedgerKey(L, key)).toBe(false);
  });

  it('rejects a malformed workspace id', () => {
    expect(() => assertLedgerKey('', 'a/b')).toThrow();
    expect(() => assertLedgerKey('a/b', 'a/b/c')).toThrow();
  });
});

describe('storageProviderName', () => {
  it('uses r2 when asked or when an R2 bucket is configured, supabase otherwise', () => {
    expect(storageProviderName({ STORAGE_PROVIDER: 'r2' } as unknown as NodeJS.ProcessEnv)).toBe('r2');
    expect(storageProviderName({ R2_BUCKET_NAME: 'b' } as unknown as NodeJS.ProcessEnv)).toBe('r2');
    expect(storageProviderName({ STORAGE_PROVIDER: 'supabase', R2_BUCKET_NAME: 'b' } as unknown as NodeJS.ProcessEnv)).toBe('supabase');
    expect(storageProviderName({} as unknown as NodeJS.ProcessEnv)).toBe('supabase');
  });
});

function supabaseStub() {
  const bucket = {
    createSignedUploadUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://sb/${path}?token=t`, path, token: 't' }, error: null })),
    createSignedUrls: vi.fn(async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://sb/${p}` })), error: null })),
    upload: vi.fn(async () => ({ data: {}, error: null })),
    download: vi.fn(async () => ({ data: new Blob([Uint8Array.from([7, 8])]), error: null })),
    remove: vi.fn(async () => ({ data: [], error: null })),
  };
  const client: SupabaseStorageLike = { storage: { from: vi.fn(() => bucket) } };
  return { client, bucket };
}

function r2() {
  return createR2Storage(L, { bucket: 'vf-photos', client: new S3Client({}) });
}

/** Every helper must refuse every bad key before reaching the backend. */
async function expectAllHelpersConfined(storage: LedgerStorage, backendCalls: () => number) {
  for (const key of BAD_KEYS) {
    await expect(storage.createSignedUploadUrl(key, 'image/jpeg', 600, 10)).rejects.toThrow();
    await expect(storage.createSignedReadUrls([`${L}/ok.jpg`, key])).rejects.toThrow();
    await expect(storage.uploadBuffer(key, Buffer.from([1]), 'image/jpeg')).rejects.toThrow();
    await expect(storage.downloadBuffer(key)).rejects.toThrow();
    await expect(storage.deleteObjects([`${L}/ok.jpg`, key])).rejects.toThrow();
  }
  expect(backendCalls()).toBe(0);
}

describe('Supabase backend', () => {
  it('confines every helper to the workspace prefix', async () => {
    const { client, bucket } = supabaseStub();
    const storage = createSupabaseStorage(L, client);
    await expectAllHelpersConfined(storage, () =>
      Object.values(bucket).reduce((n, fn) => n + fn.mock.calls.length, 0)
    );
  });

  it('signs, uploads, downloads and deletes inside the workspace', async () => {
    const { client, bucket } = supabaseStub();
    const storage = createSupabaseStorage(L, client);
    const key = `${L}/item/orig-1.jpg`;
    const up = await storage.createSignedUploadUrl(key, 'image/jpeg', 600, 1234);
    expect(up).toMatchObject({ key, method: 'PUT', headers: { 'content-type': 'image/jpeg' } });
    expect(await storage.createSignedReadUrls([key, key])).toEqual({ [key]: `https://sb/${key}` });
    expect(bucket.createSignedUrls).toHaveBeenCalledWith([key], 3600);
    await storage.uploadBuffer(key, Buffer.from([1, 2]), 'image/jpeg');
    expect(bucket.upload).toHaveBeenCalledWith(key, expect.anything(), { contentType: 'image/jpeg', cacheControl: '3600', upsert: false });
    expect([...(await storage.downloadBuffer(key))]).toEqual([7, 8]);
    await storage.deleteObjects([key]);
    expect(bucket.remove).toHaveBeenCalledWith([key]);
  });

  it('refuses disallowed content types and oversized uploads', async () => {
    const { client, bucket } = supabaseStub();
    const storage = createSupabaseStorage(L, client);
    await expect(storage.createSignedUploadUrl(`${L}/a.svg`, 'image/svg+xml', 600, 10)).rejects.toThrow('Unsupported content type');
    await expect(storage.createSignedUploadUrl(`${L}/a.jpg`, 'image/jpeg', 600, 60_000_000)).rejects.toThrow('too large');
    expect(bucket.createSignedUploadUrl).not.toHaveBeenCalled();
  });
});

describe('R2 backend', () => {
  beforeEach(() => {
    s3.send.mockReset();
    s3.getSignedUrl.mockReset();
    s3.getSignedUrl.mockImplementation(async (_c: unknown, cmd: { input: { Key: string } }) => `https://r2.example/${cmd.input.Key}?sig=1`);
    s3.send.mockImplementation(async (cmd: { kind: string }) =>
      cmd.kind === 'get' ? { Body: { transformToByteArray: async () => Uint8Array.from([5, 6]) } } : {}
    );
  });

  it('confines every helper to the workspace prefix', async () => {
    await expectAllHelpersConfined(r2(), () => s3.send.mock.calls.length + s3.getSignedUrl.mock.calls.length);
  });

  it('presigns PUTs with the content type, cache-control and length in the signature', async () => {
    const key = `${L}/item/orig-1.jpg`;
    const up = await r2().createSignedUploadUrl(key, 'image/jpeg', 600, 4321);
    expect(up.url).toBe(`https://r2.example/${key}?sig=1`);
    expect(up.headers).toEqual({ 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=3600' });
    const [, cmd, opts] = s3.getSignedUrl.mock.calls[0];
    expect(cmd.input).toEqual({
      Bucket: 'vf-photos',
      Key: key,
      ContentType: 'image/jpeg',
      CacheControl: 'private, max-age=3600',
      ContentLength: 4321,
    });
    expect(opts.expiresIn).toBe(600);
    expect([...opts.signableHeaders].sort()).toEqual(['cache-control', 'content-length', 'content-type']);
  });

  it('rejects disallowed content types before signing', async () => {
    await expect(r2().createSignedUploadUrl(`${L}/a.html`, 'text/html', 600, 10)).rejects.toThrow('Unsupported content type');
    expect(s3.getSignedUrl).not.toHaveBeenCalled();
  });

  it('uploads, downloads, signs reads and batch-deletes in the bucket', async () => {
    const storage = r2();
    const key = `${L}/item/cover-1.jpg`;
    await storage.uploadBuffer(key, Buffer.from([1]), 'image/jpeg');
    expect(s3.send.mock.calls[0][0].input).toMatchObject({ Bucket: 'vf-photos', Key: key, ContentType: 'image/jpeg', CacheControl: 'private, max-age=3600' });
    expect([...(await storage.downloadBuffer(key))]).toEqual([5, 6]);
    expect(await storage.createSignedReadUrls([key])).toEqual({ [key]: `https://r2.example/${key}?sig=1` });
    await storage.deleteObjects([key, `${L}/item/thumb-cover-1.webp`]);
    expect(s3.send.mock.calls.at(-1)?.[0].input).toEqual({
      Bucket: 'vf-photos',
      Delete: { Objects: [{ Key: key }, { Key: `${L}/item/thumb-cover-1.webp` }], Quiet: true },
    });
  });
});
