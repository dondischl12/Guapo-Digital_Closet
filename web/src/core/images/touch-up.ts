// The catalog touch-up: makes a cutout look like a product shot. Free and
// on-device: plain arithmetic on pixels, no model and no network.
//
// Ported from GuapoCore's TouchUp.swift, step for step and in the same
// order, so both apps make the same picture from the same pixels (see
// swift-parity.test.ts). Change one, change the other.
//
// Every image here is RGBA, 4 bytes a pixel, rows top to bottom, with the
// alpha *not* premultiplied. The alpha is the cutout's mask; the colour
// under it is the photo's, background included.

/** Colour and brightness corrections read off the photo's background. */
export interface Backdrop {
  /** Per-channel gains (red, green, blue) that turn the wall or sheet neutral. */
  readonly gains: readonly [number, number, number];
  /** Brightness gain that makes the background a clean, bright white. */
  readonly exposure: number;
}

export const NEUTRAL_BACKDROP: Backdrop = { gains: [1, 1, 1], exposure: 1 };

/** A pixel rectangle. */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

type Pixels = Uint8Array | Uint8ClampedArray;

const LUMA = [0.2126, 0.7152, 0.0722] as const;
/** A pixel counts as background below this mask value, and as the piece above the next. */
const BACKGROUND_BELOW = 0.05;
const PIECE_ABOVE = 0.5;
/** Pieces with fewer pixels than this are left as they are. */
const MIN_PIXELS = 64;
/** Medians and other statistics read at most about this many pixels. */
const SAMPLE_SIZE = 40_000;
/** A background whose brightest channel is more than this times its dimmest is coloured, not a tinted white. */
const MAX_BACKDROP_CAST = 1.35;
/** The background ends up at this linear brightness (about 92% in sRGB). */
const BACKDROP_TARGET = 0.8;
const MAX_TILT_DEGREES = 12;
const TILT_STEP_DEGREES = 0.5;
/** Straightening reads the mask at about this size. */
const TILT_SIDE = 192;
/** A piece less of a mirror image than this at its best angle isn't straightened. */
const MIN_SYMMETRY = 0.8;
/** Turning must improve the mirror match by at least this much. */
const MIN_TILT_GAIN = 0.003;
/** A piece covering more of a photo edge than this runs off the photo. */
const MAX_EDGE_SHARE = 0.02;

// MARK: Background

/**
 * Reads the white balance and exposure off the background: the photo's
 * pixels outside the mask. The brighter half of them is the wall or sheet in
 * the light. A coloured background (a wooden floor, a red couch) says
 * nothing about the light, so it changes nothing.
 */
export function measureBackdrop(rgba: Pixels, width: number, height: number): Backdrop {
  const count = width * height;
  checkSize(rgba, count);
  const means: number[] = [];
  let backgroundCount = 0;
  for (let index = 0; index < count; index += 1) {
    if (byteAt(rgba, index * 4 + 3) / 255 < BACKGROUND_BELOW) backgroundCount += 1;
  }
  if (backgroundCount < Math.max(MIN_PIXELS, Math.floor(count / 50))) return NEUTRAL_BACKDROP;

  const stride = Math.max(1, Math.floor(backgroundCount / SAMPLE_SIZE));
  let seen = 0;
  for (let index = 0; index < count; index += 1) {
    if (byteAt(rgba, index * 4 + 3) / 255 >= BACKGROUND_BELOW) continue;
    if (seen % stride === 0) means.push(pixelMean(rgba, index));
    seen += 1;
  }
  const median = medianOf(means);

  const sums = [0, 0, 0];
  let brightCount = 0;
  for (let index = 0; index < count; index += 1) {
    if (byteAt(rgba, index * 4 + 3) / 255 >= BACKGROUND_BELOW) continue;
    if (pixelMean(rgba, index) < median) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      sums[channel] = (sums[channel] ?? 0) + linear(rgba, index * 4 + channel);
    }
    brightCount += 1;
  }
  const reference = sums.map((sum) => sum / Math.max(brightCount, 1));
  const [red, green, blue] = [reference[0] ?? 0, reference[1] ?? 0, reference[2] ?? 0];
  const lowest = Math.min(red, green, blue);
  if (lowest <= 1e-4) return NEUTRAL_BACKDROP;
  const level = (red + green + blue) / 3;
  if (Math.max(red, green, blue) / lowest > MAX_BACKDROP_CAST) return NEUTRAL_BACKDROP;
  return {
    gains: [level / red, level / green, level / blue],
    exposure: level > 0.08 ? clamp(BACKDROP_TARGET / level, 0.8, 2.2) : 1,
  };
}

