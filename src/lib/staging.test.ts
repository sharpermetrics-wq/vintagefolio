import { describe, expect, it } from 'vitest';
import {
  MAX_PHOTOS_PER_ITEM,
  MAX_UPLOAD_BYTES,
  canAddPhotosToGroup,
  computeNextItemNumber,
  extractExifDateTimeOriginal,
  groupPhotosByCaptureTime,
  movePhotoLeft,
  movePhotoRight,
  parseExifDateTimeString,
  removePhotoAndEnsureCover,
  reorderPhotos,
  setCoverPhoto,
  validateStagingFile,
} from './staging';

function buildTestJpegWithExifDate(dateStr: string, littleEndian: boolean): ArrayBuffer {
  // Minimal JPEG + APP1 EXIF with IFD0 -> ExifIFDPointer (0x8769) -> DateTimeOriginal (0x9003)
  const buf = new ArrayBuffer(128);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // SOI
  view.setUint16(0, 0xffd8, false);
  // APP1
  view.setUint16(2, 0xffe1, false);
  view.setUint16(4, 120, false); // segment length
  // "Exif\0\0"
  bytes.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6);

  const tiffStart = 12;
  // Byte order: II (0x4949) or MM (0x4d4d)
  view.setUint16(tiffStart, littleEndian ? 0x4949 : 0x4d4d, false);
  view.setUint16(tiffStart + 2, 42, littleEndian);
  view.setUint32(tiffStart + 4, 8, littleEndian); // IFD0 at tiffStart + 8

  // IFD0: 1 entry (0x8769 -> ExifIFD at tiffStart + 26)
  const ifd0 = tiffStart + 8;
  view.setUint16(ifd0, 1, littleEndian);
  view.setUint16(ifd0 + 2, 0x8769, littleEndian);
  view.setUint16(ifd0 + 4, 4, littleEndian); // LONG
  view.setUint32(ifd0 + 6, 1, littleEndian);
  view.setUint32(ifd0 + 10, 26, littleEndian); // offset to ExifIFD

  // ExifIFD at tiffStart + 26: 1 entry (0x9003 -> ASCII 20 bytes at tiffStart + 44)
  const exifIfd = tiffStart + 26;
  view.setUint16(exifIfd, 1, littleEndian);
  view.setUint16(exifIfd + 2, 0x9003, littleEndian);
  view.setUint16(exifIfd + 4, 2, littleEndian); // ASCII
  view.setUint32(exifIfd + 6, 20, littleEndian);
  view.setUint32(exifIfd + 10, 44, littleEndian);

  const strStart = tiffStart + 44;
  for (let i = 0; i < dateStr.length; i += 1) {
    bytes[strStart + i] = dateStr.charCodeAt(i);
  }
  bytes[strStart + dateStr.length] = 0;

  return buf;
}

describe('validateStagingFile (rejection rules)', () => {
  it('accepts standard image MIME types up to 25 MB', () => {
    expect(
      validateStagingFile({
        name: 'IMG_1001.jpg',
        type: 'image/jpeg',
        size: MAX_UPLOAD_BYTES,
      })
    ).toEqual({ ok: true });

    expect(
      validateStagingFile({
        name: 'scan.webp',
        type: 'image/webp',
        size: 1024,
      })
    ).toEqual({ ok: true });
  });

  it('rejects videos by MIME type and by file extension', () => {
    const byMime = validateStagingFile({
      name: 'clip.mp4',
      type: 'video/mp4',
      size: 1_000_000,
    });
    expect(byMime.ok).toBe(false);
    if (!byMime.ok) expect(byMime.reason).toContain("videos aren't supported");

    const byExt = validateStagingFile({
      name: 'IMG_2041.MOV',
      type: '',
      size: 1_000_000,
    });
    expect(byExt.ok).toBe(false);
    if (!byExt.ok) expect(byExt.reason).toContain('IMG_2041.MOV');
  });

  it('rejects files over 25 MB', () => {
    const res = validateStagingFile({
      name: 'huge.jpg',
      type: 'image/jpeg',
      size: MAX_UPLOAD_BYTES + 1,
    });
    expect(res).toEqual({
      ok: false,
      reason: 'huge.jpg: exceeds 25 MB limit',
    });
  });

  it('rejects unsupported non-image types', () => {
    const res = validateStagingFile({
      name: 'receipt.pdf',
      type: 'application/pdf',
      size: 50_000,
    });
    expect(res).toEqual({
      ok: false,
      reason: 'receipt.pdf: unsupported file type',
    });
  });
});

