/**
 * The model's side of style: the JSON Schema it answers in, built from this
 * request's own refs, and the per-outfit rules from docs/STYLIST_API.md that
 * decide which of its outfits the app gets.
 *
 * The schema already makes most rule breaks impossible to express (a ref can
 * only sit under its own slot, the pinned slot only takes the pinned ref,
 * shoes are required when they exist), but Gemini's constrained decoding is
 * not a guarantee, so every rule is checked again here.
 */
import { z } from "zod";
import { parseModelJson } from "../_shared/llm/json.ts";
import type { Outcome } from "../_shared/model-handler.ts";
import {
  type Candidate,
  orNull,
  type Slot,
  SLOT_ORDER,
  SlotSchema,
  tidyWithin,
} from "../_shared/stylist.ts";
import { VIBE_IDS } from "../_shared/taxonomy.ts";
import type { StyleRequest } from "./handler.ts";

/** "Rediscover" means a piece that has waited at least this long. */
export const IDLE_DAYS = 30;

export const NAME_MAX = 40;
export const REASON_MAX = 160;
export const MISSING_MAX = 4;
export const MISSING_DESCRIPTION_MAX = 80;

export type Pieces = Partial<Record<Slot, string>>;

export interface Outfit {
  readonly pieces: Pieces;
  readonly name: string;
  readonly reason: string;
}

export interface ReadAs {
  readonly formality: { readonly min: number; readonly max: number } | null;
  readonly vibe: string[];
}

export interface MissingPiece {
  readonly slot: Slot;
  readonly description: string;
}

export interface StyleAnswer {
  readonly outfits: Outfit[];
  readonly read_as: ReadAs | null;
  readonly missing: MissingPiece[];
  /** Why outfits were dropped, for the log ("outfit 2: it has no shoes"). */
  readonly dropped: string[];
}

/** What one request's outfits are checked against. */
export interface OutfitRules {
  readonly byRef: ReadonlyMap<string, Candidate>;
  /** Rule 4: outfits mode, and some candidate is shoes. */
  readonly needsShoes: boolean;
  /** Rule 5. */
  readonly pinned: string | null;
  /** Rule 6: refs idle long enough, or null when the rule doesn't apply. */
  readonly idleRefs: ReadonlySet<string> | null;
  /** How many outfits the app gets: `count`, or 1 for inspo. */
  readonly limit: number;
  /** How many the model is asked for: one spare in outfits mode, in case one breaks a rule. */
  readonly ask: number;
  /** context.request, trimmed; null when absent or blank (then read_as is null). */
  readonly request: string | null;
  readonly inspo: boolean;
}

export function outfitRules(body: StyleRequest): OutfitRules {
  const inspo = body.mode === "inspo";
  const idle = body.candidates.filter((candidate) => candidate.idle_days >= IDLE_DAYS);
  return {
    byRef: new Map(body.candidates.map((candidate) => [candidate.ref, candidate])),
    needsShoes: !inspo && body.candidates.some((candidate) => candidate.slot === "shoes"),
    pinned: body.context.pinned,
    idleRefs: !inspo && body.context.rediscover && idle.length > 0
      ? new Set(idle.map((candidate) => candidate.ref))
      : null,
    limit: inspo ? 1 : body.count,
    ask: inspo ? 1 : body.count + 1,
    request: body.context.request?.trim() || null,
    inspo,
  };
}

/**
 * The bases these slots can make with `pinnedSlot` in the outfit: a top and a
 * bottom, and/or a full_body piece on its own. Empty means no valid outfit
 * exists, which the request validation turns into a 400.
 */
export function baseVariants(slots: ReadonlySet<Slot>, pinnedSlot: Slot | null): Slot[][] {
  const variants: Slot[][] = [];
  if (slots.has("top") && slots.has("bottom") && pinnedSlot !== "full_body") {
    variants.push(["top", "bottom"]);
  }
  if (slots.has("full_body") && pinnedSlot !== "top" && pinnedSlot !== "bottom") {
    variants.push(["full_body"]);
  }
  return variants;
}

/** Candidate refs per slot, with the pinned piece the only choice for its own slot. */
export function refsBySlot(body: StyleRequest): Map<Slot, string[]> {
  const pinned = body.context.pinned;
  const pinnedSlot = pinnedSlotOf(body);
  const bySlot = new Map<Slot, string[]>();
  for (const candidate of body.candidates) {
    if (candidate.slot === pinnedSlot && candidate.ref !== pinned) continue;
    bySlot.set(candidate.slot, [...(bySlot.get(candidate.slot) ?? []), candidate.ref]);
  }
  return bySlot;
}

export function pinnedSlotOf(body: StyleRequest): Slot | null {
  return body.candidates.find((candidate) => candidate.ref === body.context.pinned)?.slot ?? null;
}