// MARK: Touch-up

/**
 * The touched-up picture, same size, alpha unchanged:
 * 1. white balance and exposure from the background;
 * 2. even light: the piece's brightness evened out across it;
 * 3. one-colour pieces only: a colour cast drifting across it evened out;
 * 4. wrinkles flattened: shading smoothed, but seams, buttons, the outline
 *    and the weave kept;
 * 5. a bright catalog tone curve, a light contrast and vibrance lift, and a
 *    touch of sharpening.
 * Each step is weighted by the mask, so the background changes only with
 * the global white balance and tone.
 */
export function touchUp(
  rgba: Pixels,
  width: number,
  height: number,
  backdrop: Backdrop,
): Uint8ClampedArray<ArrayBuffer> {
  const count = width * height;
  checkSize(rgba, count);
  const result = new Uint8ClampedArray(rgba);
  const alpha = new Float64Array(count);
  const inside = new Float64Array(count);
  const insideIndices: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const value = byteAt(rgba, index * 4 + 3) / 255;
    alpha[index] = value;
    if (value > PIECE_ABOVE) {
      inside[index] = 1;
      insideIndices.push(index);
    }
  }
  if (insideIndices.length < MIN_PIXELS) return result;
  const samples = subsample(insideIndices);
  const side = Math.max(width, height);

  // 1. Linear light, white-balanced and exposed.
  const red = new Float64Array(count);
  const green = new Float64Array(count);
  const blue = new Float64Array(count);
  const channels = [red, green, blue];
  for (const [channel, plane] of channels.entries()) {
    const gain = (backdrop.gains[channel] ?? 1) * backdrop.exposure;
    for (let index = 0; index < count; index += 1) {
      plane[index] = linear(rgba, index * 4 + channel) * gain;
    }
  }
  const oneTone = isOneTone(red, green, blue, samples);

  // 2. Even light.
  const brightness = luminance(red, green, blue);
  const local = localAverage(brightness, inside, side / 8, width, height);
  const median = medianAt(brightness, samples);
  const strength = oneTone ? 0.85 : 0.35;
  for (let index = 0; index < count; index += 1) {
    const ratio = median / Math.max(at(local, index), 1e-4);
    const factor = clamp(Math.pow(ratio, strength), 0.5, 2);
    scalePixel(channels, index, 1 + (factor - 1) * at(alpha, index));
  }

  // 3. Even colour, for one-colour pieces.
  if (oneTone) {
    const chroma = logChroma(red, green, blue);
    for (const [channel, plane] of chroma.entries()) {
      const localChroma = localAverage(plane, inside, side / 24, width, height);
      const medianChroma = medianAt(plane, samples);
      const target = channels[channel] ?? red;
      for (let index = 0; index < count; index += 1) {
        const drift = at(localChroma, index) - medianChroma;
        target[index] = at(target, index) * Math.exp(-drift * at(alpha, index));
      }
    }
  }

  // 4. Wrinkles: smooth the shading (log brightness) with an edge-keeping
  // filter, then put the fine weave back.
  const logBrightness = luminance(red, green, blue);
  for (let index = 0; index < count; index += 1) {
    logBrightness[index] = Math.log(Math.max(at(logBrightness, index), 1e-5));
  }
  const rough = guided(logBrightness, round(side / 40), 0.18 * 0.18, width, height);
  const smooth = guided(rough, round(side / 80), 0.12 * 0.12, width, height);
  const fine = blur(logBrightness, 1, width, height);
  const amount = oneTone ? 0.9 : 0.5;
  for (let index = 0; index < count; index += 1) {
    const current = at(logBrightness, index);
    const weave = current - at(fine, index);
    const target = at(smooth, index) + 0.35 * weave;
    const change = (target - current) * amount * at(alpha, index);
    scalePixel(channels, index, Math.exp(change));
  }

  // 5. Catalog tone: highlights rolled off, a little brighter, a light S;
  // then vibrance, dull colours lifted more than bright ones, on the piece only.
  for (let index = 0; index < count; index += 1) {
    const toneRed = catalogTone(at(red, index));
    const toneGreen = catalogTone(at(green, index));
    const toneBlue = catalogTone(at(blue, index));
    const grey = (toneRed + toneGreen + toneBlue) / 3;
    const saturation =
      Math.max(toneRed, toneGreen, toneBlue) - Math.min(toneRed, toneGreen, toneBlue);
    const lift = 1 + 0.45 * (1 - clamp(saturation * 2, 0, 1)) * at(alpha, index);
    red[index] = grey + (toneRed - grey) * lift;
    green[index] = grey + (toneGreen - grey) * lift;
    blue[index] = grey + (toneBlue - grey) * lift;
  }
  // Sharpen the piece a touch, skipping the faintest detail (noise).
  const shown = luminance(red, green, blue);
  const softened = blur(shown, 1, width, height);
  for (let index = 0; index < count; index += 1) {
    const detail = at(shown, index) - at(softened, index);
    const added = Math.abs(detail) > 1 / 255 ? 0.45 * detail * at(alpha, index) : 0;
    result[index * 4] = toByte(at(red, index) + added);
    result[index * 4 + 1] = toByte(at(green, index) + added);
    result[index * 4 + 2] = toByte(at(blue, index) + added);
  }
  return result;
}

