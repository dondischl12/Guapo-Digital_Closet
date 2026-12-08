// Small string helpers that reproduce Foundation behavior the domain relies on.

/**
 * Swift's `.whitespacesAndNewlines`: every Unicode separator (Zs, Zl, Zp),
 * tab, the C0 line breaks and NEL. JavaScript's `trim()` differs at the edges
 * (it strips U+FEFF and keeps U+0085), so the domain trims with this instead.
 */
const EDGE_WHITESPACE = /^[\p{Z}\t\n\v\f\r\u0085]+|[\p{Z}\t\n\v\f\r\u0085]+$/gu;

/** Trims whitespace and newlines from both ends, as Swift's `trimmingCharacters(in: .whitespacesAndNewlines)`. */
export function trimmed(text: string): string {
  return text.replace(EDGE_WHITESPACE, "");
}

/** `null` for an empty string, so a blank text field clears its column. */
export function nullIfEmpty(text: string): string | null {
  return text === "" ? null : text;
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

/**
 * The first `limit` characters of `text`, never splitting a character.
 *
 * Swift's `prefix(n)` counts grapheme clusters, while the Edge Functions' zod
 * limits count UTF-16 code units and Postgres's `char_length` counts code
 * points. Cutting whole graphemes to at most `limit` UTF-16 units satisfies
 * all three; for plain text it is exactly Swift's `prefix`.
 */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let end = 0;
  for (const { segment } of graphemes.segment(text)) {
    if (end + segment.length > limit) break;
    end += segment.length;
  }
  return text.slice(0, end);
}

/** User-perceived characters (grapheme clusters), what Swift's `String.count` counts. */
export function characterCount(text: string): number {
  return Array.from(graphemes.segment(text)).length;
}

/** Unicode code points, the unit Postgres's `char_length` counts. */
export function codePointCount(text: string): number {
  // Each surrogate pair is one code point in two UTF-16 units.
  return text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);
}

/**
 * Finder-style ordering, standing in for Foundation's
 * `localizedStandardCompare`: case-insensitive, numbers compared by value
 * ("Tee 2" before "Tee 10"), in the runtime's locale. Like
 * `.forcedOrdering`, only identical strings compare equal.
 */
export function localizedStandardCompare(a: string, b: string): -1 | 0 | 1 {
  if (a === b) return 0;
  const byBase = baseCollator.compare(a, b);
  if (byBase !== 0) return byBase < 0 ? -1 : 1;
  const byVariant = variantCollator.compare(a, b);
  if (byVariant !== 0) return byVariant < 0 ? -1 : 1;
  return a < b ? -1 : 1;
}

const baseCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const variantCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "variant" });

/** Plain code-unit order, for the places Swift compares strings with `<`. */
export function compareStrings(a: string, b: string): -1 | 0 | 1 {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Case-, diacritic- and width-insensitive form for search, like Foundation's
 * `folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)`.
 */
export function folded(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Mn}/gu, "");
}

/** Escapes a literal for use inside a `u`-flag regular expression. */
export function escapeRegExp(literal: string): string {
  return literal.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

/** "#RRGGBB"-style hex for a 24-bit value. */
export function hex6(value: number): string {
  return `#${value.toString(16).toUpperCase().padStart(6, "0")}`;
}

/**
 * C's `printf("%.2f")`, which Swift's `String(format:)` uses: rounds the
 * exact binary value, ties to even, and keeps the sign of negative zero.
 * `Number.prototype.toFixed` rounds ties away from zero instead.
 */
export function formatFixed2(value: number): string {
  if (Object.is(value, -0)) return "-0.00";
  const scaled = value * 100;
  // A tie at the third decimal is only possible when value * 8 is an odd integer.
  if (Number.isInteger(value * 8) && !Number.isInteger(value * 4)) {
    const floor = Math.floor(scaled);
    const even = floor % 2 === 0 ? floor : floor + 1;
    const text = (Math.abs(even) / 100).toFixed(2);
    return even < 0 || (even === 0 && value < 0) ? `-${text}` : text;
  }
  return value.toFixed(2);
}

/** Swift's `Double.rounded()`: to the nearest integer, ties away from zero. */
export function roundHalfAwayFromZero(value: number): number {
  const magnitude = Math.round(Math.abs(value));
  // Math.round rounds 0.5 up, which for a magnitude is away from zero.
  return value < 0 ? -magnitude : magnitude;
}
