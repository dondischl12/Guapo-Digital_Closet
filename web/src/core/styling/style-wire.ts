// Wire types for the `style` and `fit-check` Edge Functions. The contract is
// docs/STYLIST_API.md; the server validates the same rules with zod.

import { z } from "zod";
import { OUTFIT_SLOTS } from "../flat-lay/outfit-slot";
import type { OutfitSlot } from "../flat-lay/outfit-slot";
import type { Look } from "../looks/look";
import { decodeLook, encodeLook, lookKey, makeLook } from "../looks/look";
import type { Item } from "../models/item";
import { FIT_PROFILE_HEIGHT_RANGE, FIT_PROFILE_MAX_NOTES } from "../models/records";
import type { FitProfile } from "../models/records";
import { clip, trimmed } from "../support/text";
import { base64Encode, decodeWith, isOneOf, lossyArraySchema } from "../support/wire";
import type { Uuid } from "../support/wire";
import type { GarmentColor } from "../taxonomy/garment-color";
import { categorySlot, rangeContains, VIBES } from "../taxonomy/taxonomy";
import type { GarmentFit, GarmentPattern, IntRange, Vibe } from "../taxonomy/taxonomy";
import type { CandidatePool } from "./candidate-pool";
import type { LocalStylist } from "./local-stylist";
import type { Occasion } from "./occasion";
import type { StyleContext } from "./style-context";
import { contextFormality, wantsComfort } from "./style-context";
import { encodeWeatherWire, weatherWire } from "./weather";
import type { WeatherWire, WeatherWireJson } from "./weather";

// MARK: Candidates

/** A piece as the stylist model sees it: a short ref instead of the UUID. */
export interface CandidateWire {
  readonly ref: string;
  readonly slot: OutfitSlot;
  readonly name: string;
  readonly subcategory: string | null;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number | null;
  readonly warmth: number | null;
  readonly fit: GarmentFit | null;
  readonly vibes: readonly Vibe[];
  readonly fabric: string | null;
  readonly fitNotes: string | null;
  readonly idleDays: number;
}

export interface CandidateJson {
  readonly ref: string;
  readonly slot: OutfitSlot;
  readonly name: string;
  readonly subcategory: string | null;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number | null;
  readonly warmth: number | null;
  readonly fit: GarmentFit | null;
  readonly vibe: readonly Vibe[];
  readonly fabric: string | null;
  readonly fit_notes: string | null;
  readonly idle_days: number;
}

/**
 * An item cut to the contract's limits (names 60, subcategory and fabric 40,
 * notes 300). `slot` defaults to the category's: pass the pool's when a mid
 * layer may go over a top (see `layering.ts`).
 */
export function candidateWire(
  ref: string,
  item: Item,
  idleDays: number,
  slot: OutfitSlot | null = null,
): CandidateWire {
  const notes = item.fitNotes === null ? "" : trimmed(item.fitNotes);
  return {
    ref,
    slot: slot ?? categorySlot(item.category),
    name: clip(item.name, 60),
    subcategory: item.subcategory === null ? null : clip(item.subcategory, 40),
    colors: item.colors.slice(0, 3),
    pattern: item.pattern,
    formality: item.formality,
    warmth: item.warmth,
    fit: item.fit,
    vibes: item.vibes.slice(0, 3),
    fabric: item.fabric === null ? null : clip(item.fabric, 40),
    fitNotes: notes === "" ? null : clip(notes, 300),
    idleDays: Math.max(0, idleDays),
  };
}

export function encodeCandidateWire(candidate: CandidateWire): CandidateJson {
  return {
    ref: candidate.ref,
    slot: candidate.slot,
    name: candidate.name,
    subcategory: candidate.subcategory,
    colors: candidate.colors,
    pattern: candidate.pattern,
    formality: candidate.formality,
    warmth: candidate.warmth,
    fit: candidate.fit,
    vibe: candidate.vibes,
    fabric: candidate.fabric,
    fit_notes: candidate.fitNotes,
    idle_days: candidate.idleDays,
  };
}

