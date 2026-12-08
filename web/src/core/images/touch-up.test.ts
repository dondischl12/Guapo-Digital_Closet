import { describe, expect, it } from "vitest";
import {
  cropped,
  levelAngle,
  measureBackdrop,
  NEUTRAL_BACKDROP,
  opaqueBounds,
  runsOffPhoto,
  touchUp,
} from "./touch-up";

// Mirrors GuapoCoreTests/TouchUpTests.swift. Exact numbers are pinned by the
// Swift parity test; these pin what the touch-up is for.

type Colour = readonly [number, number, number];

/** A photo: the background colour everywhere, the piece (opaque) wherever `piece` gives a colour. */
function photo(
  width: number,
  height: number,
  background: Colour,
  piece: (x: number, y: number) => Colour | null,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const colour = piece(x, y);
      rgba.set([...(colour ?? background), colour ? 255 : 0], (y * width + x) * 4);
    }
  }
  return rgba;
}

/** A centred block taking the middle half of the photo each way. */
function middle(width: number, height: number, colour: (x: number, y: number) => Colour) {
  return (x: number, y: number): Colour | null =>
    x >= width / 4 && x < (width * 3) / 4 && y >= height / 4 && y < (height * 3) / 4
      ? colour(x, y)
      : null;
}

/** A T-shirt outline (body and sleeves), turned clockwise by `degrees` about the centre. */
function shirt(width: number, height: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return (x: number, y: number): Colour | null => {
    const [dx, dy] = [x - width / 2, y - height / 2];
    // Undo the turn to test the upright outline.
    const across = dx * Math.cos(radians) + dy * Math.sin(radians);
    const down = -dx * Math.sin(radians) + dy * Math.cos(radians);
    const body = Math.abs(across) <= width * 0.2 && down >= -height * 0.3 && down <= height * 0.35;
    const sleeves =
      Math.abs(across) <= width * 0.4 && down >= -height * 0.3 && down <= -height * 0.1;
    return body || sleeves ? [90, 110, 160] : null;
  };
}