/**
 * Whether the piece is one colour, mostly: its colours stay close together
 * and its brightness doesn't split into a light and a dark part. A white
 * shirt is; a striped or colour-blocked one isn't.
 */
function isOneTone(
  red: Float64Array,
  green: Float64Array,
  blue: Float64Array,
  samples: readonly number[],
): boolean {
  const logs: number[][] = [[], [], []];
  const brightness: number[] = [];
  for (const index of samples) {
    const values = [at(red, index), at(green, index), at(blue, index)];
    const logged = values.map((value) => Math.log(Math.max(value, 1e-5)));
    const mean = ((logged[0] ?? 0) + (logged[1] ?? 0) + (logged[2] ?? 0)) / 3;
    for (let channel = 0; channel < 3; channel += 1) {
      logs[channel]?.push((logged[channel] ?? 0) - mean);
    }
    const lum =
      LUMA[0] * (values[0] ?? 0) + LUMA[1] * (values[1] ?? 0) + LUMA[2] * (values[2] ?? 0);
    brightness.push(Math.log(Math.max(lum, 1e-5)));
  }
  const spread = Math.max(...logs.map(deviation));
  return spread < 0.12 && otsuSeparation(brightness) < 0.9;
}

/** Population standard deviation. */
function deviation(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / values.length;
  let squares = 0;
  for (const value of values) squares += (value - mean) * (value - mean);
  return Math.sqrt(squares / values.length);
}

/**
 * How far apart the two halves of the values sit, split where they separate
 * best (Otsu's method over 64 bins): the distance between their means.
 */
function otsuSeparation(values: readonly number[]): number {
  const bins = 64;
  let lowest = Infinity;
  let highest = -Infinity;
  for (const value of values) {
    lowest = Math.min(lowest, value);
    highest = Math.max(highest, value);
  }
  const range = highest - lowest;
  if (!(range > 1e-9)) return 0;
  const counts = new Float64Array(bins);
  const sums = new Float64Array(bins);
  for (const value of values) {
    const bin = Math.min(bins - 1, Math.floor(((value - lowest) / range) * bins));
    counts[bin] = at(counts, bin) + 1;
    sums[bin] = at(sums, bin) + value;
  }
  let total = 0;
  let totalSum = 0;
  for (let bin = 0; bin < bins; bin += 1) {
    total += at(counts, bin);
    totalSum += at(sums, bin);
  }
  let best = -1;
  let separation = 0;
  let lowCount = 0;
  let lowSum = 0;
  for (let split = 1; split < bins; split += 1) {
    lowCount += at(counts, split - 1);
    lowSum += at(sums, split - 1);
    const highCount = total - lowCount;
    if (lowCount === 0 || highCount === 0) continue;
    const gap = (totalSum - lowSum) / highCount - lowSum / lowCount;
    const score = lowCount * highCount * gap * gap;
    if (score > best) {
      best = score;
      separation = Math.abs(gap);
    }
  }
  return separation;
}

