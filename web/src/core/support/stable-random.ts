/**
 * Deterministic hashing and randomness, bit for bit the same as GuapoCore's
 * `StableHash` and `SeededGenerator`.
 *
 * Swift's `Hasher` is seeded per process launch, so `hashValue` changes every
 * run. Layout jitter and seeded shuffles must be stable across launches (a
 * look shouldn't rearrange itself on reopen), so they use these instead. The
 * 64-bit math runs on BigInt, masked back to 64 bits after every step, which
 * is what Swift's wrapping operators (`&*`, `&+`) do.
 */

const MASK64 = 0xffff_ffff_ffff_ffffn;
const FNV_OFFSET = 0xcbf2_9ce4_8422_2325n;
const FNV_PRIME = 0x0000_0100_0000_01b3n;
const GOLDEN_GAMMA = 0x9e37_79b9_7f4a_7c15n;

/** 64-bit FNV-1a over UTF-8 bytes. */
export function fnv1a(text: string): bigint {
  let hash = FNV_OFFSET;
  for (const byte of utf8(text)) {
    hash ^= BigInt(byte);
    hash = (hash * FNV_PRIME) & MASK64;
  }
  return hash;
}

/** Order-independent combination of several ids (UUIDs hash in lowercase). */
export function combinedHash(ids: Iterable<string>): bigint {
  const hashes = Array.from(ids, (id) => fnv1a(id.toLowerCase())).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  let partial = GOLDEN_GAMMA;
  for (const next of hashes) partial = ((partial ^ next) * FNV_PRIME) & MASK64;
  return partial;
}

/**
 * A source of uniformly random unsigned 64-bit integers, like Swift's
 * `RandomNumberGenerator`. Everything that rolls dice in the domain takes
 * one, so a seeded generator replays the same choices.
 */
export interface RandomNumberGenerator {
  /** The next value, in 0 ..< 2^64. */
  next(): bigint;
}

/** SplitMix64: tiny, fast, good-enough PRNG with an explicit seed. */
export class SeededGenerator implements RandomNumberGenerator {
  #state: bigint;

  /** `seed` is taken modulo 2^64; a number must be an integer. */
  constructor(seed: bigint | number) {
    this.#state = BigInt.asUintN(64, BigInt(seed));
  }

  next(): bigint {
    this.#state = (this.#state + GOLDEN_GAMMA) & MASK64;
    let z = this.#state;
    z = ((z ^ (z >> 30n)) * 0xbf58_476d_1ce4_e5b9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94d0_49bb_1331_11ebn) & MASK64;
    return z ^ (z >> 31n);
  }
}

/**
 * A uniform integer in 0 ..< `upperBound`, as Swift's
 * `RandomNumberGenerator.next(upperBound:)` draws it (Lemire's nearly
 * divisionless method), so it consumes the same values from the generator.
 */
export function randomBelow(generator: RandomNumberGenerator, upperBound: bigint): bigint {
  if (upperBound <= 0n || upperBound > MASK64) throw new RangeError("upperBound out of range");
  let product = generator.next() * upperBound;
  if ((product & MASK64) < upperBound) {
    const threshold = (MASK64 + 1n - upperBound) % upperBound;
    while ((product & MASK64) < threshold) product = generator.next() * upperBound;
  }
  return product >> 64n;
}

const SIGNIFICAND_COUNT = 53n;
const MAX_SIGNIFICAND = 1n << SIGNIFICAND_COUNT;
/** `Double.ulpOfOne / 2`. */
const HALF_ULP_OF_ONE = 2 ** -53;

/**
 * A uniform double in `lower ..< upper`: Swift's `Double.random(in: a..<b, using:)`.
 */
export function randomDouble(
  generator: RandomNumberGenerator,
  lower: number,
  upper: number,
): number {
  if (!(lower < upper)) throw new RangeError("Can't get random value with an empty range");
  const delta = upper - lower;
  if (!Number.isFinite(delta)) throw new RangeError("No uniform distribution on an infinite range");
  for (;;) {
    const significand = generator.next() & (MAX_SIGNIFICAND - 1n);
    const value = delta * (Number(significand) * HALF_ULP_OF_ONE) + lower;
    if (value !== upper) return value;
  }
}

/**
 * A uniform double in `lower ... upper`: Swift's `Double.random(in: a...b, using:)`.
 */
export function randomDoubleClosed(
  generator: RandomNumberGenerator,
  lower: number,
  upper: number,
): number {
  if (!(lower <= upper)) throw new RangeError("Can't get random value with an empty range");
  const delta = upper - lower;
  if (!Number.isFinite(delta)) throw new RangeError("No uniform distribution on an infinite range");
  const significand = randomBelow(generator, MAX_SIGNIFICAND + 1n);
  if (significand === MAX_SIGNIFICAND) return upper;
  return delta * (Number(significand) * HALF_ULP_OF_ONE) + lower;
}

/** UTF-8 bytes of `text`; a lone surrogate becomes U+FFFD, as Swift strings can't hold one. */
function* utf8(text: string): Generator<number> {
  for (const char of text) {
    let point = char.codePointAt(0) ?? 0xfffd;
    if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
    if (point < 0x80) {
      yield point;
    } else if (point < 0x800) {
      yield 0xc0 | (point >> 6);
      yield 0x80 | (point & 0x3f);
    } else if (point < 0x10000) {
      yield 0xe0 | (point >> 12);
      yield 0x80 | ((point >> 6) & 0x3f);
      yield 0x80 | (point & 0x3f);
    } else {
      yield 0xf0 | (point >> 18);
      yield 0x80 | ((point >> 12) & 0x3f);
      yield 0x80 | ((point >> 6) & 0x3f);
      yield 0x80 | (point & 0x3f);
    }
  }
}