function linear(byte: number): number {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** Mean of one channel over the pixels the test picks. */
function meanOf(
  rgba: Uint8ClampedArray,
  width: number,
  channel: number,
  picks: (x: number, y: number) => boolean,
): number {
  let sum = 0;
  let count = 0;
  for (let index = 0; index < rgba.length / 4; index += 1) {
    if (!picks(index % width, Math.floor(index / width))) continue;
    sum += rgba[index * 4 + channel] ?? 0;
    count += 1;
  }
  return sum / count;
}

describe("Touch-up: the background", () => {
  it("reads a tinted white wall as the light to correct", () => {
    const wall: Colour = [240, 232, 218];
    const rgba = photo(
      80,
      60,
      wall,
      middle(80, 60, () => [128, 128, 128]),
    );
    const backdrop = measureBackdrop(rgba, 80, 60);
    const corrected = wall.map((byte, channel) => linear(byte) * (backdrop.gains[channel] ?? 0));
    expect(corrected[0]).toBeCloseTo(corrected[1] ?? 0, 9);
    expect(corrected[1]).toBeCloseTo(corrected[2] ?? 0, 9);
    const level = (linear(240) + linear(232) + linear(218)) / 3;
    expect(backdrop.exposure).toBeCloseTo(0.8 / level, 9);
  });

  it("leaves a coloured floor alone: it says nothing about the light", () => {
    const rgba = photo(
      80,
      60,
      [150, 96, 52],
      middle(80, 60, () => [128, 128, 128]),
    );
    expect(measureBackdrop(rgba, 80, 60)).toEqual(NEUTRAL_BACKDROP);
  });

  it("changes nothing when there's no background to read", () => {
    const rgba = photo(40, 30, [0, 0, 0], () => [200, 180, 160]);
    expect(measureBackdrop(rgba, 40, 30)).toEqual(NEUTRAL_BACKDROP);
  });
});

describe("Touch-up: the piece", () => {
  it("keeps the size and the mask", () => {
    const rgba = photo(
      64,
      48,
      [235, 232, 225],
      middle(64, 48, (x) => [60 + x, 90, 140]),
    );
    const result = touchUp(rgba, 64, 48, measureBackdrop(rgba, 64, 48));
    expect(result).toHaveLength(rgba.length);
    for (let index = 3; index < rgba.length; index += 4) {
      expect(result[index]).toBe(rgba[index]);
    }
  });

  it("leaves a piece too small to read as it is", () => {
    const rgba = photo(40, 40, [230, 230, 230], (x, y) => (x < 7 && y < 7 ? [10, 200, 30] : null));
    expect(Array.from(touchUp(rgba, 40, 40, NEUTRAL_BACKDROP))).toEqual(Array.from(rgba));
  });

  it("evens out a piece lit from one side", () => {
    const [width, height] = [96, 72];
    // About three times brighter on the left, in linear light.
    const light = (x: number): Colour => {
      const shade = 200 - Math.round(((x - 24) / 48) * 80);
      return [Math.round(shade * 0.55), Math.round(shade * 0.7), shade];
    };
    const rgba = photo(width, height, [236, 236, 236], middle(width, height, light));
    const result = touchUp(rgba, width, height, NEUTRAL_BACKDROP);
    const left = (x: number, y: number) => x >= 26 && x < 34 && y >= 20 && y < 52;
    const right = (x: number, y: number) => x >= 62 && x < 70 && y >= 20 && y < 52;
    const before = meanOf(rgba, width, 2, left) / meanOf(rgba, width, 2, right);
    const after = meanOf(result, width, 2, left) / meanOf(result, width, 2, right);
    expect(before).toBeGreaterThan(1.4);
    expect(after).toBeLessThan(1 + (before - 1) / 2);
  });

  it("evens out a colour cast drifting across a one-colour piece", () => {
    const [width, height] = [96, 72];
    // Blue-grey on the left, drifting pink to the right.
    const drift = (x: number): Colour => {
      const pink = Math.round(((x - 24) / 48) * 26);
      return [130 + pink, 140, 165 - pink];
    };
    const rgba = photo(width, height, [236, 236, 236], middle(width, height, drift));
    const result = touchUp(rgba, width, height, NEUTRAL_BACKDROP);
    const tint = (pixels: Uint8ClampedArray, picks: (x: number, y: number) => boolean) =>
      meanOf(pixels, width, 0, picks) - meanOf(pixels, width, 2, picks);
    const left = (x: number, y: number) => x >= 26 && x < 34 && y >= 20 && y < 52;
    const right = (x: number, y: number) => x >= 62 && x < 70 && y >= 20 && y < 52;
    const before = tint(rgba, right) - tint(rgba, left);
    const after = tint(result, right) - tint(result, left);
    expect(before).toBeGreaterThan(30);
    expect(Math.abs(after)).toBeLessThan(before / 2);
  });
});

describe("Touch-up: straightening", () => {
  const angleOf = (degrees: number) =>
    levelAngle(photo(160, 140, [235, 235, 235], shirt(160, 140, degrees)), 160, 140);

  it("leaves an upright piece upright", () => {
    expect(angleOf(0)).toBe(0);
  });

  it("turns a leaning piece back", () => {
    expect(Math.abs(angleOf(7) + 7)).toBeLessThanOrEqual(1);
    expect(Math.abs(angleOf(-4) - 4)).toBeLessThanOrEqual(1);
  });

  it("leaves a lopsided piece as shot", () => {
    const boot = (x: number, y: number): Colour | null =>
      (x >= 30 && x < 70 && y >= 20 && y < 120) || (x >= 30 && x < 140 && y >= 90 && y < 120)
        ? [80, 60, 40]
        : null;
    expect(levelAngle(photo(160, 140, [235, 235, 235], boot), 160, 140)).toBe(0);
  });

  it("knows when a piece runs off the photo", () => {
    const centred = photo(
      60,
      40,
      [235, 235, 235],
      middle(60, 40, () => [90, 90, 90]),
    );
    expect(runsOffPhoto(centred, 60, 40)).toBe(false);
    const cut = photo(60, 40, [235, 235, 235], (x, y) =>
      x < 20 && y > 10 && y < 30 ? [90, 90, 90] : null,
    );
    expect(runsOffPhoto(cut, 60, 40)).toBe(true);
  });
});

describe("Touch-up: cropping", () => {
  it("finds the piece's bounds and crops to them", () => {
    const rgba = photo(50, 40, [235, 235, 235], (x, y) =>
      x >= 10 && x < 30 && y >= 5 && y < 25 ? [x, y, 0] : null,
    );
    const bounds = opaqueBounds(rgba, 50, 40);
    expect(bounds).toEqual({ x: 10, y: 5, width: 20, height: 20 });
    if (!bounds) return;
    const crop = cropped(rgba, 50, 40, bounds);
    expect(crop).toHaveLength(20 * 20 * 4);
    expect(Array.from(crop.subarray(0, 4))).toEqual([10, 5, 0, 255]);
    expect(Array.from(crop.subarray(crop.length - 4))).toEqual([29, 24, 0, 255]);
  });

  it("ignores faint alpha and finds nothing in an empty picture", () => {
    const rgba = new Uint8ClampedArray(10 * 10 * 4);
    rgba[(5 * 10 + 5) * 4 + 3] = 12;
    expect(opaqueBounds(rgba, 10, 10)).toBeNull();
    rgba[(5 * 10 + 5) * 4 + 3] = 13;
    expect(opaqueBounds(rgba, 10, 10)).toEqual({ x: 5, y: 5, width: 1, height: 1 });
  });

  it("refuses a crop outside the picture", () => {
    const rgba = new Uint8ClampedArray(10 * 10 * 4);
    expect(() => cropped(rgba, 10, 10, { x: 5, y: 5, width: 6, height: 2 })).toThrow(RangeError);
  });
});
