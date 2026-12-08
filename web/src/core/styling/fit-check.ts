// The mirror-photo fit check: wire types for the `fit-check` Edge Function
// (docs/STYLIST_API.md), the result the app shows, and the row it saves.
// The photo itself is never stored.

import { z } from "zod";
import type { Item } from "../models/item";
import type { FitProfile } from "../models/records";
import { clip, trimmed } from "../support/text";
import { decodeWith } from "../support/wire";
import type { Uuid } from "../support/wire";
import type { Occasion } from "./occasion";
import type {
  CandidateJson,
  CandidateWire,
  ImageJson,
  ImageWire,
  ProfileJson,
  ProfileWire,
} from "./style-wire";
import {
  candidateWire,
  encodeCandidateWire,
  encodeImageWire,
  encodeProfileWire,
  imageWire,
  profileWire,
} from "./style-wire";

export const FIT_VERDICTS = ["works", "adjust", "skip"] as const;
export type FitVerdict = (typeof FIT_VERDICTS)[number];

export function fitVerdictLabel(verdict: FitVerdict): string {
  switch (verdict) {
    case "works":
      return "Works";
    case "adjust":
      return "Small fix";
    case "skip":
      return "Rethink it";
  }
}

export const FIT_POINT_KINDS = ["issue", "works"] as const;
export type FitPointKind = (typeof FIT_POINT_KINDS)[number];

/** One numbered pin on the photo. */
export interface FitPoint {
  /** 1-based, the number drawn on the pin. */
  readonly number: number;
  /** 0–1 from the photo's top-left corner. */
  readonly x: number;
  readonly y: number;
  readonly kind: FitPointKind;
  readonly title: string;
  readonly detail: string;
  /** What to change. Only issues have one. */
  readonly fix: string | null;
  /** The piece it's about, when it's about one. */
  readonly itemId: Uuid | null;
}

/** A pin clamped onto the photo (a non-finite coordinate goes to the middle); only an issue keeps its fix. */
export function makeFitPoint(point: FitPoint): FitPoint {
  const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.5));
  return {
    ...point,
    x: clamp(point.x),
    y: clamp(point.y),
    fix: point.kind === "issue" ? point.fix : null,
  };
}

export interface FitPointJson {
  readonly number: number;
  readonly x: number;
  readonly y: number;
  readonly kind: FitPointKind;
  readonly title: string;
  readonly detail: string;
  readonly fix: string | null;
  readonly item_id: Uuid | null;
}

export function encodeFitPoint(point: FitPoint): FitPointJson {
  return {
    number: point.number,
    x: point.x,
    y: point.y,
    kind: point.kind,
    title: point.title,
    detail: point.detail,
    fix: point.fix,
    item_id: point.itemId?.toLowerCase() ?? null,
  };
}

/** A note the check thinks is worth keeping, on a piece or on your profile. */
export interface FitNoteSuggestion {
  /** null means it belongs on your fit profile. */
  readonly itemId: Uuid | null;
  readonly note: string;
}

/** A stable list key for a suggestion. */
export function fitNoteSuggestionId(suggestion: FitNoteSuggestion): string {
  return (suggestion.itemId ?? "profile") + suggestion.note;
}

/** What the fit check screen shows. */
export interface FitCheckResult {
  readonly verdict: FitVerdict;
  readonly headline: string;
  readonly points: readonly FitPoint[];
  readonly notes: readonly FitNoteSuggestion[];
  readonly occasion: Occasion | null;
  readonly itemIds: readonly Uuid[];
}

export function fitCheckIssues(result: FitCheckResult): FitPoint[] {
  return result.points.filter((point) => point.kind === "issue");
}

// MARK: - Wire

export const FIT_CHECK_MAX_PIECES = 8;

export interface FitCheckRequest {
  readonly image: ImageWire;
  readonly pieces: readonly CandidateWire[];
  readonly profile: ProfileWire;
  readonly occasion: Occasion | null;
  /** Ref → piece, to read the answer. Not sent. */
  readonly refs: ReadonlyMap<string, Uuid>;
}

export interface FitCheckRequestJson {
  readonly image: ImageJson;
  readonly pieces: readonly CandidateJson[];
  readonly profile: ProfileJson;
  readonly occasion: Occasion | null;
}

export interface FitCheckRequestInit {
  /** The mirror photo as upright JPEG bytes. */
  readonly photo: Uint8Array;
  /** What you say you're wearing; the first eight are sent. */
  readonly pieces: readonly Item[];
  /** Days since each piece was worn; 0 when omitted. */
  readonly idleDays?: (item: Item) => number;
  readonly profile: FitProfile;
  readonly occasion: Occasion | null;
}

