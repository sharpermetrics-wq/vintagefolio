import 'server-only';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Object storage for item photos: Cloudflare R2 (S3-compatible, presigned URLs) or the
 * Supabase `item-photos` bucket. Every helper is bound to ONE workspace and refuses any
 * key outside `${ledgerId}/` — R2 has no RLS, so this check is the tenant boundary.
 */

export const PHOTO_BUCKET = 'item-photos';
export const OBJECT_CACHE_CONTROL = 'private, max-age=3600';
/** Matches the Supabase bucket's allowed_mime_types (v1 migration). */
export const ALLOWED_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type UploadContentType = (typeof ALLOWED_UPLOAD_TYPES)[number];
/** Matches the Supabase bucket's file_size_limit (50 MB). */
export const MAX_UPLOAD_BYTES = 52_428_800;
export const DEFAULT_READ_EXPIRY_SEC = 3600;
export const DEFAULT_UPLOAD_EXPIRY_SEC = 600;

export type StorageProviderName = 'r2' | 'supabase';

export class StorageKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageKeyError';
  }
}

export function storageProviderName(env: NodeJS.ProcessEnv = process.env): StorageProviderName {
  const explicit = env.STORAGE_PROVIDER?.trim().toLowerCase();
  if (explicit === 'r2') return 'r2';
  if (explicit === 'supabase') return 'supabase';
  return env.R2_BUCKET_NAME ? 'r2' : 'supabase';
}

export function isAllowedUploadType(value: unknown): value is UploadContentType {
  return typeof value === 'string' && (ALLOWED_UPLOAD_TYPES as readonly string[]).includes(value);
}

/** Throws unless `key` is a clean object key inside `${ledgerId}/`. Returns the key. */
export function assertLedgerKey(ledgerId: string, key: unknown): string {
  if (typeof ledgerId !== 'string' || !ledgerId || ledgerId.includes('/') || ledgerId.includes('..')) {
    throw new StorageKeyError('Invalid workspace');
  }
  if (typeof key !== 'string' || key.length === 0 || key.length > 512) {
    throw new StorageKeyError('Invalid storage key');
  }
  if (key.startsWith('/') || key.includes('\\') || /[\u0000-\u001f]/.test(key)) {
    throw new StorageKeyError('Invalid storage key');
  }
  const segments = key.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..') || key.includes('..')) {
    throw new StorageKeyError('Invalid storage key');
  }
  if (segments[0] !== ledgerId || segments.length < 2) {
    throw new StorageKeyError('Storage key is outside this workspace');
  }
  return key;
}

export function isLedgerKey(ledgerId: string, key: unknown): key is string {
  try {
    assertLedgerKey(ledgerId, key);
    return true;
  } catch {
    return false;
  }
}

export interface SignedUpload {
  key: string;
  url: string;
  method: 'PUT';
  /** Headers the browser must send verbatim (some are part of the signature). */
  headers: Record<string, string>;
  expiresAt: string;
}

