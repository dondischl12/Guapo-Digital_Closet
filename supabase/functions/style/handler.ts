/**
 * style: candidates in, outfits out (mode "outfits"), or the outfit closest to
 * an inspiration photo (mode "inspo"). docs/STYLIST_API.md is the contract.
 *
 *   POST /functions/v1/style
 *   200 { "outfits": [...], "read_as": {...} | null, "missing": [...],
 *         "model": string, "attempts": number, "latency_ms": number }
 *   4xx/5xx { "error": { "code", "message" }, "request_id" }
 *
 * The model sees refs (c1, c2…), never the app's UUIDs, and answers in a
 * schema built from this request's refs. Each outfit is checked against the
 * contract's rules and dropped on its own; only an answer with no usable
 * outfit earns the corrective retry (./answer.ts). Guards, daily allowances, deadline
 * and retries are shared (_shared/model-handler.ts).
 */
import { z } from "zod";
import { json } from "../_shared/http.ts";
import {
  type AuthedUser,
  createModelHandler,
  ImageSchema,
  MAX_IMAGE_BASE64_CHARS,
  type ModelHandlerDeps,
  toImageInput,
} from "../_shared/model-handler.ts";
import {
  CandidateSchema,
  checkUniqueRefs,
  OccasionSchema,
  ProfileSchema,
  RefSchema,
} from "../_shared/stylist.ts";
import {
  baseVariants,
  type MissingPiece,
  type Outfit,
  outfitRules,
  parseStyleAnswer,
  type ReadAs,
  styleJsonSchema,
} from "./answer.ts";
import { buildRetryPrompt, buildSystemPrompt, buildUserPrompt } from "./prompt.ts";

export const MAX_CANDIDATES = 200;
export const MAX_COUNT = 5;
/** An inspo photo plus 200 fully written candidates stays well under this. */
const MAX_BODY_BYTES = MAX_IMAGE_BASE64_CHARS + 512 * 1024;
/** Thinking counts toward the cap; the answer itself is a few hundred tokens. */
const MAX_OUTPUT_TOKENS = 8192;

const FormalityBoundsSchema = z
  .object({ min: z.number().int().min(1).max(5), max: z.number().int().min(1).max(5) })
  .strict()
  .refine((bounds) => bounds.min <= bounds.max, { message: "min must not be above max" });

const WeatherSchema = z
  .object({
    summary: z.string().min(1).max(120),
    low_c: z.number().min(-80).max(70),
    high_c: z.number().min(-80).max(70),
    wet: z.boolean(),
    windy: z.boolean(),
  })
  .strict()
  .refine((weather) => weather.low_c <= weather.high_c, {
    message: "low_c must not be above high_c",
    path: ["low_c"],
  });

const ContextSchema = z
  .object({
    occasion: OccasionSchema.nullable().default(null),
    request: z.string().max(200).nullable().default(null),
    formality: FormalityBoundsSchema.nullable().default(null),
    comfort: z.boolean(),
    rediscover: z.boolean(),
    pinned: RefSchema.nullable().default(null),
    weather: WeatherSchema.nullable().default(null),
  })
  .strict();

export const StyleRequestSchema = z
  .object({
    mode: z.enum(["outfits", "inspo"]),
    count: z.number().int().min(1).max(MAX_COUNT),
    context: ContextSchema,
    profile: ProfileSchema,
    candidates: z.array(CandidateSchema).min(1).max(MAX_CANDIDATES),
    image: ImageSchema.nullable().default(null),
  })
  .strict()
  .superRefine((body, ctx) => {
    checkUniqueRefs(body.candidates.map((candidate) => candidate.ref), (index) => [
      "candidates",
      index,
      "ref",
    ], ctx);

    if (body.mode === "outfits" && body.image !== null) {
      ctx.addIssue({ code: "custom", path: ["image"], message: "must be null in outfits mode" });
    }
    if (body.mode === "inspo" && body.image === null) {
      ctx.addIssue({ code: "custom", path: ["image"], message: "is required in inspo mode" });
    }

    // Asking the model for an outfit no closet could make only spends quota on a 502.
    const pinned = body.context.pinned;
    const pinnedCandidate = body.candidates.find((candidate) => candidate.ref === pinned);
    if (pinned !== null && pinnedCandidate === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["context", "pinned"],
        message: `"${pinned}" is not one of the candidates`,
      });
      return;
    }
    const slots = new Set(body.candidates.map((candidate) => candidate.slot));
    if (baseVariants(slots, pinnedCandidate?.slot ?? null).length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["candidates"],
        message: pinnedCandidate
          ? `no base (a top and a bottom, or a full_body piece) can include the pinned ${pinned}`
          : "no base: send a top and a bottom, or a full_body piece",
      });
    }
  });

export type StyleRequest = z.infer<typeof StyleRequestSchema>;

export type StyleDeps = ModelHandlerDeps;

export interface StyleSuccess {
  readonly outfits: Outfit[];
  readonly read_as: ReadAs | null;
  readonly missing: MissingPiece[];
  readonly model: string;
  readonly attempts: number;
  readonly latency_ms: number;
}

export function createStyleHandler(
  deps: StyleDeps,
): (request: Request, user: AuthedUser) => Promise<Response> {
  return createModelHandler(deps, {
    voice: {
      event: "style",
      feature: "Styling",
      agent: "The stylist",
      tooLarge: "Request is too large; send a photo ≤ 3 MB and at most 200 candidates.",
      unusable: "The stylist's answer was unusable. Try again.",
      allowance: { feature: "style", noun: "styling requests" },
    },
    schema: StyleRequestSchema,
    maxBodyBytes: MAX_BODY_BYTES,
    plan: (body) => {
      const rules = outfitRules(body);
      const prompt = buildUserPrompt(body, rules);
      return {
        system: buildSystemPrompt(body.mode),
        prompt,
        ...(body.image ? { image: toImageInput(body.image) } : {}),
        jsonSchema: styleJsonSchema(body, rules),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        parse: (text) => parseStyleAnswer(text, rules),
        retryPrompt: (reason) => buildRetryPrompt(prompt, reason),
        // Outfits mode sends no photo, so a refusal can only be about the words.
        refusal: rules.inspo
          ? { code: "image_rejected", message: "The stylist refused this photo." }
          : { code: "request_rejected", message: "The stylist refused this request." },
      };
    },
    respond: (answer, meta, requestId) => {
      const payload: StyleSuccess = {
        outfits: answer.outfits,
        read_as: answer.read_as,
        missing: answer.missing,
        ...meta,
      };
      return json(payload, { status: 200, requestId });
    },
    logFields: (answer) => ({
      outfits: answer.outfits.length,
      dropped: answer.dropped.length,
      // Refs and rule names only: no owner text reaches the log.
      drop_reasons: answer.dropped.length > 0 ? answer.dropped.join("; ").slice(0, 300) : undefined,
    }),
  });
}
