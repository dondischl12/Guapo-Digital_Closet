/**
 * fit-check: a mirror photo in, a verdict and numbered notes out.
 * docs/STYLIST_API.md is the contract.
 *
 *   POST /functions/v1/fit-check
 *   200 { "verdict", "headline", "points": [...], "fit_notes": [...],
 *         "model", "attempts", "latency_ms" }
 *   422 not_an_outfit when the photo shows no outfit to check
 *   4xx/5xx { "error": { "code", "message" }, "request_id" }
 *
 * The photo is only passed to the model, never stored or logged. Reading the
 * answer (coordinates, fixes, refs) is ./answer.ts; guards, daily limits,
 * deadline and retries are shared (_shared/model-handler.ts).
 */
import { z } from "zod";
import { errorResponse, json } from "../_shared/http.ts";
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
} from "../_shared/stylist.ts";
import {
  fitCheckJsonSchema,
  type FitNote,
  knownNotes,
  parseFitCheckAnswer,
  type Point,
  type Verdict,
} from "./answer.ts";
import { buildRetryPrompt, buildSystemPrompt, buildUserPrompt } from "./prompt.ts";

export const MAX_PIECES = 8;
const MAX_BODY_BYTES = MAX_IMAGE_BASE64_CHARS + 64 * 1024;
/** Thinking counts toward the cap; five points are well under a thousand tokens. */
const MAX_OUTPUT_TOKENS = 8192;

export const NOT_AN_OUTFIT_MESSAGE =
  "That photo doesn't show an outfit to check. Try a full-length mirror photo.";

export const FitCheckRequestSchema = z
  .object({
    image: ImageSchema,
    pieces: z.array(CandidateSchema).max(MAX_PIECES),
    profile: ProfileSchema,
    occasion: OccasionSchema.nullable().default(null),
  })
  .strict()
  .superRefine((body, ctx) => {
    checkUniqueRefs(body.pieces.map((piece) => piece.ref), (index) => [
      "pieces",
      index,
      "ref",
    ], ctx);
  });

export type FitCheckRequest = z.infer<typeof FitCheckRequestSchema>;

export type FitCheckDeps = ModelHandlerDeps;

export interface FitCheckSuccess {
  readonly verdict: Verdict;
  readonly headline: string;
  readonly points: Point[];
  readonly fit_notes: FitNote[];
  readonly model: string;
  readonly attempts: number;
  readonly latency_ms: number;
}

export function createFitCheckHandler(
  deps: FitCheckDeps,
): (request: Request, user: AuthedUser) => Promise<Response> {
  const system = buildSystemPrompt();

  return createModelHandler(deps, {
    voice: {
      event: "fit_check",
      feature: "The fit check",
      agent: "The stylist",
      tooLarge: "Image is too large; send ≤ 3 MB.",
      unusable: "The stylist's answer was unusable. Try again.",
      allowance: { feature: "fit_check", noun: "mirror checks" },
    },
    schema: FitCheckRequestSchema,
    maxBodyBytes: MAX_BODY_BYTES,
    plan: (body) => {
      const refs = body.pieces.map((piece) => piece.ref);
      const context = {
        refs: new Set(refs),
        knownNotes: knownNotes([
          ...body.pieces.map((piece) => piece.fit_notes),
          ...body.profile.notes,
        ]),
      };
      const prompt = buildUserPrompt(body);
      return {
        system,
        prompt,
        image: toImageInput(body.image),
        jsonSchema: fitCheckJsonSchema(refs),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        parse: (text) => parseFitCheckAnswer(text, context),
        retryPrompt: (reason) => buildRetryPrompt(prompt, reason),
        refusal: { code: "image_rejected", message: "The stylist refused this photo." },
      };
    },
    respond: (answer, meta, requestId) => {
      if (answer.kind === "not_an_outfit") {
        return errorResponse(422, "not_an_outfit", NOT_AN_OUTFIT_MESSAGE, requestId);
      }
      const payload: FitCheckSuccess = {
        verdict: answer.verdict,
        headline: answer.headline,
        points: answer.points,
        fit_notes: answer.fit_notes,
        ...meta,
      };
      return json(payload, { status: 200, requestId });
    },
    logFields: (answer) =>
      answer.kind === "not_an_outfit" ? { verdict: "not_an_outfit" } : {
        verdict: answer.verdict,
        points: answer.points.length,
        fit_notes: answer.fit_notes.length,
        // Indexes and rule names only: no owner text reaches the log.
        adjustments: answer.adjustments.length > 0
          ? answer.adjustments.join("; ").slice(0, 300)
          : undefined,
      },
  });
}