// MARK: Profile and image

export interface ProfileWire {
  readonly heightCm: number | null;
  readonly notes: readonly string[];
}

export interface ProfileJson {
  readonly height_cm: number | null;
  readonly notes: readonly string[];
}

export function profileWire(profile: FitProfile): ProfileWire {
  // The stylist rejects a height outside the profile's range; unknown is fine.
  const height = profile.heightCm;
  return {
    heightCm: height !== null && rangeContains(FIT_PROFILE_HEIGHT_RANGE, height) ? height : null,
    notes: profile.notes
      .map((note) => clip(trimmed(note), 120))
      .filter((note) => note !== "")
      .slice(0, FIT_PROFILE_MAX_NOTES),
  };
}

export function encodeProfileWire(profile: ProfileWire): ProfileJson {
  return { height_cm: profile.heightCm, notes: profile.notes };
}

export interface ImageWire {
  readonly mimeType: "image/jpeg";
  /** Plain base64. */
  readonly data: string;
}

export interface ImageJson {
  readonly mime_type: "image/jpeg";
  readonly data: string;
}

/** An upright JPEG (orientation already applied), so coordinates mean what they look like. */
export function imageWire(jpeg: Uint8Array): ImageWire {
  return { mimeType: "image/jpeg", data: base64Encode(jpeg) };
}

export function encodeImageWire(image: ImageWire): ImageJson {
  return { mime_type: image.mimeType, data: image.data };
}

/** `{min, max}` formality bounds as the wire carries them. */
export type FormalityBounds = IntRange;

/** The bounds when they make sense (1 ≤ min ≤ max ≤ 5), else null. */
export function formalityBoundsRange(bounds: FormalityBounds): IntRange | null {
  const scale = { min: 1, max: 5 };
  return rangeContains(scale, bounds.min) &&
    rangeContains(scale, bounds.max) &&
    bounds.min <= bounds.max
    ? bounds
    : null;
}

// MARK: - style

export const STYLE_MODES = ["outfits", "inspo"] as const;
export type StyleMode = (typeof STYLE_MODES)[number];

export const MAX_STYLE_CANDIDATES = 200;

export interface StyleRequestContext {
  readonly occasion: Occasion;
  readonly request: string | null;
  readonly formality: FormalityBounds;
  readonly comfort: boolean;
  readonly rediscover: boolean;
  /** The pinned piece's ref, or null. */
  readonly pinned: string | null;
  readonly weather: WeatherWire | null;
}

export interface StyleRequest {
  readonly mode: StyleMode;
  readonly count: number;
  readonly context: StyleRequestContext;
  readonly profile: ProfileWire;
  readonly candidates: readonly CandidateWire[];
  readonly image: ImageWire | null;
  /** Ref → piece, to read the answer. Not sent. */
  readonly refs: ReadonlyMap<string, Uuid>;
  /** What the request was built from. Not sent: demo mode styles from it. */
  readonly styleContext: StyleContext;
}

export interface StyleRequestJson {
  readonly mode: StyleMode;
  readonly count: number;
  readonly context: {
    readonly occasion: Occasion;
    readonly request: string | null;
    readonly formality: { readonly min: number; readonly max: number };
    readonly comfort: boolean;
    readonly rediscover: boolean;
    readonly pinned: string | null;
    readonly weather: WeatherWireJson | null;
  };
  readonly profile: ProfileJson;
  readonly candidates: readonly CandidateJson[];
  readonly image: ImageJson | null;
}

export interface StyleRequestInit {
  readonly mode: StyleMode;
  /** 1–5; inspo always asks for one. */
  readonly count: number;
  readonly pool: CandidatePool;
  readonly profile: FitProfile;
  /** Inspo only: the photo, as JPEG bytes. */
  readonly image?: Uint8Array | null;
}

/**
 * Builds the `style` request. Candidates come from the pool, which already
 * applied the hard filters. A very large closet is trimmed per slot to the
 * longest-waiting pieces, always keeping the pinned one.
 */
