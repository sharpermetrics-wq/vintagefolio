/**
 * 64-bit difference hash (dHash) shared, bit for bit, with the Python photo worker.
 * Keep the two implementations in lockstep; the golden fixture test pins the value.
 *
 * Algorithm (pure integer math, no resampling library, so browser and Python agree exactly):
 *   1. Composite pixels over white if alpha < 255; luma = floor((299R + 587G + 114B) / 1000).
 *   2. Split the image into a 9 x 8 grid: cell (cx, cy) spans
 *        x in [floor(cx*w/9), floor((cx+1)*w/9)), y in [floor(cy*h/8), floor((cy+1)*h/8)).
 *   3. Cell value = sum of luma over a 16 x 16 lattice of sample points inside the cell:
 *        x = x0 + floor((2i+1)*(x1-x0)/32), y likewise.
 *   4. For each row y = 0..7 and x = 0..7: bit = 1 if cell(x, y) > cell(x+1, y). Row-major, first
 *      bit is the most significant. Output is 16 lowercase hex characters.
 */

export const DHASH_GRID_W = 9;
export const DHASH_GRID_H = 8;
export const DHASH_SAMPLES = 16;
/** Hamming distance at or below which two photos are reported as "looks like". */
export const PHOTO_DUPLICATE_MAX_DISTANCE = 10;

const HEX16 = /^[0-9a-f]{16}$/;

export function isValidDhash(value: unknown): value is string {
  return typeof value === 'string' && HEX16.test(value);
}

export function dhashFromRgba(
  data: ArrayLike<number>,
  width: number,
  height: number
): string {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('dhash: invalid image dimensions');
  }
  if (data.length < width * height * 4) {
    throw new Error('dhash: pixel buffer too small');
  }

  const cells = new Array<number>(DHASH_GRID_W * DHASH_GRID_H).fill(0);
  for (let cy = 0; cy < DHASH_GRID_H; cy += 1) {
    const y0 = Math.floor((cy * height) / DHASH_GRID_H);
    const y1 = Math.floor(((cy + 1) * height) / DHASH_GRID_H);
    for (let cx = 0; cx < DHASH_GRID_W; cx += 1) {
      const x0 = Math.floor((cx * width) / DHASH_GRID_W);
      const x1 = Math.floor(((cx + 1) * width) / DHASH_GRID_W);
      let sum = 0;
      for (let j = 0; j < DHASH_SAMPLES; j += 1) {
        const y = Math.min(height - 1, y0 + Math.floor(((2 * j + 1) * (y1 - y0)) / (2 * DHASH_SAMPLES)));
        for (let i = 0; i < DHASH_SAMPLES; i += 1) {
          const x = Math.min(width - 1, x0 + Math.floor(((2 * i + 1) * (x1 - x0)) / (2 * DHASH_SAMPLES)));
          const o = (y * width + x) * 4;
          let r = data[o];
          let g = data[o + 1];
          let b = data[o + 2];
          const a = data[o + 3];
          if (a < 255) {
            r = Math.floor((r * a + 255 * (255 - a)) / 255);
            g = Math.floor((g * a + 255 * (255 - a)) / 255);
            b = Math.floor((b * a + 255 * (255 - a)) / 255);
          }
          sum += Math.floor((299 * r + 587 * g + 114 * b) / 1000);
        }
      }
      cells[cy * DHASH_GRID_W + cx] = sum;
    }
  }

  let hex = '';
  let nibble = 0;
  let bitsInNibble = 0;
  for (let y = 0; y < DHASH_GRID_H; y += 1) {
    for (let x = 0; x < DHASH_GRID_W - 1; x += 1) {
      const bit = cells[y * DHASH_GRID_W + x] > cells[y * DHASH_GRID_W + x + 1] ? 1 : 0;
      nibble = (nibble << 1) | bit;
      bitsInNibble += 1;
      if (bitsInNibble === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bitsInNibble = 0;
      }
    }
  }
  return hex;
}

const POPCOUNT_NIBBLE = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/** Hamming distance between two 16-hex-char hashes. */
export function hammingDistance(a: string, b: string): number {
  if (!isValidDhash(a) || !isValidDhash(b)) {
    throw new Error('hammingDistance: both hashes must be 16 lowercase hex characters');
  }
  let d = 0;
  for (let i = 0; i < 16; i += 1) {
    d += POPCOUNT_NIBBLE[parseInt(a[i], 16) ^ parseInt(b[i], 16)];
  }
  return d;
}

/** Browser: hash an already-drawn canvas. */
export function dhashFromCanvas(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('dhash: no 2D canvas context');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return dhashFromRgba(img.data, img.width, img.height);
}

export interface HashedMatchGroup<T> {
  hash: string;
  members: T[];
}

/**
 * Find photos in a local set (e.g. the same batch) whose hashes are within `maxDistance`.
 * Returns pairs [earlierIndex, laterIndex, distance].
 */
export function findLocalDuplicatePairs(
  hashes: (string | null | undefined)[],
  maxDistance: number = PHOTO_DUPLICATE_MAX_DISTANCE
): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < hashes.length; i += 1) {
    const a = hashes[i];
    if (!isValidDhash(a)) continue;
    for (let j = i + 1; j < hashes.length; j += 1) {
      const b = hashes[j];
      if (!isValidDhash(b)) continue;
      const d = hammingDistance(a, b);
      if (d <= maxDistance) out.push([i, j, d]);
    }
  }
  return out;
}
