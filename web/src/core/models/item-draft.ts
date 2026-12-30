import type { EpochMs } from "../support/calendar-day";
import { codePointCount, nullIfEmpty, trimmed } from "../support/text";
import type { Uuid } from "../support/wire";
import { upperKind, upperKinds } from "../looks/layering";
import { slotCategory } from "../flat-lay/outfit-slot";
import type { GarmentColor } from "../taxonomy/garment-color";
import { FORMALITY_RANGE, SEASONS, WARMTH_RANGE } from "../taxonomy/taxonomy";
import type {
  GarmentCategory,
  GarmentFit,
  GarmentPattern,
  IntRange,
  ItemStatus,
  Season,
  Vibe,
} from "../taxonomy/taxonomy";
import type { Item } from "./item";
import { makeItem } from "./item";
import type { ItemTags } from "./item-tags";
import { cutoutPhotoPath, originalPhotoPath } from "./records";

/**
 * Editable form state for a garment: what the tag sheet in "Add a piece" and
 * the item detail screen bind their controls to.
 *
 * Strings are non-optional here (text fields want a string), and become null
 * in the `Item` when left blank. Every change returns a new draft.
 */
export interface ItemDraft {
  readonly name: string;
  readonly category: GarmentCategory;
  readonly subcategory: string;
  readonly colors: readonly GarmentColor[];
  readonly pattern: GarmentPattern | null;
  readonly formality: number | null;
  /** A set: no repeats, kept in season order. */
  readonly seasons: readonly Season[];
  readonly warmth: number | null;
  readonly fit: GarmentFit | null;
  readonly vibes: readonly Vibe[];
  readonly fabric: string;
  readonly brand: string;
  readonly fitNotes: string;
  readonly status: ItemStatus;
  readonly singleShoe: boolean;
}

export const DRAFT_MAX_COLORS = 3;
export const DRAFT_MAX_VIBES = 3;
export const DRAFT_MAX_NAME_LENGTH = 60;

export function makeItemDraft(init: Partial<ItemDraft> = {}): ItemDraft {
  return {
    name: init.name ?? "",
    category: init.category ?? "top",
    subcategory: init.subcategory ?? "",
    colors: init.colors ?? [],
    pattern: init.pattern ?? null,
    formality: init.formality ?? null,
    seasons: canonicalSeasons(init.seasons ?? []),
    warmth: init.warmth ?? null,
    fit: init.fit ?? null,
    vibes: init.vibes ?? [],
    fabric: init.fabric ?? "",
    brand: init.brand ?? "",
    fitNotes: init.fitNotes ?? "",
    status: init.status ?? "available",
    singleShoe: init.singleShoe ?? false,
  };
}

/** Prefill from the tagger. `singleShoe` comes from on-device vision, not the LLM. */
export function draftFromTags(tags: ItemTags, singleShoe = false): ItemDraft {
  return makeItemDraft({
    name: tags.name,
    category: tags.category,
    subcategory: tags.subcategory,
    colors: tags.colors.slice(0, DRAFT_MAX_COLORS),
    pattern: tags.pattern,
    formality: tags.formality,
    seasons: tags.seasons,
    warmth: tags.warmth,
    fit: tags.fit,
    vibes: tags.vibes.slice(0, DRAFT_MAX_VIBES),
    fabric: tags.fabric,
    brand: tags.brand ?? "",
    singleShoe: tags.category === "shoes" && singleShoe,
  });
}

export function draftFromItem(item: Item): ItemDraft {
  return makeItemDraft({
    name: item.name,
    category: item.category,
    subcategory: item.subcategory ?? "",
    colors: item.colors,
    pattern: item.pattern,
    formality: item.formality,
    seasons: item.seasons,
    warmth: item.warmth,
    fit: item.fit,
    vibes: item.vibes,
    fabric: item.fabric ?? "",
    brand: item.brand ?? "",
    fitNotes: item.fitNotes ?? "",
    status: item.status,
    singleShoe: item.singleShoe,
  });
}

// MARK: Validation

export const DRAFT_ISSUES = [
  "nameMissing",
  "nameTooLong",
  "colorMissing",
  "tooManyColors",
  "tooManyVibes",
] as const;
export type DraftIssue = (typeof DRAFT_ISSUES)[number];