/**
 * The answer's JSON Schema. Each slot's enum holds only that slot's refs, so
 * the model can't put a ref in the wrong slot or invent one; the pinned
 * slot's enum is the pinned ref alone and is required; shoes are required in
 * outfits mode; and the base is one of the variants this closet allows.
 * read_as appears only when there is a request to read, missing only for inspo.
 */
export function styleJsonSchema(body: StyleRequest, rules: OutfitRules): Record<string, unknown> {
  const bySlot = refsBySlot(body);
  const pinnedSlot = pinnedSlotOf(body);
  const optional: Slot[] = ["outerwear", "layer", "shoes", "accessory"];
  const extras = optional.filter((slot) => bySlot.has(slot));
  const requiredExtras = extras.filter((slot) =>
    slot === pinnedSlot || (slot === "shoes" && rules.needsShoes)
  );

  const variants = baseVariants(new Set(bySlot.keys()), pinnedSlot).map((base) => {
    const slots = SLOT_ORDER.filter((slot) => base.includes(slot) || extras.includes(slot));
    return {
      type: "object",
      properties: Object.fromEntries(
        slots.map((slot) => [slot, { type: "string", enum: bySlot.get(slot) }]),
      ),
      required: SLOT_ORDER.filter((slot) => base.includes(slot) || requiredExtras.includes(slot)),
      additionalProperties: false,
    };
  });
  const pieces = variants.length === 1 ? variants[0] : { anyOf: variants };

  const outfit = {
    type: "object",
    properties: {
      pieces: { ...pieces, description: "Slot to candidate ref, one piece per slot." },
      name: {
        type: "string",
        description: 'Two to four words, sentence case, no emoji. e.g. "The quiet layer".',
      },
      reason: {
        type: "string",
        description: "One plain sentence under 140 characters: why it works today.",
      },
    },
    required: ["pieces", "name", "reason"],
    additionalProperties: false,
  };

  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  if (rules.request !== null) {
    properties.read_as = {
      type: "object",
      description: "How you read context.request.",
      properties: {
        formality: orNull({
          type: "object",
          properties: {
            min: { type: "integer", minimum: 1, maximum: 5 },
            max: { type: "integer", minimum: 1, maximum: 5 },
          },
          required: ["min", "max"],
          additionalProperties: false,
        }),
        vibe: { type: "array", items: { type: "string", enum: [...VIBE_IDS] }, maxItems: 3 },
      },
      required: ["formality", "vibe"],
      additionalProperties: false,
    };
    required.push("read_as");
  }
  properties.outfits = { type: "array", items: outfit, minItems: 1, maxItems: rules.ask };
  required.push("outfits");
  if (rules.inspo) {
    properties.missing = {
      type: "array",
      description: "Pieces in the photo with no stand-in among the candidates.",
      maxItems: MISSING_MAX,
      items: {
        type: "object",
        properties: {
          slot: { type: "string", enum: [...SLOT_ORDER] },
          description: { type: "string" },
        },
        required: ["slot", "description"],
        additionalProperties: false,
      },
    };
    required.push("missing");
  }
  return { type: "object", properties, required, additionalProperties: false };
}

const AnswerShape = z.object({
  outfits: z.array(z.unknown()),
  read_as: z.unknown().optional(),
  missing: z.unknown().optional(),
});

/** Null for a slot is read as "not used", which the schema doesn't allow but costs nothing. */
const OutfitShape = z.object({
  pieces: z.record(z.string(), z.string().nullable()),
  name: z.unknown(),
  reason: z.unknown(),
});

type Checked =
  | { readonly ok: true; readonly outfit: Outfit; readonly key: string }
  | { readonly ok: false; readonly reason: string };