export interface LedgerStorage {
  readonly provider: StorageProviderName;
  readonly ledgerId: string;
  createSignedUploadUrl(
    key: string,
    contentType: string,
    expiresInSec?: number,
    contentLength?: number
  ): Promise<SignedUpload>;
  /** Batched. Keys that fail to sign are simply absent from the map. */
  createSignedReadUrls(keys: readonly string[], expiresInSec?: number): Promise<Record<string, string>>;
  uploadBuffer(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void>;
  downloadBuffer(key: string): Promise<Buffer>;
  deleteObjects(keys: readonly string[]): Promise<void>;
}

/** Minimal slice of a Supabase client used by the Supabase backend (session or admin client). */
export interface SupabaseStorageLike {
  storage: {
    from(bucket: string): {
      createSignedUploadUrl(path: string): PromiseLike<{
        data: { signedUrl: string; path: string; token: string } | null;
        error: { message: string } | null;
      }>;
      createSignedUrls(paths: string[], expiresIn: number): PromiseLike<{
        data: { path: string | null; signedUrl: string | null; error?: string | null }[] | null;
        error: { message: string } | null;
      }>;
      upload(
        path: string,
        body: Buffer | Uint8Array,
        opts: { contentType: string; cacheControl: string; upsert: boolean }
      ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
      download(path: string): PromiseLike<{ data: Blob | null; error: { message: string } | null }>;
      remove(paths: string[]): PromiseLike<{ data: unknown; error: { message: string } | null }>;
    };
  };
}

function expiryIso(expiresInSec: number) {
  return new Date(Date.now() + expiresInSec * 1000).toISOString();
}

function checkUpload(contentType: string, contentLength?: number) {
  if (!isAllowedUploadType(contentType)) throw new StorageKeyError('Unsupported content type');
  if (contentLength !== undefined && (!Number.isInteger(contentLength) || contentLength <= 0 || contentLength > MAX_UPLOAD_BYTES)) {
    throw new StorageKeyError('File is too large');
  }
}

// ---------------------------------------------------------------- Supabase backend

export function createSupabaseStorage(ledgerId: string, client: SupabaseStorageLike): LedgerStorage {
  const bucket = () => client.storage.from(PHOTO_BUCKET);
  return {
    provider: 'supabase',
    ledgerId,
    async createSignedUploadUrl(key, contentType, expiresInSec = DEFAULT_UPLOAD_EXPIRY_SEC, contentLength) {
      assertLedgerKey(ledgerId, key);
      checkUpload(contentType, contentLength);
      const { data, error } = await bucket().createSignedUploadUrl(key);
      if (error || !data) throw new Error(error?.message ?? 'Failed to create upload URL');
      return {
        key,
        url: data.signedUrl,
        method: 'PUT',
        // Supabase signed upload tokens last 2h; the bucket enforces type + size server-side.
        headers: { 'content-type': contentType, 'cache-control': 'max-age=3600', 'x-upsert': 'false' },
        expiresAt: expiryIso(expiresInSec),
      };
    },
    async createSignedReadUrls(keys, expiresInSec = DEFAULT_READ_EXPIRY_SEC) {
      const unique = Array.from(new Set(keys));
      unique.forEach((k) => assertLedgerKey(ledgerId, k));
      if (unique.length === 0) return {};
      const { data, error } = await bucket().createSignedUrls(unique, expiresInSec);
      if (error || !data) throw new Error(error?.message ?? 'Failed to sign photo URLs');
      const out: Record<string, string> = {};
      for (const row of data) if (row.path && row.signedUrl) out[row.path] = row.signedUrl;
      return out;
    },
    async uploadBuffer(key, body, contentType) {
      assertLedgerKey(ledgerId, key);
      checkUpload(contentType, body.byteLength);
      const { error } = await bucket().upload(key, body, { contentType, cacheControl: '3600', upsert: false });
      if (error) throw new Error(`Upload failed: ${error.message}`);
    },
    async downloadBuffer(key) {
      assertLedgerKey(ledgerId, key);
      const { data, error } = await bucket().download(key);
      if (error || !data) throw new Error(`Download failed: ${error?.message ?? 'not found'}`);
      return Buffer.from(await data.arrayBuffer());
    },
    async deleteObjects(keys) {
      const unique = Array.from(new Set(keys));
      unique.forEach((k) => assertLedgerKey(ledgerId, k));
      if (unique.length === 0) return;
      const { error } = await bucket().remove(unique);
      if (error) throw new Error(`Delete failed: ${error.message}`);
    },
  };
}

// ---------------------------------------------------------------- R2 backend

export interface R2Config {
  bucket: string;
  client: S3Client;
}

let cachedR2: R2Config | null = null;

export function r2ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): R2Config {
  if (cachedR2 && env === process.env) return cachedR2;
  const bucket = env.R2_BUCKET_NAME;
  const accessKeyId = env.R2_ACCESS_KEY_ID;
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY;
  const endpoint = env.R2_ENDPOINT || (env.R2_ACCOUNT_ID ? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '');
  if (!bucket || !accessKeyId || !secretAccessKey || !endpoint) {
    throw new Error('R2 storage is selected but R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_ACCOUNT_ID (or R2_ENDPOINT) are not all set.');
  }
  const config = {
    bucket,
    client: new S3Client({
      region: 'auto',
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
      // R2 rejects/ignores the SDK's default CRC32 checksums on presigned PUTs.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    }),
  };
  if (env === process.env) cachedR2 = config;
  return config;
}

export function createR2Storage(ledgerId: string, config: R2Config): LedgerStorage {
  const { bucket, client } = config;
  return {
    provider: 'r2',
    ledgerId,
    async createSignedUploadUrl(key, contentType, expiresInSec = DEFAULT_UPLOAD_EXPIRY_SEC, contentLength) {
      assertLedgerKey(ledgerId, key);
      checkUpload(contentType, contentLength);
      const command = new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
        CacheControl: OBJECT_CACHE_CONTROL,
        ...(contentLength !== undefined ? { ContentLength: contentLength } : {}),
      });
      const signed = ['content-type', 'cache-control', ...(contentLength !== undefined ? ['content-length'] : [])];
      const url = await getSignedUrl(client, command, {
        expiresIn: expiresInSec,
        signableHeaders: new Set(signed),
        unhoistableHeaders: new Set(signed),
      });
      // content-length is set by the browser from the body; it is still part of the signature.
      return {
        key,
        url,
        method: 'PUT',
        headers: { 'content-type': contentType, 'cache-control': OBJECT_CACHE_CONTROL },
        expiresAt: expiryIso(expiresInSec),
      };
    },
    async createSignedReadUrls(keys, expiresInSec = DEFAULT_READ_EXPIRY_SEC) {
      const unique = Array.from(new Set(keys));
      unique.forEach((k) => assertLedgerKey(ledgerId, k));
      const entries = await Promise.all(
        unique.map(async (key) => [key, await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: expiresInSec })] as const)
      );
      return Object.fromEntries(entries);
    },
    async uploadBuffer(key, body, contentType) {
      assertLedgerKey(ledgerId, key);
      checkUpload(contentType, body.byteLength);
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: OBJECT_CACHE_CONTROL })
      );
    },
    async downloadBuffer(key) {
      assertLedgerKey(ledgerId, key);
      const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      if (!out.Body) throw new Error('Download failed: empty body');
      return Buffer.from(await out.Body.transformToByteArray());
    },
    async deleteObjects(keys) {
      const unique = Array.from(new Set(keys));
      unique.forEach((k) => assertLedgerKey(ledgerId, k));
      for (let i = 0; i < unique.length; i += 1000) {
        await client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: unique.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
          })
        );
      }
    },
  };
}

