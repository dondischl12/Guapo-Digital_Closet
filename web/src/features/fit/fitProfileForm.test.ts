import { describe, expect, it } from "vitest";
import { FIT_PROFILE_MAX_NOTES } from "../../core";
import {
  clampHeight,
  draftDiffers,
  FIT_NOTE_SUGGESTIONS,
  imperialHeight,
  remainingSuggestions,
  spokenImperialHeight,
  typedHeight,
  withNote,
  withoutNote,
} from "./fitProfileForm";

const fullNotes = Array.from({ length: FIT_PROFILE_MAX_NOTES }, (_, i) => `Note ${i + 1}`);

describe("height", () => {
  it("shows feet and inches the way the app does", () => {
    expect(imperialHeight(180)).toBe("5′11″");
    expect(imperialHeight(183)).toBe("6′0″");
    expect(imperialHeight(152)).toBe("5′0″");
    expect(imperialHeight(100)).toBe("3′3″");
  });

  it("spells feet and inches out for screen readers", () => {
    expect(spokenImperialHeight(183)).toBe("6 feet 0 inches");
    expect(spokenImperialHeight(155)).toBe("5 feet 1 inch");
  });

  it("holds stepped heights inside the profile's range", () => {
    expect(clampHeight(99)).toBe(100);
    expect(clampHeight(251)).toBe(250);
    expect(clampHeight(175.4)).toBe(175);
  });

  it("commits a typed height only once it's whole and in range", () => {
    expect(typedHeight("183")).toBe(183);
    expect(typedHeight(" 190 ")).toBe(190);
    expect(typedHeight("18")).toBeNull();
    expect(typedHeight("099")).toBeNull();
    expect(typedHeight("300")).toBeNull();
    expect(typedHeight("1830")).toBeNull();
    expect(typedHeight("")).toBeNull();
    expect(typedHeight("1.8")).toBeNull();
  });
});

describe("notes", () => {
  it("adds a trimmed note at the end", () => {
    expect(withNote(["Long torso"], "  long arms ")).toEqual(["Long torso", "long arms"]);
  });

  it("ignores blanks, repeats in any case, and a full list, keeping the same array", () => {
    const notes = ["Long torso"];
    expect(withNote(notes, "   ")).toBe(notes);
    expect(withNote(notes, "LONG TORSO ")).toBe(notes);
    expect(withNote(fullNotes, "One more")).toBe(fullNotes);
  });

  it("removes by position", () => {
    expect(withoutNote(["a", "b", "c"], 1)).toEqual(["a", "c"]);
    expect(withoutNote(["a"], 3)).toEqual(["a"]);
  });

  it("offers only the suggestions not yet added, and none once full", () => {
    const remaining = remainingSuggestions(["long TORSO", "Something else"]);
    expect(remaining).not.toContain("Long torso");
    expect(remaining).toHaveLength(FIT_NOTE_SUGGESTIONS.length - 1);
    expect(remainingSuggestions(fullNotes)).toEqual([]);
  });
});

describe("draftDiffers", () => {
  const profile = { heightCm: 180, notes: ["Long torso"], basePhotoPaths: [] };

  it("is false for the same height and notes", () => {
    expect(draftDiffers({ heightCm: 180, notes: ["Long torso"] }, profile)).toBe(false);
  });

  it("notices height, added, removed and reordered notes", () => {
    expect(draftDiffers({ heightCm: 181, notes: ["Long torso"] }, profile)).toBe(true);
    expect(draftDiffers({ heightCm: null, notes: ["Long torso"] }, profile)).toBe(true);
    expect(draftDiffers({ heightCm: 180, notes: [] }, profile)).toBe(true);
    expect(draftDiffers({ heightCm: 180, notes: ["long torso"] }, profile)).toBe(true);
    expect(
      draftDiffers({ heightCm: 180, notes: ["b", "a"] }, { ...profile, notes: ["a", "b"] }),
    ).toBe(true);
  });
});