function logChroma(red: Float64Array, green: Float64Array, blue: Float64Array): Float64Array[] {
  const count = red.length;
  const planes = [new Float64Array(count), new Float64Array(count), new Float64Array(count)];
  const [chromaRed, chromaGreen, chromaBlue] = planes as [Float64Array, Float64Array, Float64Array];
  for (let index = 0; index < count; index += 1) {
    const logRed = Math.log(Math.max(at(red, index), 1e-5));
    const logGreen = Math.log(Math.max(at(green, index), 1e-5));
    const logBlue = Math.log(Math.max(at(blue, index), 1e-5));
    const mean = (logRed + logGreen + logBlue) / 3;
    chromaRed[index] = logRed - mean;
    chromaGreen[index] = logGreen - mean;
    chromaBlue[index] = logBlue - mean;
  }
  return planes;
}

// MARK: Straightening

/**
 * Degrees to turn the piece clockwise so it stands straight, or 0. Clothes
 * are near mirror images of themselves left to right: the angle (up to
 * about 12° either way) at which the mask best matches its own mirror image
 * is the one where the piece is upright. Scores are averaged with their
 * neighbours' so one lucky angle can't win. A piece that isn't symmetric at
 * any angle (a shoe from the side, a bag with its strap off to one side)
 * stays as shot.
 */
export function levelAngle(rgba: Pixels, width: number, height: number): number {
  checkSize(rgba, width * height);
  const shape = tiltMask(rgba, width, height);
  const steps = Math.round(MAX_TILT_DEGREES / TILT_STEP_DEGREES);
  const scores: number[] = [];
  for (let step = -steps; step <= steps; step += 1) {
    scores.push(symmetry(shape, step * TILT_STEP_DEGREES));
  }
  const smoothed = (step: number): number => {
    const index = step + steps;
    return ((scores[index - 1] ?? 0) + (scores[index] ?? 0) + (scores[index + 1] ?? 0)) / 3;
  };
  // From upright outwards, so a tie keeps the smaller turn.
  const level = smoothed(0);
  let best = level;
  let bestStep = 0;
  for (let step = 1; step < steps; step += 1) {
    for (const signed of [step, -step]) {
      const score = smoothed(signed);
      if (score > best) {
        best = score;
        bestStep = signed;
      }
    }
  }
  return best >= MIN_SYMMETRY && best - level >= MIN_TILT_GAIN ? bestStep * TILT_STEP_DEGREES : 0;
}

/**
 * Whether the piece runs off the photo: more than 2% of the pixels along
 * one of its edges are the piece. Straightening such a piece would tilt the
 * straight line where the photo cut it off, so it's left as shot.
 */
export function runsOffPhoto(rgba: Pixels, width: number, height: number): boolean {
  checkSize(rgba, width * height);
  const isPiece = (column: number, row: number): boolean =>
    byteAt(rgba, (row * width + column) * 4 + 3) > 127;
  const edges: [number, (step: number) => boolean][] = [
    [width, (step) => isPiece(step, 0)],
    [width, (step) => isPiece(step, height - 1)],
    [height, (step) => isPiece(0, step)],
    [height, (step) => isPiece(width - 1, step)],
  ];
  return edges.some(([length, onEdge]) => {
    let count = 0;
    for (let step = 0; step < length; step += 1) if (onEdge(step)) count += 1;
    return count > length * MAX_EDGE_SHARE;
  });
}

