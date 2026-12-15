export const MAX_PHOTOS_PER_ITEM = 8;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
export const GROUP_TIME_GAP_MS = 20_000; // 20 seconds

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
  '.avi',
  '.mkv',
  '.3gp',
  '.wmv',
  '.flv',
]);

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
]);

export type FileValidationResult =
  | { ok: true }
  | { ok: false; reason: string };

function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

/**
 * Validate a file before resizing/uploading in photo staging.
 * Rejects videos, files over 25 MB, and unsupported non-image types.
 */
export function validateStagingFile(file: {
  name: string;
  type: string;
  size: number;
}): FileValidationResult {
  const mime = (file.type || '').toLowerCase().trim();
  const ext = getExtension(file.name);

  if (mime.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) {
    return { ok: false, reason: `${file.name}: videos aren't supported` };
  }

  const isImageMime = mime.startsWith('image/');
  const isImageExt = mime === '' && IMAGE_EXTENSIONS.has(ext);
  if (!isImageMime && !isImageExt) {
    return { ok: false, reason: `${file.name}: unsupported file type` };
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, reason: `${file.name}: exceeds 25 MB limit` };
  }

  return { ok: true };
}

/**
 * Parse an EXIF date string ("YYYY:MM:DD HH:MM:SS") into epoch milliseconds.
 */
export function parseExifDateTimeString(raw: string): number | null {
  const match = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day, hour, minute, second);
  const ms = date.getTime();
  return Number.isNaN(ms) ? null : ms;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const end = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < end; i += 1) {
    const code = view.getUint8(i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readIfdStringTag(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  littleEndian: boolean,
  targetTag: number
): string | null {
  if (ifdOffset + 2 > view.byteLength) return null;
  const count = view.getUint16(ifdOffset, littleEndian);
  for (let i = 0; i < count; i += 1) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === targetTag) {
      const type = view.getUint16(entryOffset + 2, littleEndian);
      const valueCount = view.getUint32(entryOffset + 4, littleEndian);
      if (type !== 2 || valueCount === 0) return null;
      if (valueCount <= 4) {
        return readAscii(view, entryOffset + 8, valueCount);
      }
      const valueOffset = tiffStart + view.getUint32(entryOffset + 8, littleEndian);
      if (valueOffset >= view.byteLength) return null;
      return readAscii(view, valueOffset, valueCount);
    }
  }
  return null;
}

function readIfdUint32Tag(
  view: DataView,
  ifdOffset: number,
  littleEndian: boolean,
  targetTag: number
): number | null {
  if (ifdOffset + 2 > view.byteLength) return null;
  const count = view.getUint16(ifdOffset, littleEndian);
  for (let i = 0; i < count; i += 1) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === targetTag) {
      return view.getUint32(entryOffset + 8, littleEndian);
    }
  }
  return null;
}

/**
 * Extract EXIF DateTimeOriginal (or DateTime fallback) from a JPEG ArrayBuffer.
 * Returns epoch milliseconds or null when unavailable.
 */
export function extractExifDateTimeOriginal(buffer: ArrayBuffer): number | null {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
    return null;
  }

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    if (marker === 0xffda || marker === 0xffd9) break;
    if ((marker & 0xff00) !== 0xff00) break;

    const segmentLength = view.getUint16(offset + 2, false);
    if (segmentLength < 2) break;

    if (marker === 0xffe1 && offset + 10 <= view.byteLength) {
      const header = readAscii(view, offset + 4, 6);
      if (header === 'Exif') {
        const tiffStart = offset + 10;
        if (tiffStart + 8 > view.byteLength) return null;
        const endian = view.getUint16(tiffStart, false);
        const littleEndian = endian === 0x4949;
        if (!littleEndian && endian !== 0x4d4d) return null;
        if (view.getUint16(tiffStart + 2, littleEndian) !== 42) return null;

        const firstIfdRel = view.getUint32(tiffStart + 4, littleEndian);
        const ifd0Offset = tiffStart + firstIfdRel;

        const exifIfdRel = readIfdUint32Tag(view, ifd0Offset, littleEndian, 0x8769);
        if (exifIfdRel !== null) {
          const exifIfdOffset = tiffStart + exifIfdRel;
          const dto = readIfdStringTag(view, tiffStart, exifIfdOffset, littleEndian, 0x9003);
          if (dto) {
            const parsed = parseExifDateTimeString(dto);
            if (parsed !== null) return parsed;
          }
        }

        const dt = readIfdStringTag(view, tiffStart, ifd0Offset, littleEndian, 0x0132);
        if (dt) {
          const parsed = parseExifDateTimeString(dt);
          if (parsed !== null) return parsed;
        }
        return null;
      }
    }

    offset += 2 + segmentLength;
  }

  return null;
}

