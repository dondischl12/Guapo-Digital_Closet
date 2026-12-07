/**
 * The model's side of fit-check: the JSON Schema it answers in, and reading
 * that answer into the contract's shape (docs/STYLIST_API.md).
 *
 * Gemini locates things best in its native convention, a point as [y, x] in
 * integers 0–1000 from the image's top-left (ai.google.dev/gemini-api/docs/
 * robotics-spatial), so that's what it's asked for; the app gets x and y in
 * 0–1, clamped.
 */
import { z } from "zod";
import { parseModelJson } from "../_shared/llm/json.ts";
import type { Outcome } from "../_shared/model-handler.ts";
import { orNull, tidy, tidyWithin } from "../_shared/stylist.ts";

export const POINTS_MAX = 5;
export const HEADLINE_MAX = 80;
export const TITLE_MAX = 60;
export const DETAIL_MAX = 200;
export const FIX_MAX = 160;
export const FIT_NOTES_MAX = 3;
export const NOTE_MAX = 120;

const VERDICTS = ["works", "adjust", "skip"] as const;
/** The model's extra verdict for a photo with no outfit in it; the app gets a 422 instead. */
const NOT_AN_OUTFIT = "not_an_outfit";

export type Verdict = (typeof VERDICTS)[number];

export interface Point {
  readonly x: number;
  readonly y: number;
  readonly kind: "issue" | "works";
  readonly title: string;
  readonly detail: string;
  readonly fix: string | null;
  readonly ref: string | null;
}

export interface FitNote {
  readonly ref: string | null;
  readonly note: string;
}

export type FitCheckAnswer =
  | { readonly kind: "not_an_outfit" }
  | {
    readonly kind: "checked";
    readonly verdict: Verdict;
    readonly headline: string;
    readonly points: Point[];
    readonly fit_notes: FitNote[];
    /** What was dropped or corrected, for the log ("point 3: an issue without a fix"). */
    readonly adjustments: string[];
  };

/** What the answer is read against. */
export interface FitCheckContext {
  /** Refs of the pieces the app listed. */
  readonly refs: ReadonlySet<string>;
  /** Fit notes the owner already has (on the pieces and the profile), lowercased. */
  readonly knownNotes: ReadonlySet<string>;
}

/** 0–1000 to 0–1, clamped, to three decimals. */
export function toUnit(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value / 1000)) * 1000) / 1000;
}

/** A ref from the listed pieces, or null; with no pieces listed, null is the only choice. */
function refSchema(refs: readonly string[]): Record<string, unknown> {
  return refs.length === 0 ? { type: "null" } : orNull({ type: "string", enum: [...refs] });
}

export function fitCheckJsonSchema(refs: readonly string[]): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      verdict: { type: "string", enum: [...VERDICTS, NOT_AN_OUTFIT] },
      headline: { type: "string", description: "The verdict in plain words, under 70 characters." },
      points: {
        type: "array",
        maxItems: POINTS_MAX,
        items: {
          type: "object",
          properties: {
            point: {
              type: "array",
              description: "[y, x] on the garment, integers 0-1000 from the photo's top-left.",
              items: { type: "integer", minimum: 0, maximum: 1000 },
              minItems: 2,
              maxItems: 2,
            },
            kind: { type: "string", enum: ["issue", "works"] },
            title: { type: "string" },
            detail: { type: "string" },
            fix: { ...orNull({ type: "string" }), description: "issue: one action. works: null." },
            ref: refSchema(refs),
          },
          required: ["point", "kind", "title", "detail", "fix", "ref"],
          additionalProperties: false,
        },
      },
      fit_notes: {
        type: "array",
        maxItems: FIT_NOTES_MAX,
        items: {
          type: "object",
          properties: { ref: refSchema(refs), note: { type: "string" } },
          required: ["ref", "note"],
          additionalProperties: false,
        },
      },
    },
    required: ["verdict", "headline", "points", "fit_notes"],
    additionalProperties: false,
  };
}

const AnswerShape = z.object({
  verdict: z.enum([...VERDICTS, NOT_AN_OUTFIT]),
  headline: z.unknown(),
  points: z.array(z.unknown()),
  fit_notes: z.array(z.unknown()).optional(),
});

const PointShape = z.object({
  point: z.array(z.number()).length(2),
  kind: z.enum(["issue", "works"]),
  title: z.unknown(),
  detail: z.unknown(),
  fix: z.unknown().optional(),
  ref: z.unknown().optional(),
});

const FitNoteShape = z.object({ ref: z.unknown().optional(), note: z.unknown() });

type Read<T> = { readonly ok: true; readonly value: T } | {
  readonly ok: false;
  readonly reason: string;
};