export function makeStyleRequest(init: StyleRequestInit): StyleRequest {
  const { mode, pool } = init;
  let chosen = pool.allCandidates;
  if (chosen.length > MAX_STYLE_CANDIDATES) {
    const share = Math.trunc(MAX_STYLE_CANDIDATES / OUTFIT_SLOTS.length);
    const trimmedList = OUTFIT_SLOTS.flatMap((slot) => pool.candidates(slot).slice(0, share));
    const pinned = pool.item(pool.context.pinned);
    if (pinned !== undefined && !trimmedList.some((item) => item.id === pinned.id)) {
      trimmedList.pop();
      trimmedList.push(pinned);
    }
    chosen = trimmedList;
  }
  const refs = new Map<string, Uuid>();
  const candidates = chosen.map((item, index) => {
    const ref = `c${index + 1}`;
    refs.set(ref, item.id);
    return candidateWire(ref, item, pool.idleDays(item), pool.slotOf(item));
  });
  let pinnedRef: string | null = null;
  for (const [ref, id] of refs) {
    if (id === pool.context.pinned) {
      pinnedRef = ref;
      break;
    }
  }
  const context = pool.context;
  return {
    mode,
    count: mode === "inspo" ? 1 : Math.min(5, Math.max(1, init.count)),
    context: {
      occasion: context.occasion,
      request: context.request,
      formality: contextFormality(context),
      comfort: wantsComfort(context),
      rediscover: context.rediscover && mode === "outfits",
      pinned: pinnedRef,
      weather: context.weather === null ? null : weatherWire(context.weather),
    },
    profile: profileWire(init.profile),
    candidates,
    image: init.image === undefined || init.image === null ? null : imageWire(init.image),
    refs,
    styleContext: context,
  };
}

/** The request body. Every key is present; empty optionals are null. */
export function encodeStyleRequest(request: StyleRequest): StyleRequestJson {
  const { context } = request;
  return {
    mode: request.mode,
    count: request.count,
    context: {
      occasion: context.occasion,
      request: context.request,
      formality: { min: context.formality.min, max: context.formality.max },
      comfort: context.comfort,
      rediscover: context.rediscover,
      pinned: context.pinned,
      weather: context.weather === null ? null : encodeWeatherWire(context.weather),
    },
    profile: encodeProfileWire(request.profile),
    candidates: request.candidates.map(encodeCandidateWire),
    image: request.image === null ? null : encodeImageWire(request.image),
  };
}

// MARK: Response

export interface StyleOutfit {
  /** Slot id → ref, exactly as the model wrote it. */
  readonly pieces: Readonly<Record<string, string>>;
  readonly name: string;
  readonly reason: string;
}

/** How `context.request` was understood, so the app can show it. */
export interface StyleReadAs {
  /** null: the request said nothing about formality. */
  readonly formality: FormalityBounds | null;
  readonly vibes: readonly Vibe[];
}

/** Inspo only: a piece in the photo the closet has no stand-in for. */
export interface MissingPiece {
  /** null when the slot is one this build doesn't know. */
  readonly slot: OutfitSlot | null;
  readonly description: string;
}

export interface StyleResponse {
  readonly outfits: readonly StyleOutfit[];
  readonly readAs: StyleReadAs | null;
  readonly missing: readonly MissingPiece[];
  readonly model: string | null;
}

const formalityBoundsSchema = z.object({ min: z.number().int(), max: z.number().int() });

const styleResponseSchema = z.object({
  outfits: z.array(
    z.object({
      pieces: z.record(z.string(), z.string()),
      name: z.string(),
      reason: z.string(),
    }),
  ),
  read_as: z
    .object({
      formality: formalityBoundsSchema.nullish(),
      // A vibe this build doesn't know yet is skipped, not an error.
      vibe: lossyArraySchema(VIBES),
    })
    .nullish(),
  missing: z
    .array(
      z.object({
        slot: z.string().nullish(),
        description: z.string(),
      }),
    )
    .nullish(),
  model: z.string().nullish(),
});

