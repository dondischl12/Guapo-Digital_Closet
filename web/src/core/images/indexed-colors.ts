// Reduces a cutout to at most 256 colours, for an indexed PNG about a tenth
// the size of the full-colour one. On real cutouts the difference doesn't
// show even at twice the size Guapo draws them.
//
// Median cut on a colour histogram picks the colours, a few rounds of
// k-means settle them where the pixels are, and Floyd–Steinberg dithering
// spreads what's left over so smooth shading doesn't band. Entry 0 is always
// fully transparent, so the empty space around a piece costs next to nothing.
//
// Ported from GuapoCore's IndexedColors.swift, step for step and in the same
// order, so both apps make the same bytes from the same pixels (see
// swift-parity.test.ts). Change one, change the other. Every sum that Swift
// keeps in an Int is a whole number here too, so it's exact in a double.
//
// Images are RGBA, 4 bytes a pixel, rows top to bottom, alpha *not* premultiplied.

/** An image as palette indices. */
export interface IndexedImage {
  /** RGBA, 4 bytes an entry; entry 0 is (0, 0, 0, 0). */
  readonly palette: Uint8Array;
  /** One palette index a pixel, rows top to bottom. */
  readonly indices: Uint8Array;
  readonly width: number;
  readonly height: number;
}

type Pixels = Uint8Array | Uint8ClampedArray;

/** Palette entries, the transparent one included. */
export const MAX_INDEXED_COLORS = 256;
/** Rounds of k-means after the median cut. */
const REFINEMENTS = 3;
/**
 * Share of each pixel's error passed on to its neighbours; a little under
 * all of it keeps flat areas from fizzing.
 */
const DITHER_STRENGTH = 0.85;
/** Alpha counts this much more than a colour channel (squared distance). */
const ALPHA_WEIGHT = 2.0;

/** Palette entries in an image, the transparent one included. */
export function indexedColorCount(image: IndexedImage): number {
  return Math.floor(image.palette.length / 4);
}

export function reduceToIndexedColors(rgba: Pixels, width: number, height: number): IndexedImage {
  const pixelCount = width * height;
  if (rgba.length !== pixelCount * 4) throw new RangeError("RGBA bytes don't match the size.");
  const bins = new Histogram(rgba);
  if (bins.count === 0) {
    return {
      palette: new Uint8Array([0, 0, 0, 0]),
      indices: new Uint8Array(pixelCount),
      width,
      height,
    };
  }
  const boxes = medianCut(bins, MAX_INDEXED_COLORS - 1);
  let centres = boxes.map((box) => bins.mean(box));
  for (let round = 0; round < REFINEMENTS; round += 1) {
    centres = refined(centres, bins);
  }
  const palette = new Uint8Array((centres.length + 1) * 4);
  centres.forEach((centre, index) => {
    for (let channel = 0; channel < 4; channel += 1) {
      palette[(index + 1) * 4 + channel] = Math.min(
        255,
        Math.max(0, Math.floor(at(centre, channel) + 0.5)),
      );
    }
  });
  const indices = dithered(rgba, width, height, palette);
  return { palette, indices, width, height };
}

// MARK: Histogram

/** Visible pixels grouped by colour, 5 bits a colour channel and 4 of alpha. */
class Histogram {
  readonly counts: number[] = [];
  /** Channel sums, 4 a bin. */
  readonly sums: number[] = [];
  /** Mean colour, 4 a bin. */
  readonly means: Float64Array;

  get count(): number {
    return this.counts.length;
  }

  constructor(rgba: Pixels) {
    const binOf = new Int32Array(1 << 19).fill(-1);
    for (let offset = 0; offset < rgba.length; offset += 4) {
      const alpha = byteAt(rgba, offset + 3);
      if (alpha <= 0) continue;
      const key =
        ((byteAt(rgba, offset) >> 3) << 14) |
        ((byteAt(rgba, offset + 1) >> 3) << 9) |
        ((byteAt(rgba, offset + 2) >> 3) << 4) |
        (alpha >> 4);
      let bin = binOf[key] ?? -1;
      if (bin < 0) {
        bin = this.counts.length;
        binOf[key] = bin;
        this.counts.push(0);
        this.sums.push(0, 0, 0, 0);
      }
      this.counts[bin] = at(this.counts, bin) + 1;
      for (let channel = 0; channel < 4; channel += 1) {
        this.sums[bin * 4 + channel] =
          at(this.sums, bin * 4 + channel) + byteAt(rgba, offset + channel);
      }
    }
    this.means = Float64Array.from(
      { length: this.counts.length * 4 },
      (_, index) => at(this.sums, index) / at(this.counts, Math.floor(index / 4)),
    );
  }

