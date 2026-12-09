import { describe, expect, it } from "vitest";
import { decodeLook, encodeLook, looksEqual, makeLook } from "../looks/look";
import { weatherWire } from "../styling/weather";
import type { WeatherBrief } from "../styling/weather";
import { newId, TEST_TODAY, testItem } from "../test-support";
import { DecodingError } from "../support/wire";
import { decodeItemRow, encodeItemInsert, encodeItemUpdate } from "./item";
import type { Item } from "./item";
import {
  decodeEdgeFunctionError,
  decodeItemTags,
  decodeTagItemResponse,
  encodeItemTags,
  encodeTagItemRequest,
  PHOTO_EDGES,
  quarterTurnsToUpright,
} from "./item-tags";
import type { ItemTags } from "./item-tags";
import {
  cutoutPhotoPath,
  decodeWearStatsRows,
  encodeFitProfileUpsert,
  encodeLogWearParams,
  originalPhotoPath,
} from "./records";

/** Round-trips through JSON text, so the assertions see exactly what goes over the wire. */
function json(value: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

describe("Wire formats", () => {
  it("decodes a PostgREST item row", () => {
    const row = JSON.parse(`{
      "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "owner_id": "11111111-1111-4111-8111-111111111111",
      "created_at": "2026-12-07T15:04:05Z",
      "updated_at": "2026-12-07T15:04:05Z",
      "image_path": "11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/original.jpg",
      "cutout_path": "11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cutout.png",
      "name": "Oatmeal crewneck",
      "category": "top",
      "subcategory": "crewneck",
      "colors": ["oatmeal", "cream"],
      "pattern": "textured",
      "formality": 2,
      "seasons": ["fall", "winter"],
      "warmth": 4,
      "fit": "relaxed",
      "vibe": ["minimal"],
      "fabric": "wool blend",
      "brand": null,
      "fit_notes": "Crops short on me",
      "status": "laundry",
      "single_shoe": false,
      "ai_tags": {"name": "Oatmeal crewneck"},
      "embedding": null
    }`) as unknown;
    const item = decodeItemRow(row);
    expect(item.name).toBe("Oatmeal crewneck");
    expect(item.category).toBe("top");
    expect(item.colors).toEqual(["oatmeal", "cream"]);
    expect(item.vibes).toEqual(["minimal"]);
    expect(item.status).toBe("laundry");
    expect(item.fitNotes).toBe("Crops short on me");
    expect(item.brand).toBeNull();
    // Beyond the Swift test: the timestamp is an instant in milliseconds.
    expect(item.createdAt).toBe(Date.UTC(2026, 11, 7, 15, 4, 5));
  });

  it("unknown taxonomy values degrade instead of failing", () => {
    const item = decodeItemRow({
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      image_path: "a",
      cutout_path: "b",
      name: "Mystery",
      category: "top",
      colors: ["chartreuse", "black"],
      pattern: "paisley",
      seasons: ["monsoon", "fall"],
      fit: "baggy",
      vibe: ["cottagecore"],
      status: "available",
    });
    expect(item.colors).toEqual(["black"]);
    expect(item.pattern).toBeNull();
    expect(item.seasons).toEqual(["fall"]);
    expect(item.fit).toBeNull();
    expect(item.vibes).toEqual([]);
  });

  it("an unknown category is still an error", () => {
    const row = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      image_path: "a",
      cutout_path: "b",
      name: "Hat",
      category: "hat",
      colors: ["black"],
    };
    expect(() => decodeItemRow(row)).toThrow(DecodingError);
  });

  it("update encodes cleared fields as null", () => {
    const item: Item = {
      ...testItem("Navy overshirt", "top", { colors: ["navy"] }),
      brand: null,
      fitNotes: null,
    };
    const body = json(encodeItemUpdate(item));
    expect(body).toHaveProperty("brand", null);
    expect(body).toHaveProperty("fit_notes", null);
    expect(body["vibe"]).toEqual([]);
    expect(body, "updates never rewrite the primary key").not.toHaveProperty("id");
    expect(body, "updates never move photos").not.toHaveProperty("image_path");
    expect(body).not.toHaveProperty("created_at");
  });

  it("insert carries paths and AI tags but not timestamps", () => {
    const item = testItem("Oatmeal crewneck", "top", { colors: ["oatmeal"] });
    const tags: ItemTags = {
      name: "Oatmeal crewneck",
      category: "top",
      subcategory: "crewneck",
      colors: ["oatmeal"],
      pattern: "textured",
      formality: 2,
      seasons: ["fall"],
      warmth: 4,
      fit: "relaxed",
      vibes: ["minimal"],
      fabric: "wool blend",
      brand: null,
    };
    const body = json(encodeItemInsert(item, tags));
    // Swift's default encoder writes `uuidString` (uppercase); ids here are
    // lowercase throughout, which Postgres reads the same.
    expect(body["id"]).toBe(item.id);
    expect(body["cutout_path"]).toBe(item.cutoutPath);
    expect(body).not.toHaveProperty("created_at");
    expect(body, "owner_id comes from auth.uid()").not.toHaveProperty("owner_id");
    const aiTags = body["ai_tags"] as Record<string, unknown>;
    expect(aiTags["vibe"]).toEqual(["minimal"]);
  });

  it("decodes a tag-item response", () => {
    const decoded = decodeTagItemResponse(
      JSON.parse(`{"tags": {"name": "Long charcoal coat", "category": "outerwear", "subcategory": "overcoat",
        "colors": ["charcoal"], "pattern": "solid", "formality": 4, "seasons": ["fall", "winter"], "warmth": 5,
        "fit": "relaxed", "vibe": ["minimal", "tailored"], "fabric": "wool blend", "brand": null},
       "model": "gemini-3.5-flash-lite", "attempts": 1, "latency_ms": 1840}`) as unknown,
    );
    expect(decoded.tags.category).toBe("outerwear");
    expect(decoded.tags.vibes).toEqual(["minimal", "tailored"]);
    expect(decoded.latencyMs).toBe(1840);
  });

  // Beyond the Swift suite: `top_edge` is new on the wire.

  it("reads which edge a piece's top faces, leniently, and writes it only when known", () => {
    const base = {
      name: "Grey hoodie",
      category: "top",
      subcategory: "hoodie",
      colors: ["grey"],
      pattern: "solid",
      formality: 1,
      seasons: ["fall"],
      warmth: 3,
      fit: "relaxed",
      vibe: ["streetwear"],
      fabric: "cotton fleece",
      brand: null,
    };
    const sideways = decodeItemTags({ ...base, top_edge: "left" });
    expect(sideways.topEdge).toBe("left");
    expect(json(encodeItemTags(sideways))["top_edge"]).toBe("left");
    expect(decodeItemTags(base).topEdge, "an older server sends none").toBeNull();
    expect(decodeItemTags({ ...base, top_edge: "diagonal" }).topEdge).toBeNull();
    expect(json(encodeItemTags(decodeItemTags(base)))).not.toHaveProperty("top_edge");
    expect(PHOTO_EDGES.map(quarterTurnsToUpright)).toEqual([0, 3, 2, 1]);
  });

  it("the tag request is plain base64 JPEG", () => {
    const body = json(encodeTagItemRequest(new Uint8Array([0xff, 0xd8, 0xff])));
    const image = body["image"] as Record<string, unknown>;
    expect(image["mime_type"]).toBe("image/jpeg");
    expect(image["data"]).toBe("/9j/");
  });

  it("decodes Edge Function errors", () => {
    const error = decodeEdgeFunctionError({
      error: { code: "rate_limited", message: "Try again shortly." },
      request_id: "r-1",
    });
    expect(error.error.code).toBe("rate_limited");
    expect(error.requestId).toBe("r-1");
  });

  it("wear stats decode from the view", () => {
    const stats = decodeWearStatsRows([
      {
        item_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        wear_count: 3,
        last_worn_on: "2026-11-30",
      },
      { item_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", wear_count: 0, last_worn_on: null },
    ]);
    expect(stats[0]?.lastWornOn).toBe("2026-11-30");
    expect(stats[1]?.lastWornOn).toBeNull();
  });

  it("log_wear params match the RPC signature", () => {
    const body = json(encodeLogWearParams(["AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"], TEST_TODAY));
    expect(body["p_item_ids"]).toEqual(["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]);
    expect(body["p_worn_on"]).toBe("2026-12-07");
    expect(body).toHaveProperty("p_occasion", null);
    expect(body, "a plain wear keeps the 'manual' default").not.toHaveProperty("p_source");
    expect(body).not.toHaveProperty("p_name");
    expect(body).not.toHaveProperty("p_reason");
    expect(body).not.toHaveProperty("p_weather");
  });

  it("log_wear carries a styled look's details", () => {
    const brief: WeatherBrief = {
      lowC: 6,
      highC: 11,
      wet: true,
      windy: false,
      wetFrom: null,
      summary: "6–11° · rain",
    };
    const body = json(
      encodeLogWearParams([newId()], TEST_TODAY, {
        occasion: "going_out",
        name: "Night shift",
        reason: "r".repeat(500),
        generated: true,
        weather: weatherWire(brief),
      }),
    );
    expect(body["p_occasion"]).toBe("going_out");
    expect(body["p_name"]).toBe("Night shift");
    expect((body["p_reason"] as string).length).toBe(400);
    expect(body["p_source"]).toBe("generated");
    const weatherBody = body["p_weather"] as Record<string, unknown>;
    expect(weatherBody["summary"]).toBe("6–11° · rain");
    expect(weatherBody["wet"]).toBe(true);
  });

  it("looks encode by slot name", () => {
    const top = newId();
    const dress = newId();
    const look = makeLook({ top, full_body: dress });
    const body = json(encodeLook(look));
    expect(body, "full body replaces the top").toEqual({ full_body: dress });
    expect(looksEqual(decodeLook(JSON.parse(JSON.stringify(encodeLook(look)))), look)).toBe(true);
  });

  it("fit profile upsert drops blank notes", () => {
    const owner = newId();
    const body = json(
      encodeFitProfileUpsert(owner, {
        heightCm: 183,
        notes: ["Long torso", "  ", " Prefer relaxed tops "],
        basePhotoPaths: [],
      }),
    );
    expect(body["owner_id"]).toBe(owner.toLowerCase());
    expect(body["notes"]).toEqual(["Long torso", "Prefer relaxed tops"]);
    expect(body, "try-on photos are untouched").not.toHaveProperty("base_photo_paths");
  });

  it("storage paths are lowercase and owner scoped", () => {
    const owner = "11111111-AAAA-4AAA-8AAA-111111111111";
    const item = "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB";
    expect(cutoutPhotoPath(owner, item)).toBe(
      "11111111-aaaa-4aaa-8aaa-111111111111/items/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cutout.png",
    );
    expect(originalPhotoPath(owner, item).endsWith("/original.jpg")).toBe(true);
  });

  // Beyond the Swift suite: the TypeScript decoders also normalize ids, and a
  // row whose timestamp is not a date is an error rather than a silent "now".

  it("ids are read as lowercase", () => {
    const item = decodeItemRow({
      id: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
      image_path: "a",
      cutout_path: "b",
      name: "Tee",
      category: "top",
    });
    expect(item.id).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(item.colors).toEqual([]);
    expect(item.status).toBe("available");
  });

  it("a malformed timestamp is an error", () => {
    expect(() =>
      decodeItemRow({
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        created_at: "yesterday",
        image_path: "a",
        cutout_path: "b",
        name: "Tee",
        category: "top",
      }),
    ).toThrow(DecodingError);
  });
});