interface TiltMask {
  readonly on: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** The mask, on or off, at most TILT_SIDE pixels on its long side. */
function tiltMask(rgba: Pixels, width: number, height: number): TiltMask {
  const scale = Math.min(1, TILT_SIDE / Math.max(width, height, 1));
  const smallWidth = Math.max(1, round(width * scale));
  const smallHeight = Math.max(1, round(height * scale));
  const on = new Uint8Array(smallWidth * smallHeight);
  for (let row = 0; row < smallHeight; row += 1) {
    const sourceRow = Math.min(height - 1, Math.floor((row + 0.5) / scale));
    for (let column = 0; column < smallWidth; column += 1) {
      const sourceColumn = Math.min(width - 1, Math.floor((column + 0.5) / scale));
      const value = byteAt(rgba, (sourceRow * width + sourceColumn) * 4 + 3);
      on[row * smallWidth + column] = value > 127 ? 1 : 0;
    }
  }
  return { on, width: smallWidth, height: smallHeight };
}

/**
 * How much of the mask, turned clockwise by the angle, lands on itself when
 * mirrored about its own centre column: 1 is a perfect mirror image.
 */
function symmetry(shape: TiltMask, degrees: number): number {
  const side = Math.ceil(Math.sqrt(shape.width * shape.width + shape.height * shape.height));
  const turned = new Uint8Array(side * side);
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const center = (side - 1) / 2;
  const centerX = (shape.width - 1) / 2;
  const centerY = (shape.height - 1) / 2;
  let count = 0;
  let columnSum = 0;
  for (let row = 0; row < side; row += 1) {
    const dy = row - center;
    for (let column = 0; column < side; column += 1) {
      const dx = column - center;
      const sourceX = Math.floor(centerX + dx * cos + dy * sin + 0.5);
      const sourceY = Math.floor(centerY - dx * sin + dy * cos + 0.5);
      if (sourceX < 0 || sourceY < 0 || sourceX >= shape.width || sourceY >= shape.height) continue;
      if (shape.on[sourceY * shape.width + sourceX] !== 1) continue;
      turned[row * side + column] = 1;
      count += 1;
      columnSum += column;
    }
  }
  if (count === 0) return 0;
  const centroid = columnSum / count;
  let overlap = 0;
  for (let row = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1) {
      if (turned[row * side + column] !== 1) continue;
      const mirrored = Math.floor(2 * centroid - column + 0.5);
      if (mirrored < 0 || mirrored >= side) continue;
      if (turned[row * side + mirrored] === 1) overlap += 1;
    }
  }
  return overlap / count;
}

// MARK: Cropping