describe('EXIF DateTimeOriginal & grouping by capture time', () => {
  it('parses EXIF DateTimeOriginal from little-endian and big-endian JPEGs', () => {
    const expected = new Date(2026, 10, 14, 15, 30, 45).getTime();

    const leBuf = buildTestJpegWithExifDate('2026:11:14 15:30:45', true);
    expect(extractExifDateTimeOriginal(leBuf)).toBe(expected);

    const beBuf = buildTestJpegWithExifDate('2026:11:14 15:30:45', false);
    expect(extractExifDateTimeOriginal(beBuf)).toBe(expected);

    expect(parseExifDateTimeString('invalid')).toBeNull();
  });

  it('groups consecutive photos taken within 20 seconds of each other', () => {
    const base = 1_700_000_000_000;
    const photos = [
      { id: 'c', capturedAtMs: base + 50_000 },
      { id: 'a', capturedAtMs: base },
      { id: 'b', capturedAtMs: base + 20_000 }, // exactly 20s -> same group
      { id: 'd', capturedAtMs: base + 70_001 }, // 20.001s after c -> new group
    ];

    const groups = groupPhotosByCaptureTime(photos);
    expect(groups.map((g) => g.map((p) => p.id))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d'],
    ]);
  });

  it('returns empty array for no photos', () => {
    expect(groupPhotosByCaptureTime([])).toEqual([]);
  });
});

describe('8-photo cap', () => {
  it('allows up to 8 photos and returns inline message on the 9th', () => {
    expect(canAddPhotosToGroup(5, 3)).toEqual({
      allowed: 3,
      rejected: 0,
      message: null,
    });

    expect(canAddPhotosToGroup(8, 1)).toEqual({
      allowed: 0,
      rejected: 1,
      message: `Max ${MAX_PHOTOS_PER_ITEM} photos per item.`,
    });

    expect(canAddPhotosToGroup(6, 4)).toEqual({
      allowed: 2,
      rejected: 2,
      message: `Max ${MAX_PHOTOS_PER_ITEM} photos per item — only 2 more can be added.`,
    });
  });
});

describe('cover and reorder logic', () => {
  const sample = [
    { id: 'p1', is_cover: true },
    { id: 'p2', is_cover: false },
    { id: 'p3', is_cover: false },
  ];

  it('reorders by drag indices and move left/right', () => {
    expect(reorderPhotos(sample, 0, 2).map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
    expect(movePhotoLeft(sample, 1).map((p) => p.id)).toEqual(['p2', 'p1', 'p3']);
    expect(movePhotoLeft(sample, 0).map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(movePhotoRight(sample, 1).map((p) => p.id)).toEqual(['p1', 'p3', 'p2']);
    expect(movePhotoRight(sample, 2).map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('sets a new cover photo without losing other photos', () => {
    const updated = setCoverPhoto(sample, 'p3');
    expect(updated.map((p) => p.is_cover)).toEqual([false, false, true]);
  });

  it('promotes the first remaining photo to cover when the cover is removed', () => {
    const afterRemoveCover = removePhotoAndEnsureCover(sample, 'p1');
    expect(afterRemoveCover).toEqual([
      { id: 'p2', is_cover: true },
      { id: 'p3', is_cover: false },
    ]);

    const afterRemoveNonCover = removePhotoAndEnsureCover(sample, 'p2');
    expect(afterRemoveNonCover).toEqual([
      { id: 'p1', is_cover: true },
      { id: 'p3', is_cover: false },
    ]);
  });
});

describe('computeNextItemNumber', () => {
  it('increments from the highest number for the workspace SKU prefix', () => {
    expect(computeNextItemNumber([])).toBe('VF-001');
    expect(computeNextItemNumber(['VF-0001', 'VF-0156', 'VF-0042'])).toBe('VF-157');
    expect(computeNextItemNumber(['VF-156', 'VF-0157', 'VF-9'])).toBe('VF-158');
  });

  it('uses the ledger sku_prefix and ignores other prefixes', () => {
    expect(computeNextItemNumber([], 'ABC')).toBe('ABC-001');
    expect(computeNextItemNumber(['abc-012', 'VF-500', 'ABC-7'], 'abc')).toBe('ABC-013');
    expect(computeNextItemNumber(['VF-500'], 'SHOP1')).toBe('SHOP1-001');
  });
});
