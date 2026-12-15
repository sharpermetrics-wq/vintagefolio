import path from 'node:path';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import {
  PHOTO_DUPLICATE_MAX_DISTANCE,
  dhashFromRgba,
  findLocalDuplicatePairs,
  hammingDistance,
  isValidDhash,
} from './dhash';

const FIXTURE = path.join(__dirname, '__fixtures__', 'dhash-fixture.png');
// Golden value; worker/tests/test_dhash_and_hash_photos.py asserts this same string for the same PNG.
const GOLDEN = '66143c1d1d386666';

async function rgbaOf(input: Buffer | string) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

describe('dhash', () => {
  it('hashes the shared fixture to the golden value used by the Python worker', async () => {
    const { data, width, height } = await rgbaOf(FIXTURE);
    expect(dhashFromRgba(data, width, height)).toBe(GOLDEN);
  });

  it('flat images hash to zero; a bright-to-dark ramp hashes to all ones', () => {
    const flat = new Uint8ClampedArray(64 * 48 * 4).fill(120);
    expect(dhashFromRgba(flat, 64, 48)).toBe('0000000000000000');
    const w = 90;
    const h = 80;
    const ramp = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = 255 - Math.floor((x * 255) / (w - 1));
        ramp.set([v, v, v, 255], (y * w + x) * 4);
      }
    }
    expect(dhashFromRgba(ramp, w, h)).toBe('ffffffffffffffff');
  });

  it('survives a rescale + JPEG recompression within the duplicate threshold', async () => {
    const jpeg = await sharp(FIXTURE).resize(406, 302).jpeg({ quality: 80 }).toBuffer();
    const { data, width, height } = await rgbaOf(jpeg);
    const d = hammingDistance(dhashFromRgba(data, width, height), GOLDEN);
    expect(d).toBeLessThanOrEqual(PHOTO_DUPLICATE_MAX_DISTANCE);
  });

  it('rejects bad buffers', () => {
    expect(() => dhashFromRgba(new Uint8Array(4), 10, 10)).toThrow();
    expect(() => dhashFromRgba(new Uint8Array(4), 0, 1)).toThrow();
  });
});

describe('hamming + helpers', () => {
  it('counts differing bits', () => {
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hammingDistance('00000000000003ff', '0000000000000000')).toBe(10);
    expect(hammingDistance(GOLDEN, GOLDEN)).toBe(0);
  });

  it('validates format', () => {
    expect(isValidDhash(GOLDEN)).toBe(true);
    expect(isValidDhash('ABCDEF0123456789')).toBe(false);
    expect(isValidDhash('abc')).toBe(false);
    expect(isValidDhash(null)).toBe(false);
    expect(() => hammingDistance('zz', 'yy')).toThrow();
  });

  it('finds local duplicate pairs at the inclusive threshold', () => {
    const pairs = findLocalDuplicatePairs([
      '0000000000000000',
      '00000000000003ff', // 10 bits: duplicate
      '00000000000007ff', // 11 from first: not; 1 from second: yes
      null,
      'ffffffffffffffff',
    ]);
    expect(pairs).toEqual([
      [0, 1, 10],
      [1, 2, 1],
    ]);
  });
});