/** One point: a broken one is dropped; a works point's fix and an unknown ref are cleared. */
function readPoint(
  raw: unknown,
  context: FitCheckContext,
  adjustments: string[],
  label: string,
): Read<Point> {
  const shape = PointShape.safeParse(raw);
  if (!shape.success) {
    return { ok: false, reason: "it isn't {point: [y, x], kind, title, detail, fix, ref}" };
  }
  const { point, kind } = shape.data;

  const title = tidyWithin(shape.data.title, TITLE_MAX);
  if (title === null) {
    return { ok: false, reason: `its title is empty or over ${TITLE_MAX} characters` };
  }
  const detail = tidyWithin(shape.data.detail, DETAIL_MAX);
  if (detail === null) {
    return { ok: false, reason: `its detail is empty or over ${DETAIL_MAX} characters` };
  }

  let fix: string | null = null;
  if (kind === "issue") {
    fix = tidyWithin(shape.data.fix, FIX_MAX);
    if (fix === null) {
      return { ok: false, reason: `an issue needs a fix of 1-${FIX_MAX} characters` };
    }
  } else if (shape.data.fix !== null && shape.data.fix !== undefined) {
    adjustments.push(`${label}: cleared a works point's fix`);
  }

  let ref: string | null = null;
  if (typeof shape.data.ref === "string") {
    if (context.refs.has(shape.data.ref)) ref = shape.data.ref;
    else adjustments.push(`${label}: cleared ${shape.data.ref}, not a listed piece`);
  }

  const [y, x] = point as [number, number];
  return { ok: true, value: { x: toUnit(x), y: toUnit(y), kind, title, detail, fix, ref } };
}

/**
 * Reads the model's text. Points and notes that break the contract are
 * dropped one by one; the answer is unusable (corrective retry) only when the
 * verdict, the headline or every point is.
 */
export function parseFitCheckAnswer(
  text: string,
  context: FitCheckContext,
): Outcome<FitCheckAnswer> {
  const json = parseModelJson(text);
  if (!json.ok) return json;
  const shape = AnswerShape.safeParse(json.value);
  if (!shape.success) {
    const issues = shape.error.issues
      .slice(0, 4)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, reason: `Output did not match the schema: ${issues}.` };
  }
  const answer = shape.data;
  if (answer.verdict === NOT_AN_OUTFIT) return { ok: true, value: { kind: "not_an_outfit" } };

  const headline = tidyWithin(answer.headline, HEADLINE_MAX);
  if (headline === null) {
    return {
      ok: false,
      reason: `The headline is empty or longer than ${HEADLINE_MAX} characters.`,
    };
  }

  const adjustments: string[] = [];
  const points: Point[] = [];
  for (const [index, raw] of answer.points.entries()) {
    if (points.length === POINTS_MAX) break;
    const label = `point ${index + 1}`;
    const read = readPoint(raw, context, adjustments, label);
    if (read.ok) points.push(read.value);
    else adjustments.push(`${label}: dropped, ${read.reason}`);
  }
  if (points.length === 0) {
    return {
      ok: false,
      reason: answer.points.length === 0
        ? "The answer had no points; an outfit needs 1 to 5."
        : `No point was usable. ${adjustments.join("; ")}.`,
    };
  }

  return {
    ok: true,
    value: {
      kind: "checked",
      verdict: answer.verdict,
      headline,
      points,
      fit_notes: fitNotes(answer.fit_notes ?? [], context, adjustments),
      adjustments,
    },
  };
}

/** Notes worth keeping: well-formed, about a listed piece (or the profile), and new. */
function fitNotes(raw: unknown[], context: FitCheckContext, adjustments: string[]): FitNote[] {
  const notes: FitNote[] = [];
  const seen = new Set(context.knownNotes);
  for (const [index, entry] of raw.entries()) {
    if (notes.length === FIT_NOTES_MAX) break;
    const label = `fit note ${index + 1}`;
    const shape = FitNoteShape.safeParse(entry);
    const note = shape.success ? tidyWithin(shape.data.note, NOTE_MAX) : null;
    if (!shape.success || note === null) {
      adjustments.push(`${label}: dropped, empty or over ${NOTE_MAX} characters`);
      continue;
    }
    const ref = shape.data.ref ?? null;
    // A note about an unlisted piece has nowhere true to go: not on a piece, not on the profile.
    if (ref !== null && !(typeof ref === "string" && context.refs.has(ref))) {
      adjustments.push(`${label}: dropped, ${String(ref)} is not a listed piece`);
      continue;
    }
    const key = note.toLowerCase();
    if (seen.has(key)) {
      adjustments.push(`${label}: dropped, already noted`);
      continue;
    }
    seen.add(key);
    notes.push({ ref, note });
  }
  return notes;
}

/** The owner's existing notes, as fitNotes compares them. */
export function knownNotes(texts: readonly (string | null)[]): Set<string> {
  return new Set(
    texts.filter((text): text is string => text !== null).map((text) => tidy(text).toLowerCase())
      .filter(Boolean),
  );
}