export function makeFitCheckRequest(init: FitCheckRequestInit): FitCheckRequest {
  const idleDays = init.idleDays ?? (() => 0);
  const refs = new Map<string, Uuid>();
  const pieces = init.pieces.slice(0, FIT_CHECK_MAX_PIECES).map((item, index) => {
    const ref = `c${index + 1}`;
    refs.set(ref, item.id);
    return candidateWire(ref, item, idleDays(item));
  });
  return {
    image: imageWire(init.photo),
    pieces,
    profile: profileWire(init.profile),
    occasion: init.occasion,
    refs,
  };
}

export function encodeFitCheckRequest(request: FitCheckRequest): FitCheckRequestJson {
  return {
    image: encodeImageWire(request.image),
    pieces: request.pieces.map(encodeCandidateWire),
    profile: encodeProfileWire(request.profile),
    occasion: request.occasion,
  };
}

export interface FitCheckResponsePoint {
  readonly x: number;
  readonly y: number;
  readonly kind: FitPointKind;
  readonly title: string;
  readonly detail: string;
  readonly fix: string | null;
  readonly ref: string | null;
}

export interface FitCheckResponseNote {
  readonly ref: string | null;
  readonly note: string;
}

export interface FitCheckResponse {
  readonly verdict: FitVerdict;
  readonly headline: string;
  readonly points: readonly FitCheckResponsePoint[];
  readonly fitNotes: readonly FitCheckResponseNote[];
  readonly model: string | null;
}

const fitCheckResponseSchema = z.object({
  verdict: z.enum(FIT_VERDICTS),
  headline: z.string(),
  points: z.array(
    z.object({
      x: z.number(),
      y: z.number(),
      kind: z.enum(FIT_POINT_KINDS),
      title: z.string(),
      detail: z.string(),
      fix: z.string().nullish(),
      ref: z.string().nullish(),
    }),
  ),
  fit_notes: z.array(z.object({ ref: z.string().nullish(), note: z.string() })).nullish(),
  model: z.string().nullish(),
});

export function decodeFitCheckResponse(json: unknown): FitCheckResponse {
  const body = decodeWith(fitCheckResponseSchema, json, "the fit check");
  return {
    verdict: body.verdict,
    headline: body.headline,
    points: body.points.map((point) => ({
      x: point.x,
      y: point.y,
      kind: point.kind,
      title: point.title,
      detail: point.detail,
      fix: point.fix ?? null,
      ref: point.ref ?? null,
    })),
    fitNotes: (body.fit_notes ?? []).map((note) => ({ ref: note.ref ?? null, note: note.note })),
    model: body.model ?? null,
  };
}

function cleaned(text: string, limit: number): string {
  return clip(trimmed(text), limit);
}

/**
 * The answer with refs mapped back to pieces. Points and notes that don't
 * make sense are dropped rather than failing the whole check.
 */
export function fitCheckResult(
  request: FitCheckRequest,
  response: FitCheckResponse,
): FitCheckResult {
  const readable = response.points.filter(
    (point) => cleaned(point.title, 60) !== "" && cleaned(point.detail, 200) !== "",
  );
  // Numbered after the drops so pins always read 1, 2, 3…
  const points = readable.slice(0, 5).map((point, index) => {
    const fix = point.fix === null ? null : cleaned(point.fix, 160);
    return makeFitPoint({
      number: index + 1,
      x: point.x,
      y: point.y,
      kind: point.kind,
      title: cleaned(point.title, 60),
      detail: cleaned(point.detail, 200),
      fix: fix === "" ? null : fix,
      itemId: point.ref === null ? null : (request.refs.get(point.ref) ?? null),
    });
  });
  const notes = response.fitNotes.slice(0, 3).flatMap((note): FitNoteSuggestion[] => {
    const text = cleaned(note.note, 120);
    if (text === "") return [];
    if (note.ref === null) return [{ itemId: null, note: text }];
    // A ref we didn't send is dropped, not moved onto the profile.
    const id = request.refs.get(note.ref);
    return id === undefined ? [] : [{ itemId: id, note: text }];
  });
  const headline = cleaned(response.headline, 80);
  return {
    verdict: response.verdict,
    headline: headline === "" ? fitVerdictLabel(response.verdict) : headline,
    points,
    notes,
    occasion: request.occasion,
    itemIds: request.pieces.flatMap((piece) => {
      const id = request.refs.get(piece.ref);
      return id === undefined ? [] : [id];
    }),
  };
}

// MARK: - Saved checks

/** Insert body for `public.fit_checks`. No photo: it never leaves the check. */
export interface FitCheckInsertJson {
  readonly owner_id: Uuid;
  readonly item_ids: readonly Uuid[];
  readonly verdict: FitVerdict;
  readonly headline: string;
  readonly points: readonly FitPointJson[];
  readonly occasion: Occasion | null;
}

export function encodeFitCheckInsert(ownerId: Uuid, result: FitCheckResult): FitCheckInsertJson {
  return {
    owner_id: ownerId.toLowerCase(),
    item_ids: result.itemIds.map((id) => id.toLowerCase()),
    verdict: result.verdict,
    headline: result.headline,
    points: result.points.map(encodeFitPoint),
    occasion: result.occasion,
  };
}