export function draftIssueMessage(issue: DraftIssue): string {
  switch (issue) {
    case "nameMissing":
      return "Give this piece a name.";
    case "nameTooLong":
      return `Keep the name under ${DRAFT_MAX_NAME_LENGTH} characters.`;
    case "colorMissing":
      return "Pick at least one color.";
    case "tooManyColors":
      return `Pick up to ${DRAFT_MAX_COLORS} colors.`;
    case "tooManyVibes":
      return `Pick up to ${DRAFT_MAX_VIBES} vibes.`;
  }
}

/**
 * What stops the draft from saving, in display order. The name is measured
 * in code points, the unit of the `items.name` CHECK (`char_length`).
 */
export function draftIssues(draft: ItemDraft): DraftIssue[] {
  const issues: DraftIssue[] = [];
  const name = trimmed(draft.name);
  if (name === "") issues.push("nameMissing");
  if (codePointCount(name) > DRAFT_MAX_NAME_LENGTH) issues.push("nameTooLong");
  if (draft.colors.length === 0) issues.push("colorMissing");
  if (draft.colors.length > DRAFT_MAX_COLORS) issues.push("tooManyColors");
  if (draft.vibes.length > DRAFT_MAX_VIBES) issues.push("tooManyVibes");
  return issues;
}

export function isDraftValid(draft: ItemDraft): boolean {
  return draftIssues(draft).length === 0;
}

// MARK: Toggling helpers (keep order: first picked = dominant)

export function toggleDraftColor(draft: ItemDraft, color: GarmentColor): ItemDraft {
  if (draft.colors.includes(color)) {
    return { ...draft, colors: draft.colors.filter((existing) => existing !== color) };
  }
  if (draft.colors.length < DRAFT_MAX_COLORS) return { ...draft, colors: [...draft.colors, color] };
  return draft;
}

export function toggleDraftVibe(draft: ItemDraft, vibe: Vibe): ItemDraft {
  if (draft.vibes.includes(vibe)) {
    return { ...draft, vibes: draft.vibes.filter((existing) => existing !== vibe) };
  }
  if (draft.vibes.length < DRAFT_MAX_VIBES) return { ...draft, vibes: [...draft.vibes, vibe] };
  return draft;
}

export function toggleDraftSeason(draft: ItemDraft, season: Season): ItemDraft {
  const seasons = draft.seasons.includes(season)
    ? draft.seasons.filter((existing) => existing !== season)
    : [...draft.seasons, season];
  return { ...draft, seasons: canonicalSeasons(seasons) };
}

// MARK: Output

/** A new item stored under the owner's folder. */
export function makeItemFromDraft(
  draft: ItemDraft,
  ids: { readonly id: Uuid; readonly owner: Uuid; readonly createdAt: EpochMs },
): Item {
  return applyDraft(
    draft,
    makeItem({
      id: ids.id,
      createdAt: ids.createdAt,
      imagePath: originalPhotoPath(ids.owner, ids.id),
      cutoutPath: cutoutPhotoPath(ids.owner, ids.id),
      name: "",
      category: draft.category,
      colors: [],
    }),
  );
}

/** `item` with this draft's descriptive fields; identity and photos are kept. */
export function applyDraft(draft: ItemDraft, item: Item): Item {
  const kind = upperKind(draft.category, draft.subcategory, draft.name);
  return {
    ...item,
    name: trimmed(draft.name),
    category: kind ? slotCategory(upperKinds[kind].slot) : draft.category,
    subcategory: nullIfEmpty(trimmed(draft.subcategory).toLowerCase()),
    colors: draft.colors.slice(0, DRAFT_MAX_COLORS),
    pattern: draft.pattern,
    formality: draft.formality === null ? null : clamp(draft.formality, FORMALITY_RANGE),
    seasons: canonicalSeasons(draft.seasons),
    warmth: draft.warmth === null ? null : clamp(draft.warmth, WARMTH_RANGE),
    fit: draft.fit,
    vibes: draft.vibes.slice(0, DRAFT_MAX_VIBES),
    fabric: nullIfEmpty(trimmed(draft.fabric)),
    brand: nullIfEmpty(trimmed(draft.brand)),
    fitNotes: nullIfEmpty(trimmed(draft.fitNotes)),
    status: draft.status,
    singleShoe: draft.category === "shoes" && draft.singleShoe,
  };
}

function clamp(value: number, range: IntRange): number {
  return Math.min(Math.max(value, range.min), range.max);
}

/** Season order, no repeats: how the set is stored and saved. */
function canonicalSeasons(seasons: readonly Season[]): Season[] {
  return SEASONS.filter((season) => seasons.includes(season));
}