/** One outfit against the contract's seven rules and its field limits. */
export function checkOutfit(raw: unknown, rules: OutfitRules, kept: ReadonlySet<string>): Checked {
  const fail = (reason: string): Checked => ({ ok: false, reason });
  const shape = OutfitShape.safeParse(raw);
  if (!shape.success) {
    return fail("it isn't {pieces, name, reason} with pieces mapping slot to ref");
  }

  const entries = Object.entries(shape.data.pieces)
    .filter((entry): entry is [string, string] => entry[1] !== null);
  const refs = entries.map(([, ref]) => ref);

  // 2, checked first so a repeated ref is named as such rather than as a wrong slot.
  const repeated = refs.find((ref, index) => refs.indexOf(ref) !== index);
  if (repeated !== undefined) return fail(`it uses ${repeated} twice`);

  // 1
  for (const [slot, ref] of entries) {
    const candidate = rules.byRef.get(ref);
    if (!candidate) return fail(`${ref} is not one of the candidates`);
    if (candidate.slot !== slot) return fail(`${ref} goes under ${candidate.slot}, not ${slot}`);
  }
  const pieces = Object.fromEntries(entries) as Pieces;

  // 3
  const has = (slot: Slot) => pieces[slot] !== undefined;
  if (has("full_body")) {
    if (has("top") || has("bottom")) return fail("it pairs a full_body piece with a top or bottom");
  } else if (!(has("top") && has("bottom"))) {
    return fail("it has no base (a top and a bottom, or a full_body piece)");
  }

  // 4
  if (rules.needsShoes && !has("shoes")) return fail("it has no shoes");

  // 5
  if (rules.pinned !== null && !refs.includes(rules.pinned)) {
    return fail(`it leaves out the pinned ${rules.pinned}`);
  }

  // 6
  const idle = rules.idleRefs;
  if (idle !== null && !refs.some((ref) => idle.has(ref))) {
    return fail(`it has no piece idle ${IDLE_DAYS}+ days, and rediscover is on`);
  }

  // 7
  const key = [...refs].sort().join(",");
  if (kept.has(key)) return fail("it repeats the pieces of an earlier outfit");

  const name = tidyWithin(shape.data.name, NAME_MAX);
  if (name === null) return fail(`its name is empty or longer than ${NAME_MAX} characters`);
  const reason = tidyWithin(shape.data.reason, REASON_MAX);
  if (reason === null) return fail(`its reason is empty or longer than ${REASON_MAX} characters`);

  const ordered: Pieces = {};
  for (const slot of SLOT_ORDER) {
    const ref = pieces[slot];
    if (ref !== undefined) ordered[slot] = ref;
  }
  return { ok: true, outfit: { pieces: ordered, name, reason }, key };
}

/**
 * Reads the model's text: drops the outfits that break a rule and keeps the
 * first `limit` that don't. Not ok only when nothing usable is left, which is
 * what earns the corrective retry.
 */
export function parseStyleAnswer(text: string, rules: OutfitRules): Outcome<StyleAnswer> {
  const json = parseModelJson(text);
  if (!json.ok) return json;
  const shape = AnswerShape.safeParse(json.value);
  if (!shape.success) {
    return { ok: false, reason: "Output did not match the schema: outfits must be an array." };
  }

  const outfits: Outfit[] = [];
  const kept = new Set<string>();
  const dropped: string[] = [];
  for (const [index, raw] of shape.data.outfits.entries()) {
    if (outfits.length === rules.limit) break;
    const checked = checkOutfit(raw, rules, kept);
    if (checked.ok) {
      outfits.push(checked.outfit);
      kept.add(checked.key);
    } else {
      dropped.push(`outfit ${index + 1}: ${checked.reason}`);
    }
  }

  if (outfits.length === 0) {
    return {
      ok: false,
      reason: dropped.length === 0
        ? "The answer had no outfits."
        : `No outfit followed the rules. ${dropped.join("; ")}.`,
    };
  }
  return {
    ok: true,
    value: {
      outfits,
      read_as: rules.request === null ? null : readAs(shape.data.read_as),
      missing: rules.inspo ? missingPieces(shape.data.missing) : [],
      dropped,
    },
  };
}

const FormalityAnswer = z.object({
  min: z.number().int().min(1).max(5),
  max: z.number().int().min(1).max(5),
});

/**
 * read_as is a label for the app, not part of any outfit, so a malformed one
 * never costs the outfits a retry: whatever part is sound is kept.
 */
function readAs(raw: unknown): ReadAs {
  const object = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : {};
  const formality = FormalityAnswer.safeParse(object.formality);
  const vibes = Array.isArray(object.vibe) ? object.vibe : [];
  return {
    formality: formality.success
      ? {
        min: Math.min(formality.data.min, formality.data.max),
        max: Math.max(formality.data.min, formality.data.max),
      }
      : null,
    vibe: [
      ...new Set(
        vibes.filter((vibe): vibe is string => typeof vibe === "string" && VIBE_IDS.includes(vibe)),
      ),
    ].slice(0, 3),
  };
}

const MissingShape = z.object({ slot: SlotSchema, description: z.unknown() });

/** Inspo's unmatched pieces: well-formed entries pass through, at most MISSING_MAX. */
function missingPieces(raw: unknown): MissingPiece[] {
  if (!Array.isArray(raw)) return [];
  const pieces: MissingPiece[] = [];
  for (const entry of raw) {
    const parsed = MissingShape.safeParse(entry);
    if (!parsed.success) continue;
    const description = tidyWithin(parsed.data.description, MISSING_DESCRIPTION_MAX);
    if (description !== null) pieces.push({ slot: parsed.data.slot, description });
    if (pieces.length === MISSING_MAX) break;
  }
  return pieces;
}
