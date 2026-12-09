import { describe, expect, it } from "vitest";
import { indexedColorCount, reduceToIndexedColors, type IndexedImage } from "./indexed-colors";

// Mirrors GuapoCoreTests/IndexedColorsTests.swift. Exact bytes are pinned by
// the Swift parity test; these pin what the reduction is for.

/**
 * A few flat colours on a transparent background: fewer than 256, so every
 * one survives exactly.
 */
function flatScene(width = 40, height = 30): Uint8Array {
  const colours = [
    [200, 30, 40, 255],
    [20, 120, 60, 255],
    [240, 240, 235, 255],
    [30, 30, 90, 128],
  ];
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 4; x < width - 4; x += 1) {
      const colour = colours[(Math.floor(x / 8) + Math.floor(y / 10)) % colours.length] ?? [];
      rgba.set(colour, (y * width + x) * 4);
    }
  }
  return rgba;
}

/** Smooth shading in every direction: far more colours than a palette holds. */
function gradient(width = 160, height = 120): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      rgba[offset] = 40 + Math.floor((x * 180) / width);
      rgba[offset + 1] = 60 + Math.floor((y * 150) / height);
      rgba[offset + 2] = 90 + Math.floor(((x + y) * 120) / (width + height));
      rgba[offset + 3] = x < 6 ? x * 40 : 255;
    }
  }
  return rgba;
}

function expanded(image: IndexedImage): Uint8Array {
  const rgba = new Uint8Array(image.indices.length * 4);
  image.indices.forEach((index, pixel) => {
    rgba.set(image.palette.subarray(index * 4, index * 4 + 4), pixel * 4);
  });
  return rgba;
}

/**
 * Mean and worst difference, per colour channel, between the two images
 * averaged over square patches (dithering trades exact pixels for the right
 * colour over a small patch).
 */
function patchError(
  lhs: Uint8Array,
  rhs: Uint8Array,
  width: number,
  height: number,
  size: number,
): { mean: number; worst: number } {
  let total = 0;
  let count = 0;
  let worst = 0;
  // The first columns fade in from transparent; compare the solid part.
  for (let patchY = 0; patchY + size <= height; patchY += size) {
    for (let patchX = 8; patchX + size <= width; patchX += size) {
      for (let channel = 0; channel < 3; channel += 1) {
        let difference = 0;
        for (let y = patchY; y < patchY + size; y += 1) {
          for (let x = patchX; x < patchX + size; x += 1) {
            const offset = (y * width + x) * 4 + channel;
            difference += (lhs[offset] ?? 0) - (rhs[offset] ?? 0);
          }
        }
        const error = Math.abs(difference) / (size * size);
        total += error;
        count += 1;
        worst = Math.max(worst, error);
      }
    }
  }
  return { mean: total / count, worst };
}

describe("Indexed colours", () => {
  it("gives few colours back exactly", () => {
    const scene = flatScene();
    const image = reduceToIndexedColors(scene, 40, 30);
    expect(indexedColorCount(image)).toBe(5);
    expect(expanded(image)).toEqual(scene);
  });

  it("uses entry 0 for transparent pixels and never for visible ones", () => {
    const scene = gradient();
    const image = reduceToIndexedColors(scene, 160, 120);
    expect([...image.palette.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
    image.indices.forEach((index, pixel) => {
      expect(scene[pixel * 4 + 3] === 0).toBe(index === 0);
    });
  });

  it("keeps smooth shading's colour", () => {
    const scene = gradient(160, 120);
    const image = reduceToIndexedColors(scene, 160, 120);
    expect(indexedColorCount(image)).toBeLessThanOrEqual(256);
    const result = expanded(image);
    // Out of 255: half a step on average, a few at worst.
    expect(patchError(scene, result, 160, 120, 4).mean).toBeLessThan(1);
    expect(patchError(scene, result, 160, 120, 8).worst).toBeLessThan(4);
  });

  it("keeps soft edges' transparency", () => {
    const scene = gradient();
    const result = expanded(reduceToIndexedColors(scene, 160, 120));
    for (let pixel = 0; pixel < 160 * 120; pixel += 1) {
      const alpha = scene[pixel * 4 + 3] ?? 0;
      if (alpha === 0) continue;
      expect(Math.abs(alpha - (result[pixel * 4 + 3] ?? 0))).toBeLessThanOrEqual(16);
    }
  });

  it("makes the same image from the same pixels", () => {
    const scene = gradient();
    expect(reduceToIndexedColors(scene, 160, 120)).toEqual(reduceToIndexedColors(scene, 160, 120));
  });

  it("makes nothing visible one transparent entry", () => {
    const image = reduceToIndexedColors(new Uint8Array(16), 2, 2);
    expect([...image.palette]).toEqual([0, 0, 0, 0]);
    expect([...image.indices]).toEqual([0, 0, 0, 0]);
  });

  it("refuses pixels that don't match the size", () => {
    expect(() => reduceToIndexedColors(new Uint8Array(12), 2, 2)).toThrow(RangeError);
  });

  it("reads a canvas's clamped pixels the same as plain bytes", () => {
    const scene = gradient(48, 40);
    expect(reduceToIndexedColors(new Uint8ClampedArray(scene), 48, 40)).toEqual(
      reduceToIndexedColors(scene, 48, 40),
    );
  });
});