/** The smallest rectangle holding every pixel whose alpha is above the threshold, or null. */
export function opaqueBounds(
  rgba: Pixels,
  width: number,
  height: number,
  threshold = 12,
): PixelRect | null {
  checkSize(rgba, width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      if (byteAt(rgba, (row * width + column) * 4 + 3) <= threshold) continue;
      minX = Math.min(minX, column);
      maxX = Math.max(maxX, column);
      minY = Math.min(minY, row);
      maxY = Math.max(maxY, row);
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** The pixels inside the rectangle, which must lie within the image. */
export function cropped(
  rgba: Pixels,
  width: number,
  height: number,
  rect: PixelRect,
): Uint8ClampedArray<ArrayBuffer> {
  checkSize(rgba, width * height);
  const fits =
    Number.isInteger(rect.x) &&
    Number.isInteger(rect.y) &&
    Number.isInteger(rect.width) &&
    Number.isInteger(rect.height) &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x + rect.width <= width &&
    rect.y + rect.height <= height;
  if (!fits) throw new RangeError("The crop doesn't fit inside the image.");
  const result = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row += 1) {
    const start = ((rect.y + row) * width + rect.x) * 4;
    result.set(rgba.subarray(start, start + rect.width * 4), row * rect.width * 4);
  }
  return result;
}

// MARK: Filters

/**
 * Box average over a (2·radius + 1) window along rows, then along columns;
 * edges repeat. Both passes walk the pixels in memory order: the column
 * pass keeps one running sum per column.
 */
function box(values: Float64Array, radius: number, width: number, height: number): Float64Array {
  const span = 2 * radius + 1;
  const across = new Float64Array(values.length);
  for (let row = 0; row < height; row += 1) {
    const offset = row * width;
    let sum = 0;
    for (let step = -radius; step <= radius; step += 1) {
      sum += at(values, offset + clampIndex(step, width));
    }
    across[offset] = sum / span;
    for (let column = 1; column < width; column += 1) {
      const added = at(values, offset + Math.min(column + radius, width - 1));
      const dropped = at(values, offset + Math.max(column - radius - 1, 0));
      sum += added - dropped;
      across[offset + column] = sum / span;
    }
  }
  const result = new Float64Array(values.length);
  const sums = new Float64Array(width);
  for (let step = -radius; step <= radius; step += 1) {
    const offset = clampIndex(step, height) * width;
    for (let column = 0; column < width; column += 1) {
      sums[column] = at(sums, column) + at(across, offset + column);
    }
  }
  for (let column = 0; column < width; column += 1) result[column] = at(sums, column) / span;
  for (let row = 1; row < height; row += 1) {
    const addedRow = Math.min(row + radius, height - 1) * width;
    const droppedRow = Math.max(row - radius - 1, 0) * width;
    const offset = row * width;
    for (let column = 0; column < width; column += 1) {
      const sum =
        at(sums, column) + (at(across, addedRow + column) - at(across, droppedRow + column));
      sums[column] = sum;
      result[offset + column] = sum / span;
    }
  }
  return result;
}

/** A near-Gaussian blur: three box passes. */
function blur(values: Float64Array, sigma: number, width: number, height: number): Float64Array {
  const radius = Math.max(1, round(sigma * 0.9));
  let result = values;
  for (let pass = 0; pass < 3; pass += 1) result = box(result, radius, width, height);
  return result;
}

/**
 * The piece's own average nearby: a blur that reads only the weighted
 * pixels. Made for wide blurs, whose result changes slowly across the
 * picture, so it's worked out on a coarse grid of block averages and
 * spread back over the pixels smoothly (bilinear).
 */
function localAverage(
  values: Float64Array,
  weights: Float64Array,
  sigma: number,
  width: number,
  height: number,
): Float64Array {
  const factor = Math.max(1, Math.floor(sigma / 6));
  const gridWidth = Math.ceil(width / factor);
  const gridHeight = Math.ceil(height / factor);
  const cells = gridWidth * gridHeight;
  const weighted = new Float64Array(cells);
  const weight = new Float64Array(cells);
  const counts = new Float64Array(cells);
  for (let row = 0; row < height; row += 1) {
    const gridRow = Math.floor(row / factor) * gridWidth;
    for (let column = 0; column < width; column += 1) {
      const index = row * width + column;
      const cell = gridRow + Math.floor(column / factor);
      weighted[cell] = at(weighted, cell) + at(values, index) * at(weights, index);
      weight[cell] = at(weight, cell) + at(weights, index);
      counts[cell] = at(counts, cell) + 1;
    }
  }
  for (let cell = 0; cell < cells; cell += 1) {
    weighted[cell] = at(weighted, cell) / at(counts, cell);
    weight[cell] = at(weight, cell) / at(counts, cell);
  }
  const top = blur(weighted, sigma / factor, gridWidth, gridHeight);
  const bottom = blur(weight, sigma / factor, gridWidth, gridHeight);
  const ratio = new Float64Array(cells);
  for (let cell = 0; cell < cells; cell += 1) {
    ratio[cell] = at(top, cell) / Math.max(at(bottom, cell), 1e-4);
  }
  return upsampled(ratio, gridWidth, gridHeight, factor, width, height);
}

/** Bilinear upsampling of a coarse grid whose cells are factor × factor pixels. */
function upsampled(
  grid: Float64Array,
  gridWidth: number,
  gridHeight: number,
  factor: number,
  width: number,
  height: number,
): Float64Array {
  const result = new Float64Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const y = (row + 0.5) / factor - 0.5;
    const top = Math.floor(y);
    const down = y - top;
    const above = clampIndex(top, gridHeight) * gridWidth;
    const below = clampIndex(top + 1, gridHeight) * gridWidth;
    for (let column = 0; column < width; column += 1) {
      const x = (column + 0.5) / factor - 0.5;
      const left = Math.floor(x);
      const across = x - left;
      const leftCell = clampIndex(left, gridWidth);
      const rightCell = clampIndex(left + 1, gridWidth);
      const upper =
        at(grid, above + leftCell) * (1 - across) + at(grid, above + rightCell) * across;
      const lower =
        at(grid, below + leftCell) * (1 - across) + at(grid, below + rightCell) * across;
      result[row * width + column] = upper * (1 - down) + lower * down;
    }
  }
  return result;
}

