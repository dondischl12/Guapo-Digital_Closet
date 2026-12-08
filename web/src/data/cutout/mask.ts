/**
 * The arithmetic around the cutout model, kept free of the browser so it is
 * tested in Node: what goes in (the photo as numbers), what comes out (a
 * mask), whether that mask is good enough to keep, and where the piece is.
 *
 * The model is ISNet ("general use" weights, from the DIS project), the one
 * rembg ships, with rembg's pre- and post-processing. Only the resize to the
 * model's square differs: the browser's instead of PIL's Lanczos, which moves
 * a clean mask by nothing visible and an unsure one by a fair amount.
 */

/** The model reads and writes square 1024 × 1024 images. */
export const MODEL_SIDE = 1024;

/**
 * An RGBA image (the canvas's layout), already stretched to the model's
 * square, as the model's input: three planes (red, then green, then blue),
 * each value divided by the brightest value in the photo, minus 0.5.
 */
export function toModelInput(rgba: Uint8ClampedArray, side: number = MODEL_SIDE): Float32Array {
  const pixels = side * side;
  if (rgba.length !== pixels * 4) throw new RangeError("The image isn't the model's size.");
  let max = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    max = Math.max(max, rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0);
  }
  // A black photo divides by a hair above zero, as rembg does, not by zero.
  const scale = 1 / Math.max(max, 1e-6);
  const input = new Float32Array(pixels * 3);
  for (let p = 0, i = 0; p < pixels; p += 1, i += 4) {
    input[p] = (rgba[i] ?? 0) * scale - 0.5;
    input[pixels + p] = (rgba[i + 1] ?? 0) * scale - 0.5;
    input[2 * pixels + p] = (rgba[i + 2] ?? 0) * scale - 0.5;
  }
  return input;
}

/**
 * The model's raw answer stretched to fill 0…1, in place (rembg does the
 * same). Null when every value is the same: there is no shape to keep.
 */
export function normalizeMask(prediction: Float32Array): Float32Array | null {
  let min = Infinity;
  let max = -Infinity;
  for (const value of prediction) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const range = max - min;
  if (!Number.isFinite(range) || range < 1e-6) return null;
  for (let i = 0; i < prediction.length; i += 1) {
    prediction[i] = ((prediction[i] ?? min) - min) / range;
  }
  return prediction;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MaskStats {
  /** Share of the frame that is clearly the piece (more than half opaque). */
  readonly coverage: number;
  /**
   * Of everything the mask touches at all, the share it is unsure about
   * (neither clearly in nor clearly out). A clean cutout is only unsure at
   * its edges, a percent or two; a model that couldn't tell the piece from
   * the floor leaves most of the frame half-transparent.
   */
  readonly unsureShare: number;
  /** Where the piece is, in mask pixels; null when there is nothing there. */
  readonly bounds: Rect | null;
}

/** Below this the mask has nothing here at all. */
const TOUCHED = 0.05;
/** Between these two the mask is unsure. */
const UNSURE_LOW = 0.15;
const UNSURE_HIGH = 0.85;
/** The crop keeps every pixel at least this opaque, so soft edges survive. */
const VISIBLE = 0.2;

export function measureMask(mask: Float32Array, side: number = MODEL_SIDE): MaskStats {
  let touched = 0;
  let unsure = 0;
  let solid = 0;
  let minX = side;
  let minY = side;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < side; y += 1) {
    const row = y * side;
    for (let x = 0; x < side; x += 1) {
      const alpha = mask[row + x] ?? 0;
      if (alpha <= TOUCHED) continue;
      touched += 1;
      if (alpha > UNSURE_LOW && alpha < UNSURE_HIGH) unsure += 1;
      if (alpha > 0.5) solid += 1;
      if (alpha >= VISIBLE) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return {
    coverage: solid / (side * side),
    unsureShare: touched === 0 ? 1 : unsure / touched,
    bounds: maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
  };
}

export type MaskVerdict =
  | { readonly keep: true; readonly bounds: Rect }
  | { readonly keep: false; readonly reason: "empty" | "unsure" | "tiny" | "everything" };

/**
 * Measured: clean cutouts are unsure about 1–2 % of what they touch; brown
 * shoes on a wooden floor (a visibly hazy cutout), 32 % in the browser. A
 * small piece's soft edge is a larger share of it, so the line sits well
 * above clean, at a fifth: anything past it keeps the photo instead. So
 * does a mask that found a speck, or that calls the whole frame the piece
 * (it found no background to remove).
 */
export const MAX_UNSURE_SHARE = 0.2;
export const MIN_COVERAGE = 0.01;
export const MAX_COVERAGE = 0.97;

export function judgeMask(stats: MaskStats): MaskVerdict {
  if (!stats.bounds) return { keep: false, reason: "empty" };
  if (stats.unsureShare > MAX_UNSURE_SHARE) return { keep: false, reason: "unsure" };
  if (stats.coverage < MIN_COVERAGE) return { keep: false, reason: "tiny" };
  if (stats.coverage > MAX_COVERAGE) return { keep: false, reason: "everything" };
  return { keep: true, bounds: stats.bounds };
}

/**
 * Separate solid shapes in the mask, ignoring crumbs smaller than 2 % of the
 * piece. Two usually means a pair of shoes; one shoe is drawn as a pair in
 * looks (the iPhone app counts Vision's instances the same way).
 */
export function countPieces(mask: Float32Array, side: number = MODEL_SIDE): number {
  const pixels = side * side;
  const solid = new Uint8Array(pixels);
  let total = 0;
  for (let i = 0; i < pixels; i += 1) {
    if ((mask[i] ?? 0) > 0.5) {
      solid[i] = 1;
      total += 1;
    }
  }
  if (total === 0) return 0;
  const minimum = Math.max(16, total * 0.02);
  const stack = new Int32Array(pixels);
  let pieces = 0;
  for (let start = 0; start < pixels; start += 1) {
    if (solid[start] !== 1) continue;
    // Flood fill (4-connected), marking visited pixels with 2.
    let size = 0;
    let top = 0;
    stack[top++] = start;
    solid[start] = 2;
    while (top > 0) {
      const p = stack[--top] ?? 0;
      size += 1;
      const x = p % side;
      if (x > 0 && solid[p - 1] === 1) {
        solid[p - 1] = 2;
        stack[top++] = p - 1;
      }
      if (x < side - 1 && solid[p + 1] === 1) {
        solid[p + 1] = 2;
        stack[top++] = p + 1;
      }
      if (p >= side && solid[p - side] === 1) {
        solid[p - side] = 2;
        stack[top++] = p - side;
      }
      if (p < pixels - side && solid[p + side] === 1) {
        solid[p + side] = 2;
        stack[top++] = p + side;
      }
    }
    if (size >= minimum) pieces += 1;
  }
  return pieces;
}

/**
 * The mask's bounds (in the model's square) as a rectangle of the photo,
 * grown by a pixel of the mask on every side so no soft edge is clipped,
 * and kept inside the photo.
 */
export function photoCrop(
  bounds: Rect,
  photo: { readonly width: number; readonly height: number },
  side: number = MODEL_SIDE,
): Rect {
  const sx = photo.width / side;
  const sy = photo.height / side;
  const left = Math.max(0, Math.floor((bounds.x - 1) * sx));
  const top = Math.max(0, Math.floor((bounds.y - 1) * sy));
  const right = Math.min(photo.width, Math.ceil((bounds.x + bounds.width + 1) * sx));
  const bottom = Math.min(photo.height, Math.ceil((bounds.y + bounds.height + 1) * sy));
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
}
