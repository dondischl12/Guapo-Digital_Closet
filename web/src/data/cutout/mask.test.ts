import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { WASM_FILE } from "./files";
import {
  countPieces,
  judgeMask,
  MAX_UNSURE_SHARE,
  measureMask,
  normalizeMask,
  photoCrop,
  toModelInput,
} from "./mask";

const SIDE = 32;

/** A mask of the given side, 1 inside the rectangles and 0 elsewhere. */
function maskWith(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  side = SIDE,
): Float32Array {
  const mask = new Float32Array(side * side);
  for (const rect of rects) {
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      for (let x = rect.x; x < rect.x + rect.width; x += 1) mask[y * side + x] = 1;
    }
  }
  return mask;
}

describe("The model's input", () => {
  it("divides by the brightest value, subtracts a half, and lays out planes", () => {
    // A 2 × 2 image (RGBA); alpha is ignored. The brightest value is 200.
    const rgba = new Uint8ClampedArray([
      200, 100, 0, 255, /**/ 50, 0, 100, 9, /**/ 0, 0, 0, 0, /**/ 20, 40, 60, 255,
    ]);
    const input = toModelInput(rgba, 2);
    expect(Array.from(input)).toEqual(
      [
        // Red plane, then green, then blue.
        [1, 0.25, 0, 0.1],
        [0.5, 0, 0, 0.2],
        [0, 0.5, 0, 0.3],
      ]
        .flat()
        .map((value) => Math.fround(value - 0.5)),
    );
  });

  it("refuses an image of the wrong size, and survives a black one", () => {
    expect(() => toModelInput(new Uint8ClampedArray(12), 2)).toThrow(RangeError);
    expect(Array.from(toModelInput(new Uint8ClampedArray(16), 2))).toEqual(
      new Array<number>(12).fill(-0.5),
    );
  });
});

describe("The model's mask", () => {
  it("is stretched to fill 0…1, and a flat answer is no mask", () => {
    expect(Array.from(normalizeMask(new Float32Array([2, 4, 6, 3])) ?? [])).toEqual([
      0, 0.5, 1, 0.25,
    ]);
    expect(normalizeMask(new Float32Array([0.3, 0.3, 0.3]))).toBeNull();
    expect(normalizeMask(new Float32Array([0.3, Number.NaN]))).toBeNull();
  });

  it("keeps a clean cutout, with its bounds", () => {
    const mask = maskWith([{ x: 8, y: 4, width: 12, height: 20 }]);
    // A soft edge along one side, faint enough to stay out of the crop.
    for (let y = 4; y < 24; y += 1) mask[y * SIDE + 20] = 0.1;
    const stats = measureMask(mask, SIDE);
    expect(stats.unsureShare).toBe(0);
    expect(stats.coverage).toBeCloseTo((12 * 20) / (SIDE * SIDE));
    expect(stats.bounds).toEqual({ x: 8, y: 4, width: 12, height: 20 });
    expect(judgeMask(stats)).toEqual({ keep: true, bounds: stats.bounds });
  });

  it("sets aside a mask that is unsure about most of what it touches", () => {
    const mask = maskWith([{ x: 0, y: 0, width: 16, height: 16 }]);
    // The rest of the frame half in, half out: brown shoes on a wooden floor.
    for (let i = 0; i < mask.length; i += 1) if (mask[i] === 0) mask[i] = 0.5;
    const stats = measureMask(mask, SIDE);
    expect(stats.unsureShare).toBeGreaterThan(MAX_UNSURE_SHARE);
    expect(judgeMask(stats)).toEqual({ keep: false, reason: "unsure" });
  });

  it("sets aside a mask that found nothing, a speck, or the whole frame", () => {
    expect(judgeMask(measureMask(new Float32Array(SIDE * SIDE), SIDE))).toEqual({
      keep: false,
      reason: "empty",
    });
    expect(judgeMask(measureMask(maskWith([{ x: 3, y: 3, width: 2, height: 2 }]), SIDE))).toEqual({
      keep: false,
      reason: "tiny",
    });
    expect(
      judgeMask(measureMask(maskWith([{ x: 0, y: 0, width: SIDE, height: SIDE }]), SIDE)),
    ).toEqual({ keep: false, reason: "everything" });
  });

  it("counts separate shapes, ignoring crumbs", () => {
    const pair = maskWith([
      { x: 2, y: 10, width: 10, height: 6 },
      { x: 18, y: 12, width: 10, height: 6 },
    ]);
    expect(countPieces(pair, SIDE)).toBe(2);
    // Shapes that touch are one.
    expect(
      countPieces(
        maskWith([
          { x: 2, y: 10, width: 10, height: 6 },
          { x: 12, y: 10, width: 10, height: 6 },
        ]),
        SIDE,
      ),
    ).toBe(1);
    const shoeWithCrumbs = maskWith([
      { x: 4, y: 4, width: 20, height: 20 },
      { x: 30, y: 30, width: 1, height: 1 },
    ]);
    expect(countPieces(shoeWithCrumbs, SIDE)).toBe(1);
    expect(countPieces(new Float32Array(SIDE * SIDE), SIDE)).toBe(0);
  });
});

describe("The crop", () => {
  it("maps the mask's bounds onto the photo, a mask pixel wider, inside the photo", () => {
    const photo = { width: 1600, height: 1200 };
    // 50 × 37.5 photo pixels per mask pixel at a side of 32.
    expect(photoCrop({ x: 8, y: 4, width: 12, height: 20 }, photo, SIDE)).toEqual({
      x: 350,
      y: 112,
      width: 700,
      height: 826,
    });
    expect(photoCrop({ x: 0, y: 0, width: SIDE, height: SIDE }, photo, SIDE)).toEqual({
      x: 0,
      y: 0,
      width: 1600,
      height: 1200,
    });
  });
});

describe("The pinned runtime", () => {
  it("matches the installed onnxruntime-web, byte for byte", () => {
    const path = createRequire(import.meta.url).resolve(WASM_FILE.package);
    const bytes = readFileSync(path);
    expect(bytes.byteLength).toBe(WASM_FILE.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(WASM_FILE.sha256);
  });
});
