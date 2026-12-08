import { describe, expect, it } from "vitest";
import { FIT_CHECK_MAX_PIECES, FIT_PROFILE_MAX_NOTES, makeFitPoint, makeLook } from "../../core";
import type { FitPoint, Item } from "../../core";
import { testItem } from "../../core/test-support";
import {
  appendingFitNote,
  defaultPieceIds,
  ITEM_FIT_NOTES_LIMIT,
  noteTarget,
  piecesByCategory,
  pinInset,
  pinLabel,
  pointKindLabel,
  pointsSummary,
  profileWithNote,
  togglePiece,
} from "./fitCheckRules";

function point(overrides: Partial<FitPoint> = {}): FitPoint {
  return makeFitPoint({
    number: 1,
    x: 0.5,
    y: 0.3,
    kind: "works",
    title: "Shoulders sit clean",
    detail: "Seams land where they should.",
    fix: null,
    itemId: null,
    ...overrides,
  });
}

describe("appendingFitNote", () => {
  it("starts the piece's notes when there are none", () => {
    expect(appendingFitNote("Runs long", null)).toBe("Runs long");
    expect(appendingFitNote("Runs long", "   ")).toBe("Runs long");
  });

  it("joins with a semicolon, or a space after a full stop or semicolon", () => {
    expect(appendingFitNote("crops short on me", "Runs long")).toBe("Runs long; crops short on me");
    expect(appendingFitNote("Size down.", "Runs big. ")).toBe("Runs big. Size down.");
    expect(appendingFitNote("tuck it", "Boxy;")).toBe("Boxy; tuck it");
  });

  it("doesn't repeat a note that's already there, in any case", () => {
    expect(appendingFitNote("runs LONG", "Sleeves runs long; boxy")).toBe(
      "Sleeves runs long; boxy",
    );
  });

  it("stays under the column's limit", () => {
    const existing = "x".repeat(ITEM_FIT_NOTES_LIMIT - 3);
    const joined = appendingFitNote("Sits best with a front tuck.", existing);
    expect(joined).toHaveLength(ITEM_FIT_NOTES_LIMIT);
    expect(joined.startsWith(`${existing}; S`)).toBe(true);
  });
});

describe("profileWithNote", () => {
  const profile = { heightCm: 180, notes: ["Long torso"], basePhotoPaths: ["a.jpg"] };

  it("adds the note and keeps the rest of the profile", () => {
    expect(profileWithNote(profile, "Size down in knits")).toEqual({
      heightCm: 180,
      notes: ["Long torso", "Size down in knits"],
      basePhotoPaths: ["a.jpg"],
    });
  });

  it("returns the same profile when the note is already there", () => {
    expect(profileWithNote(profile, " long torso")).toBe(profile);
  });

  it("returns null when the profile is full", () => {
    const notes = Array.from({ length: FIT_PROFILE_MAX_NOTES }, (_, i) => `Note ${i}`);
    expect(profileWithNote({ ...profile, notes }, "One more")).toBeNull();
  });
});

describe("togglePiece", () => {
  it("adds in the order picked and removes", () => {
    expect(togglePiece(["a"], "b")).toEqual(["a", "b"]);
    expect(togglePiece(["a", "b"], "a")).toEqual(["b"]);
  });

  it("adds nothing past the most a check reads", () => {
    const full = Array.from({ length: FIT_CHECK_MAX_PIECES }, (_, i) => `id${i}`);
    expect(togglePiece(full, "another")).toBe(full);
    expect(togglePiece(full, "id0")).toHaveLength(FIT_CHECK_MAX_PIECES - 1);
  });
});

describe("defaultPieceIds", () => {
  const top = testItem("Oatmeal crewneck", "top");
  const bottom = testItem("Wide trousers", "bottom");
  const shoes = testItem("Loafers", "shoes");
  const worn = makeLook({ top: top.id, bottom: bottom.id });
  const onStage = makeLook({ top: top.id, shoes: shoes.id });
  const all = (_id: string) => true;

  it("prefers the look you logged today, then the one on Today", () => {
    expect(defaultPieceIds(worn, onStage, all)).toEqual([top.id, bottom.id]);
    expect(defaultPieceIds(null, onStage, all)).toEqual([top.id, shoes.id]);
    expect(defaultPieceIds(null, null, all)).toEqual([]);
  });

  it("drops pieces that no longer exist", () => {
    expect(defaultPieceIds(worn, null, (id) => id !== bottom.id)).toEqual([top.id]);
  });
});

describe("piecesByCategory", () => {
  it("groups in category order, skipping empty ones and keeping closet order", () => {
    const shoes = testItem("Loafers", "shoes");
    const tee = testItem("White tee", "top");
    const knit = testItem("Knit", "top");
    const jeans = testItem("Jeans", "bottom");
    const groups = piecesByCategory([shoes, tee, jeans, knit]);
    expect(groups.map((group) => group.category)).toEqual(["top", "bottom", "shoes"]);
    expect(groups[0]?.items).toEqual([tee, knit]);
  });
});

describe("noteTarget", () => {
  const item = testItem("Oatmeal crewneck", "top");
  const find = (id: string): Item | undefined => (id === item.id ? item : undefined);

  it("names the piece, your profile, or a piece that's gone", () => {
    expect(noteTarget({ itemId: item.id, note: "x" }, find)).toBe("Oatmeal crewneck");
    expect(noteTarget({ itemId: null, note: "x" }, find)).toBe("your fit profile");
    expect(noteTarget({ itemId: "missing", note: "x" }, find)).toBe("this piece");
  });
});

describe("pins", () => {
  it("keeps pins on the photo at the edges", () => {
    expect(pinInset(0)).toBe(0.05);
    expect(pinInset(1)).toBe(0.95);
    expect(pinInset(0.4)).toBe(0.4);
  });

  it("announce their number and title", () => {
    expect(pinLabel(point())).toBe("1, Shoulders sit clean");
    expect(pinLabel(point({ number: 2, title: "Watch the hem line" }))).toBe(
      "2, Watch the hem line",
    );
  });

  it("say which kind a point is in words", () => {
    expect(pointKindLabel("issue")).toBe("To fix");
    expect(pointKindLabel("works")).toBe("Works");
    expect(pointsSummary(1)).toBe("1 numbered point");
    expect(pointsSummary(3)).toBe("3 numbered points");
  });
});