  /** The weighted mean colour of some bins. */
  mean(bins: readonly number[]): number[] {
    const total = [0, 0, 0, 0];
    let weight = 0;
    for (const bin of bins) {
      weight += at(this.counts, bin);
      for (let channel = 0; channel < 4; channel += 1) {
        total[channel] = at(total, channel) + at(this.sums, bin * 4 + channel);
      }
    }
    return total.map((sum) => sum / weight);
  }
}

// MARK: Median cut

class Box {
  readonly weight: number;
  /** Spread of the bins' means on each channel. */
  readonly ranges: readonly number[];
  readonly widestChannel: number;
  /** Splitting the heaviest, widest box first spends colours where they show. */
  readonly priority: number;

  constructor(
    readonly bins: readonly number[],
    histogram: Histogram,
  ) {
    this.weight = bins.reduce((sum, bin) => sum + at(histogram.counts, bin), 0);
    this.ranges = [0, 1, 2, 3].map((channel) => {
      let low = Number.POSITIVE_INFINITY;
      let high = Number.NEGATIVE_INFINITY;
      for (const bin of bins) {
        const value = at(histogram.means, bin * 4 + channel);
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      return high - low;
    });
    let widest = 0;
    for (let channel = 1; channel < 4; channel += 1) {
      if (at(this.ranges, channel) > at(this.ranges, widest)) widest = channel;
    }
    this.widestChannel = widest;
    const range = at(this.ranges, widest);
    this.priority = this.weight * range * range;
  }
}

/**
 * Splits the colours into up to `limit` boxes, each time halving (by pixel
 * count) the box that matters most along its widest channel.
 */
function medianCut(histogram: Histogram, limit: number): (readonly number[])[] {
  const boxes = [
    new Box(
      Array.from({ length: histogram.count }, (_, bin) => bin),
      histogram,
    ),
  ];
  while (boxes.length < limit) {
    let chosen = -1;
    let best = -1.0;
    boxes.forEach((box, index) => {
      if (box.bins.length > 1 && box.priority > best) {
        chosen = index;
        best = box.priority;
      }
    });
    if (chosen < 0) break;
    const [box] = boxes.splice(chosen, 1);
    if (!box) break;
    const channel = box.widestChannel;
    const means = histogram.means;
    const sorted = [...box.bins].sort((lhs, rhs) => {
      const left = at(means, lhs * 4 + channel);
      const right = at(means, rhs * 4 + channel);
      if (left === right) return lhs - rhs;
      return left < right ? -1 : 1;
    });
    const half = box.weight / 2;
    let running = 0;
    let cut = sorted.length - 1;
    for (let position = 0; position < sorted.length; position += 1) {
      running += at(histogram.counts, at(sorted, position));
      if (running >= half) {
        cut = position + 1;
        break;
      }
    }
    cut = Math.min(Math.max(cut, 1), sorted.length - 1);
    boxes.push(new Box(sorted.slice(0, cut), histogram));
    boxes.push(new Box(sorted.slice(cut), histogram));
  }
  return boxes.map((box) => box.bins);
}

// MARK: k-means

/**
 * One round: each bin joins its nearest centre, each centre moves to the
 * mean of its bins (an empty one stays put).
 */
function refined(centres: readonly (readonly number[])[], bins: Histogram): number[][] {
  const totals = new Array<number>(centres.length * 4).fill(0);
  const weights = new Array<number>(centres.length).fill(0);
  for (let bin = 0; bin < bins.count; bin += 1) {
    const closest = nearest(bins.means, bin * 4, centres);
    weights[closest] = at(weights, closest) + at(bins.counts, bin);
    for (let channel = 0; channel < 4; channel += 1) {
      totals[closest * 4 + channel] =
        at(totals, closest * 4 + channel) + at(bins.sums, bin * 4 + channel);
    }
  }
  return centres.map((centre, index) => {
    const weight = at(weights, index);
    if (weight <= 0) return [...centre];
    return [0, 1, 2, 3].map((channel) => at(totals, index * 4 + channel) / weight);
  });
}

function nearest(
  values: Float64Array,
  offset: number,
  centres: readonly (readonly number[])[],
): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  centres.forEach((centre, index) => {
    const distance = squaredDistance(
      at(values, offset),
      at(values, offset + 1),
      at(values, offset + 2),
      at(values, offset + 3),
      at(centre, 0),
      at(centre, 1),
      at(centre, 2),
      at(centre, 3),
    );
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

function squaredDistance(
  red: number,
  green: number,
  blue: number,
  alpha: number,
  otherRed: number,
  otherGreen: number,
  otherBlue: number,
  otherAlpha: number,
): number {
  const dRed = red - otherRed;
  const dGreen = green - otherGreen;
  const dBlue = blue - otherBlue;
  const dAlpha = alpha - otherAlpha;
  return dRed * dRed + dGreen * dGreen + dBlue * dBlue + ALPHA_WEIGHT * dAlpha * dAlpha;
}

// MARK: Dithering

/**
 * Palette indices with Floyd–Steinberg error diffusion on the colour (alpha
 * is matched, not dithered). Nearest entries are looked up per 6-bit colour
 * cell, for the cell's centre, and remembered.
 */
function dithered(rgba: Pixels, width: number, height: number, palette: Uint8Array): Uint8Array {
  const indices = new Uint8Array(width * height);
  const entries = Math.floor(palette.length / 4);
  const colours = Float64Array.from(palette);
  const lookup = new Int16Array(1 << 22).fill(-1);
  // The current row's carried error and the next row's, 3 a pixel, with a pixel of padding each side.
  let current = new Float64Array((width + 2) * 3);
  let next = new Float64Array((width + 2) * 3);
  const toRight = 7.0 / 16;
  const downLeft = 3.0 / 16;
  const down = 5.0 / 16;
  const downRight = 1.0 / 16;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = byteAt(rgba, offset + 3);
      if (alpha <= 0) continue;
      const carried = (x + 1) * 3;
      const red = Math.min(255, Math.max(0, byteAt(rgba, offset) + at(current, carried)));
      const green = Math.min(255, Math.max(0, byteAt(rgba, offset + 1) + at(current, carried + 1)));
      const blue = Math.min(255, Math.max(0, byteAt(rgba, offset + 2) + at(current, carried + 2)));
      // Each value is in 0...255, so truncating is Swift's Int(_:).
      const key =
        ((Math.trunc(red) >> 2) << 16) |
        ((Math.trunc(green) >> 2) << 10) |
        ((Math.trunc(blue) >> 2) << 4) |
        (alpha >> 4);
      let entry = lookup[key] ?? -1;
      if (entry < 0) {
        entry = nearestEntry(key, colours, entries);
        lookup[key] = entry;
      }
      indices[y * width + x] = entry;
      const values = [red, green, blue];
      for (let channel = 0; channel < 3; channel += 1) {
        const error = (at(values, channel) - at(colours, entry * 4 + channel)) * DITHER_STRENGTH;
        current[carried + 3 + channel] = at(current, carried + 3 + channel) + error * toRight;
        next[carried - 3 + channel] = at(next, carried - 3 + channel) + error * downLeft;
        next[carried + channel] = at(next, carried + channel) + error * down;
        next[carried + 3 + channel] = at(next, carried + 3 + channel) + error * downRight;
      }
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return indices;
}

/** The visible entry nearest a lookup cell's centre; ties go to the lower index. */
function nearestEntry(key: number, colours: Float64Array, entries: number): number {
  const red = ((key >> 16) & 63) * 4 + 1.5;
  const green = ((key >> 10) & 63) * 4 + 1.5;
  const blue = ((key >> 4) & 63) * 4 + 1.5;
  const alpha = (key & 15) * 16 + 7.5;
  let best = 1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let entry = 1; entry < entries; entry += 1) {
    const distance = squaredDistance(
      red,
      green,
      blue,
      alpha,
      at(colours, entry * 4),
      at(colours, entry * 4 + 1),
      at(colours, entry * 4 + 2),
      at(colours, entry * 4 + 3),
    );
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    }
  }
  return best;
}

// MARK: Helpers

function at(values: ArrayLike<number>, index: number): number {
  return values[index] ?? 0;
}

function byteAt(rgba: Pixels, index: number): number {
  return rgba[index] ?? 0;
}
