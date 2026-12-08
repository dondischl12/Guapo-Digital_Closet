// Shared pieces of the wire boundary: decoding with zod, ids, timestamps and base64.

import { z } from "zod";
import { parseCalendarDay } from "./calendar-day";
import type { CalendarDay, EpochMs } from "./calendar-day";

/** A UUID in the form Postgres prints (`uuid::text`): lowercase, with dashes. */
export type Uuid = string;

/** Thrown when JSON from the server or a cache doesn't have the expected shape. */
export class DecodingError extends Error {
  override readonly name = "DecodingError";

  constructor(
    readonly what: string,
    readonly detail: string,
  ) {
    super(`Couldn't read ${what}: ${detail}`);
  }
}

/** Parses `json` with `schema`, or throws a `DecodingError` naming `what`. */
export function decodeWith<S extends z.ZodType>(
  schema: S,
  json: unknown,
  what: string,
): z.output<S> {
  const result = schema.safeParse(json);
  if (!result.success) throw new DecodingError(what, z.prettifyError(result.error));
  return result.data;
}

/** True when `value` is one of `values`, narrowing it to their union. */
export function isOneOf<const T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `text` is a UUID in any letter case. */
export function isUuid(text: string): boolean {
  return UUID_PATTERN.test(text);
}

/** A UUID in any case, read as lowercase so ids compare equal however they arrived. */
export const uuidSchema = z
  .string()
  .regex(UUID_PATTERN, "Expected a UUID")
  .transform((text) => text.toLowerCase());

/**
 * A `date` column: "YYYY-MM-DD", or a longer timestamp whose first ten
 * characters are one (Swift's decoder reads `prefix(10)` too).
 */
export const calendarDaySchema = z.string().transform((raw, context): CalendarDay => {
  const day = parseCalendarDay(raw.slice(0, 10));
  if (day === null) {
    context.addIssue({ code: "custom", message: `Expected yyyy-MM-dd, got ${raw}` });
    return z.NEVER;
  }
  return day;
});

/** Known values from a string array, unknown ones dropped (a newer server vocabulary). */
export function lossyArraySchema<const T extends string>(values: readonly T[]) {
  return z
    .array(z.string())
    .nullish()
    .transform((raw) => (raw ?? []).filter((value): value is T => isOneOf(values, value)));
}

/** A known value or null; an unknown one reads as null rather than failing the row. */
export function lossyValueSchema<const T extends string>(values: readonly T[]) {
  return z
    .string()
    .nullish()
    .transform((raw): T | null => (isOneOf(values, raw) ? raw : null));
}

const TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(?:([Zz])|([+-])(\d{2}):?(\d{2})?)?$/;

/**
 * Reads an ISO 8601 / Postgres `timestamptz` ("2026-12-07T15:04:05.123456+00:00")
 * to epoch milliseconds, keeping sub-millisecond digits as a fraction. A time
 * with no offset is taken as UTC. Null when it isn't a timestamp.
 */
export function parseTimestamp(text: string): EpochMs | null {
  const match = TIMESTAMP_PATTERN.exec(text);
  if (match === null) return null;
  const [, y, mo, d, h, mi, s = "0", fraction = "", , sign, oh = "0", om = "0"] = match;
  const fields = [y, mo, d, h, mi].map(Number);
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = fields;
  const second = Number(s);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 60) {
    return null;
  }
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetMinutes = (Number(oh) * 60 + Number(om)) * (sign === "-" ? -1 : 1);
  const fractionMs = fraction === "" ? 0 : Number(fraction) * 1000;
  return utc + fractionMs - (sign === undefined ? 0 : offsetMinutes * 60_000);
}

/** An ISO 8601 timestamp, read to epoch milliseconds. */
export const timestampSchema = z.string().transform((raw, context): EpochMs => {
  const instant = parseTimestamp(raw);
  if (instant === null) {
    context.addIssue({ code: "custom", message: `Expected an ISO 8601 timestamp, got ${raw}` });
    return z.NEVER;
  }
  return instant;
});

/** An instant as PostgREST accepts it: "2026-12-07T15:04:05.000Z". */
export function formatTimestamp(instant: EpochMs): string {
  return new Date(instant).toISOString();
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Plain (not URL-safe) base64 with padding, as Swift's `base64EncodedString()`. */
export function base64Encode(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    const triple = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += BASE64_ALPHABET.charAt((triple >> 18) & 63);
    out += BASE64_ALPHABET.charAt((triple >> 12) & 63);
    out += b === undefined ? "=" : BASE64_ALPHABET.charAt((triple >> 6) & 63);
    out += c === undefined ? "=" : BASE64_ALPHABET.charAt(triple & 63);
  }
  return out;
}
