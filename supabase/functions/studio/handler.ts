import { decodeBase64 } from "@std/encoding/base64";
import { z } from "zod";
import { json } from "../_shared/http.ts";
import { ModelError, type VisionModel } from "../_shared/llm/types.ts";
import {
  createModelHandler,
  ImageSchema,
  type ModelHandlerDeps,
  toImageInput,
} from "../_shared/model-handler.ts";

const id = "@cf/black-forest-labs/flux-2-klein-4b";
const prompt =
  "Reshoot the exact clothing item in the reference as a premium online store product photograph. Upright front view, flat lay, centered with clear white space on all sides, complete silhouette. Arrange sleeves neatly, straighten the hem, steam out accidental wrinkles. Remove hanger, clips, floor and props. Preserve exact color, proportions, fabric grain, stitching, pockets, print, lettering and logos. Keep the original number of items. Soft even studio lighting, pure solid white background, no shadows, no people, no added labels or text.";

// Only compact JPEGs from the review screen. Read the frame before reserving quota.
function compact(data: string): boolean {
  try {
    const b = decodeBase64(data);
    if (b[0] !== 255 || b[1] !== 216) return false;
    const view = new DataView(b.buffer, b.byteOffset, b.length);
    for (let i = 2; i < b.length;) {
      if (b[i] !== 255) return false;
      const marker = b[i + 1], size = view.getUint16(i + 2);
      if (size < 2 || i + 2 + size > b.length) return false;
      if (marker === 192 || marker === 194) {
        const h = view.getUint16(i + 5), w = view.getUint16(i + 7);
        return size >= 8 && h > 0 && w > 0 && Math.max(h, w) < 512;
      }
      i += size + 2;
    }
  } catch {
    return false;
  }
  return false;
}
export function studioModel(
  account?: string,
  token?: string,
  send: typeof fetch = fetch,
): VisionModel {
  if (!account || !token || !/^[a-f0-9]{32}$/i.test(account)) throw new Error("Studio is disabled");
  return {
    id,
    async generateStructured(req) {
      const form = new FormData();
      form.set("prompt", prompt);
      form.set("width", "512");
      form.set("height", "512");
      form.set(
        "input_image_0",
        new Blob([new Uint8Array(decodeBase64(req.image!.base64))], { type: "image/jpeg" }),
        "piece.jpg",
      );
      try {
        const r = await send(
          "https://api.cloudflare.com/client/v4/accounts/" + account + "/ai/run/" + id,
          {
            method: "POST",
            headers: { Authorization: "Bearer " + token },
            body: form,
            signal: req.signal,
          },
        );
        if (!r.ok) {
          throw new ModelError(
            r.status === 429
              ? "rate_limited"
              : r.status === 401 || r.status === 403
              ? "misconfigured"
              : "unavailable",
            "Studio request failed",
            { status: r.status },
          );
        }
        const body = await r.json();
        const image = body?.result?.image ?? body?.image;
        if (
          typeof image !== "string" || image.length > 6000000 ||
          !/^([/]9j[/]|iVBORw0KGgo|UklGR)/.test(image)
        ) throw new ModelError("blocked", "No usable studio photo");
        return { model: id, text: image };
      } catch (error) {
        if (error instanceof ModelError) throw error;
        throw new ModelError(
          req.signal?.aborted ? "timeout" : "unavailable",
          "Studio did not respond",
        );
      }
    },
  };
}
export function createStudioHandler(deps: ModelHandlerDeps): ReturnType<typeof createModelHandler> {
  return createModelHandler(deps, {
    voice: {
      event: "studio",
      feature: "Studio",
      agent: "Studio",
      tooLarge: "Choose a smaller photo.",
      unusable: "Keep the original photo.",
      allowance: {
        feature: "tag_item",
        noun: "AI tags and reshoots",
        meanwhile: "You can keep the original.",
      },
    },
    schema: z.object({
      image: ImageSchema.refine((i) => i.mime_type === "image/jpeg" && compact(i.data)),
    }).strict(),
    maxBodyBytes: 512 * 1024,
    plan: (body) => ({
      system: "",
      prompt,
      jsonSchema: {},
      image: toImageInput(body.image),
      singleAttempt: true,
      parse: (text) => ({ ok: true as const, value: text }),
      retryPrompt: () => prompt,
    }),
    respond: (image, meta, requestId) => json({ image, ...meta }, { status: 200, requestId }),
  });
}