/**
 * Determine capture timestamp in ms using EXIF DateTimeOriginal or file.lastModified.
 */
export async function getCaptureTimestampMs(file: File): Promise<number> {
  try {
    const slice = file.slice(0, 65536);
    const buffer = await slice.arrayBuffer();
    const exifMs = extractExifDateTimeOriginal(buffer);
    if (exifMs !== null) return exifMs;
  } catch {
    // Fall back to file.lastModified
  }
  return file.lastModified > 0 ? file.lastModified : Date.now();
}

/**
 * Group photos by capture time: consecutive photos within `maxGapMs` (default 20 s)
 * belong to the same suggested group.
 */
export function groupPhotosByCaptureTime<
  T extends { id: string; capturedAtMs: number },
>(photos: T[], maxGapMs: number = GROUP_TIME_GAP_MS): T[][] {
  if (photos.length === 0) return [];

  const sorted = [...photos].sort((a, b) => {
    if (a.capturedAtMs !== b.capturedAtMs) return a.capturedAtMs - b.capturedAtMs;
    return a.id.localeCompare(b.id);
  });

  const groups: T[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.capturedAtMs - prev.capturedAtMs <= maxGapMs) {
      groups[groups.length - 1].push(curr);
    } else {
      groups.push([curr]);
    }
  }
  return groups;
}

/**
 * Check how many photos can be added to a group without exceeding `max` (8).
 */
export function canAddPhotosToGroup(
  currentCount: number,
  addCount: number,
  max: number = MAX_PHOTOS_PER_ITEM
): { allowed: number; rejected: number; message: string | null } {
  const remaining = Math.max(0, max - currentCount);
  const allowed = Math.min(addCount, remaining);
  const rejected = Math.max(0, addCount - allowed);

  if (rejected === 0) {
    return { allowed, rejected: 0, message: null };
  }

  if (remaining === 0) {
    return {
      allowed: 0,
      rejected,
      message: `Max ${max} photos per item.`,
    };
  }

  return {
    allowed,
    rejected,
    message: `Max ${max} photos per item — only ${allowed} more can be added.`,
  };
}

/**
 * Reorder an array by moving an item from `fromIndex` to `toIndex`.
 */
export function reorderPhotos<T>(photos: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= photos.length ||
    toIndex < 0 ||
    toIndex >= photos.length ||
    fromIndex === toIndex
  ) {
    return photos;
  }
  const copy = [...photos];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

export function movePhotoLeft<T>(photos: T[], index: number): T[] {
  if (index <= 0 || index >= photos.length) return photos;
  return reorderPhotos(photos, index, index - 1);
}

export function movePhotoRight<T>(photos: T[], index: number): T[] {
  if (index < 0 || index >= photos.length - 1) return photos;
  return reorderPhotos(photos, index, index + 1);
}

/**
 * Mark `photoId` as the cover photo while preserving photo order.
 */
export function setCoverPhoto<T extends { id: string; is_cover: boolean }>(
  photos: T[],
  photoId: string
): T[] {
  if (!photos.some((p) => p.id === photoId)) return photos;
  return photos.map((p) => ({
    ...p,
    is_cover: p.id === photoId,
  }));
}

/**
 * Remove `photoId` from a group and ensure the first remaining photo becomes cover
 * if the removed photo was the cover.
 */
export function removePhotoAndEnsureCover<T extends { id: string; is_cover: boolean }>(
  photos: T[],
  photoId: string
): T[] {
  const remaining = photos.filter((p) => p.id !== photoId);
  if (remaining.length > 0 && !remaining.some((p) => p.is_cover)) {
    remaining[0] = { ...remaining[0], is_cover: true };
  }
  return remaining;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compute the next `{PREFIX}-XXX` item number from existing item numbers.
 * The prefix comes from the workspace's `ledgers.sku_prefix` (default "VF").
 */
export function computeNextItemNumber(existingItemNumbers: string[], skuPrefix = 'VF'): string {
  const prefix = (skuPrefix || 'VF').trim().toUpperCase();
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`, 'i');
  let maxNum = 0;
  for (const raw of existingItemNumbers) {
    const match = pattern.exec(String(raw ?? '').trim());
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
}