/** He et al.'s guided filter, guided by the image itself: smooths, but keeps strong edges. */
function guided(
  values: Float64Array,
  radius: number,
  epsilon: number,
  width: number,
  height: number,
): Float64Array {
  const size = Math.max(1, radius);
  const mean = box(values, size, width, height);
  const squares = box(
    values.map((value) => value * value),
    size,
    width,
    height,
  );
  const slope = new Float64Array(values.length);
  const offset = new Float64Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    const average = at(mean, index);
    const variance = at(squares, index) - average * average;
    const gain = variance / (variance + epsilon);
    slope[index] = gain;
    offset[index] = average - gain * average;
  }
  const meanSlope = box(slope, size, width, height);
  const meanOffset = box(offset, size, width, height);
  return values.map((value, index) => at(meanSlope, index) * value + at(meanOffset, index));
}

// MARK: Helpers

/** sRGB byte → linear light. */
const LINEAR = Float64Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
});

function linear(rgba: Pixels, index: number): number {
  return at(LINEAR, byteAt(rgba, index));
}

function toSrgb(linear: number): number {
  const value = clamp(linear, 0, 1);
  return value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}

function toByte(value: number): number {
  return Math.floor(clamp(value, 0, 1) * 255 + 0.5);
}

function luminance(red: Float64Array, green: Float64Array, blue: Float64Array): Float64Array {
  const result = new Float64Array(red.length);
  for (let index = 0; index < red.length; index += 1) {
    result[index] =
      LUMA[0] * at(red, index) + LUMA[1] * at(green, index) + LUMA[2] * at(blue, index);
  }
  return result;
}

/** Linear light → the catalog look in sRGB: highlights rolled off, a little brighter, a light S. */
function catalogTone(value: number): number {
  const positive = Math.max(value, 0);
  const rolled = (positive / (1 + 0.3 * positive)) * 1.3;
  return clamp(0.5 + (toSrgb(rolled) - 0.5) * 1.08, 0, 1);
}

function scalePixel(channels: readonly Float64Array[], index: number, factor: number): void {
  for (const plane of channels) plane[index] = at(plane, index) * factor;
}

/** Mean of the pixel's three channels, in linear light. */
function pixelMean(rgba: Pixels, index: number): number {
  return (linear(rgba, index * 4) + linear(rgba, index * 4 + 1) + linear(rgba, index * 4 + 2)) / 3;
}

/** Every so-many-th index, to read about SAMPLE_SIZE of them. */
function subsample(indices: readonly number[]): number[] {
  const stride = Math.max(1, Math.floor(indices.length / SAMPLE_SIZE));
  return indices.filter((_, position) => position % stride === 0);
}

function medianAt(values: Float64Array, indices: readonly number[]): number {
  return medianOf(indices.map((index) => at(values, index)));
}

function medianOf(values: number[]): number {
  const sorted = values.sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

function clampIndex(index: number, count: number): number {
  return Math.min(Math.max(index, 0), count - 1);
}

/** Rounds halves up, as Swift's `(value + 0.5).rounded(.down)` does. */
function round(value: number): number {
  return Math.floor(value + 0.5);
}

function at(values: Float64Array, index: number): number {
  return values[index] ?? 0;
}

function byteAt(rgba: Pixels, index: number): number {
  return rgba[index] ?? 0;
}

function checkSize(rgba: Pixels, count: number): void {
  if (rgba.length !== count * 4) throw new RangeError("The pixels don't match the size.");
}