/**
 * Workspace-bound storage. `supabase` is the caller's client for the Supabase backend
 * (pass the user's session client so bucket RLS stays a second wall); ignored on R2.
 */
export function getStorage(ledgerId: string, supabase: SupabaseStorageLike): LedgerStorage {
  assertLedgerKey(ledgerId, `${ledgerId}/probe`);
  if (process.env.DEMO_MODE === '1' || process.env.NEXT_PUBLIC_DEMO_MODE === '1') {
    return createSupabaseStorage(ledgerId, supabase);
  }
  return storageProviderName() === 'r2'
    ? createR2Storage(ledgerId, r2ConfigFromEnv())
    : createSupabaseStorage(ledgerId, supabase);
}

/** Signs read URLs for whichever of `keys` are inside the workspace; never throws. */
export async function signReadUrlsSafe(
  storage: LedgerStorage,
  keys: readonly (string | null | undefined)[],
  expiresInSec = DEFAULT_READ_EXPIRY_SEC
): Promise<Map<string, string>> {
  const valid = Array.from(new Set(keys.filter((k): k is string => isLedgerKey(storage.ledgerId, k))));
  if (valid.length === 0) return new Map();
  try {
    return new Map(Object.entries(await storage.createSignedReadUrls(valid, expiresInSec)));
  } catch (err) {
    console.error('Photo URL signing failed:', err instanceof Error ? err.message : err);
    return new Map();
  }
}
