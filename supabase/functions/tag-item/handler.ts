/**
 * tag-item: image in, validated garment tags out.
 *
 *   POST /functions/v1/tag-item
 *   { "image": { "mime_type": "image/jpeg", "data": "<base64>" } }
 *
 *   200 { "tags": ItemTags, "model": string, "attempts": number, "latency_ms": number }
 *   4xx/5xx { "error": { "code", "message" }, "request_id" }
 *
 * Guards, daily allowances, deadline and retries live in _shared/model-handler.ts;
 * this file is what's particular to tagging.
 */
import { z } from "zod";
import { json } from "../_shared/http.ts";
import { type ItemTags, itemTagsJsonSchema, parseTags } from "../_shared/item-tags.ts";
import {
  type AuthedUser,
  createModelHandler,
  ImageSchema,
  MAX_IMAGE_BASE64_CHARS,
  type ModelHandlerDeps,
  toImageInput,
} from "../_shared/model-handler.ts";
import { buildRetryPrompt, buildSystemPrompt, USER_PROMPT } from "./prompt.ts";

export { DEADLINE_MS, MAX_IMAGE_BASE64_CHARS, MIN_ATTEMPT_MS } from "../_shared/model-handler.ts";
export type { AuthedUser };

const MAX_BODY_BYTES = MAX_IMAGE_BASE64_CHARS + 4 * 1024;

export const TagItemRequestSchema = z.object({ image: ImageSchema }).strict();

export type TagItemDeps = ModelHandlerDeps;

export interface TagItemSuccess {
  readonly tags: ItemTags;
  readonly model: string;
  readonly attempts: number;
  readonly latency_ms: number;
}

export function createTagItemHandler(
  deps: TagItemDeps,
): (request: Request, user: AuthedUser) => Promise<Response> {
  const system = buildSystemPrompt();
  const jsonSchema = itemTagsJsonSchema();

  return createModelHandler(deps, {
    voice: {
      event: "tag_item",
      feature: "Tagging",
      agent: "The tagger",
      tooLarge: "Image is too large; send ≤ 3 MB.",
      unusable: "The tagger's answer was unusable. Try again, or fill the tags in by hand.",
      allowance: {
        feature: "tag_item",
        noun: "AI tags",
        meanwhile: "You can still add pieces and fill in the tags yourself.",
      },
    },
    schema: TagItemRequestSchema,
    maxBodyBytes: MAX_BODY_BYTES,
    plan: (body) => ({
      system,
      prompt: USER_PROMPT,
      image: toImageInput(body.image),
      jsonSchema,
      parse: (text) => {
        const outcome = parseTags(text);
        return outcome.ok ? { ok: true, value: outcome.tags } : outcome;
      },
      retryPrompt: buildRetryPrompt,
    }),
    respond: (tags, meta, requestId) => {
      const payload: TagItemSuccess = { tags, ...meta };
      return json(payload, { status: 200, requestId });
    },
  });
}