export function decodeStyleResponse(json: unknown): StyleResponse {
  const body = decodeWith(styleResponseSchema, json, "the stylist's answer");
  return {
    outfits: body.outfits,
    readAs:
      body.read_as === null || body.read_as === undefined
        ? null
        : { formality: body.read_as.formality ?? null, vibes: body.read_as.vibe },
    missing: (body.missing ?? []).map((entry) => ({
      slot: isOneOf(OUTFIT_SLOTS, entry.slot) ? entry.slot : null,
      description: entry.description,
    })),
    model: body.model ?? null,
  };
}

// MARK: Styled looks

export const STYLED_LOOK_SOURCES = ["stylist", "local"] as const;
/**
 * `stylist`: built by the stylist model, checked and scored on the device.
 * `local`: built on the device (offline, demo, or the model was unavailable).
 */
export type StyledLookSource = (typeof STYLED_LOOK_SOURCES)[number];

/** A look ready for the Today screen: pieces, name, reason and where it came from. */
export interface StyledLook {
  readonly look: Look;
  readonly name: string;
  readonly reason: string;
  readonly source: StyledLookSource;
  readonly score: number;
}

export interface StyledLookJson {
  readonly look: Readonly<Partial<Record<OutfitSlot, Uuid>>>;
  readonly name: string;
  readonly reason: string;
  readonly source: StyledLookSource;
  readonly score: number;
}

/** For saving today's looks locally. */
export function encodeStyledLook(styled: StyledLook): StyledLookJson {
  return {
    look: encodeLook(styled.look),
    name: styled.name,
    reason: styled.reason,
    source: styled.source,
    score: styled.score,
  };
}

const styledLookSchema = z.object({
  look: z.unknown(),
  name: z.string(),
  reason: z.string(),
  source: z.enum(STYLED_LOOK_SOURCES),
  score: z.number(),
});

export function decodeStyledLook(json: unknown): StyledLook {
  const raw = decodeWith(styledLookSchema, json, "a saved look");
  return {
    look: decodeLook(raw.look),
    name: raw.name,
    reason: raw.reason,
    source: raw.source,
    score: raw.score,
  };
}

/**
 * The model's outfits as looks: refs mapped back to pieces, anything that
 * fails the checks dropped, then reranked by the rubric. The model's own
 * order is a small tiebreaker, since it saw things the rubric can't
 * (your request in plain words, an inspo photo).
 */
export function looksFromStyleResponse(
  request: StyleRequest,
  response: StyleResponse,
  stylist: LocalStylist,
): StyledLook[] {
  const seen = new Set<string>();
  const looks: StyledLook[] = [];
  response.outfits.forEach((outfit, rank) => {
    const pieces: Partial<Record<OutfitSlot, Uuid>> = {};
    let readable = true;
    for (const [key, ref] of Object.entries(outfit.pieces)) {
      // A known slot, a ref we sent, and no piece used twice.
      const id = request.refs.get(ref);
      if (!isOneOf(OUTFIT_SLOTS, key) || id === undefined || Object.values(pieces).includes(id)) {
        readable = false;
        break;
      }
      pieces[key] = id;
    }
    const problems = stylist
      .problems(pieces)
      // An inspo match only has to make sense as an outfit.
      .filter((problem) => request.mode === "outfits" || problem.kind !== "noShoes");
    const name = trimmed(outfit.name);
    const reason = trimmed(outfit.reason);
    if (!readable || problems.length > 0 || name === "" || reason === "") return;
    // Only a look that's kept counts as seen, so a later good copy isn't lost.
    const look = makeLook(pieces);
    const key = lookKey(look);
    if (seen.has(key)) return;
    seen.add(key);
    const rankBonus = 0.005 * (response.outfits.length - rank);
    looks.push({
      look,
      name: clip(name, 40),
      reason: clip(reason, 160),
      source: "stylist",
      score: stylist.score(look).total + rankBonus,
    });
  });
  return request.mode === "inspo" ? looks : [...looks].sort((a, b) => b.score - a.score);
}
