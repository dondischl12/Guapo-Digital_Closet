import { describe, expect, it } from "vitest";
import { newId } from "../test-support";
import { aspectFit, flatLayPiece, flatLayPlacements } from "./flat-lay-layout";
import type { FlatLayPiece } from "./flat-lay-layout";

describe("Flat-lay layout", () => {
  const coat = flatLayPiece(newId(), "outerwear", 0.78);
  const top = flatLayPiece(newId(), "top", 1.05);
  const bottom = flatLayPiece(newId(), "bottom", 0.52);
  const shoes = flatLayPiece(newId(), "shoes", 1.7);

  it("the signature look follows the Atelier spec", () => {
    const placements = flatLayPlacements([shoes, bottom, top, coat], { jitter: false });
    const bySlot = new Map(placements.map((placement) => [placement.slot, placement]));

    const outerwear = bySlot.get("outerwear");
    const topPlacement = bySlot.get("top");
    const bottomPlacement = bySlot.get("bottom");
    const shoePlacement = bySlot.get("shoes");
    if (!outerwear || !topPlacement || !bottomPlacement || !shoePlacement) {
      throw new Error("every slot is placed");
    }

    expect(outerwear.rotationDegrees).toBe(-7);
    expect(topPlacement.rotationDegrees).toBe(6);
    expect(bottomPlacement.rotationDegrees).toBe(-3);
    expect(outerwear.center.x < 0.5 && outerwear.center.y < 0.5, "outerwear top-left").toBe(true);
    expect(topPlacement.center.x > 0.5 && topPlacement.center.y < 0.5, "top top-right").toBe(true);
    expect(bottomPlacement.center.y > 0.5, "bottoms below").toBe(true);
    expect(shoePlacement.center.x > 0.7 && shoePlacement.center.y > 0.7, "shoes bottom-right").toBe(
      true,
    );
    expect(
      placements.map((placement) => placement.slot),
      "painted back to front",
    ).toEqual(["outerwear", "bottom", "top", "shoes"]);
  });

  it("a single shoe is drawn as an offset pair", () => {
    const single = flatLayPiece(newId(), "shoes", 1.9, true);
    const placements = flatLayPlacements([top, bottom, single], { jitter: false });
    const shoeDraws = placements.filter((placement) => placement.slot === "shoes");
    expect(shoeDraws).toHaveLength(2);
    expect(
      new Set(shoeDraws.map((placement) => placement.id)).size,
      "each drawn copy has its own id",
    ).toBe(2);
    expect(shoeDraws.map((placement) => placement.rotationDegrees)).toEqual([-12, -4]);
    expect(shoeDraws.every((placement) => placement.pieceId === single.id)).toBe(true);
  });

  it("pair rendering is ignored outside the shoe slot", () => {
    const notShoes = flatLayPiece(newId(), "top", 1, true);
    expect(notShoes.drawsAsPair).toBe(false);
  });

  it("sizes preserve aspect ratio and fit the box", () => {
    for (const aspect of [0.3, 0.52, 1.0, 1.7, 3.0]) {
      const size = aspectFit(aspect, { x: 0.4, y: 0.5 }, 0.9);
      const pixelAspect = (size.x * 0.9) / size.y;
      expect(Math.abs(pixelAspect - aspect)).toBeLessThan(0.0001);
      expect(size.x <= 0.4 + 1e-9 && size.y <= 0.5 + 1e-9).toBe(true);
      expect(
        Math.abs(size.x - 0.4) < 1e-9 || Math.abs(size.y - 0.5) < 1e-9,
        "touches one side of the box",
      ).toBe(true);
    }
  });

  it("jitter is small and deterministic", () => {
    const pieces = [coat, top, bottom, shoes];
    const first = flatLayPlacements(pieces);
    const again = flatLayPlacements([...pieces].reverse());
    const plain = flatLayPlacements(pieces, { jitter: false });
    expect(first, "same look, same layout, regardless of input order").toEqual(again);
    expect(first).toHaveLength(plain.length);
    first.forEach((jittered, index) => {
      const base = plain[index];
      if (base === undefined) throw new Error("same length");
      expect(Math.abs(jittered.rotationDegrees - base.rotationDegrees)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(jittered.center.x - base.center.x)).toBeLessThanOrEqual(0.012);
      expect(Math.abs(jittered.center.y - base.center.y)).toBeLessThanOrEqual(0.012);
    });
  });

  it("every piece stays on stage", () => {
    const accessory = flatLayPiece(newId(), "accessory", 1.2);
    const fullBody = flatLayPiece(newId(), "full_body", 0.48);
    const combos: FlatLayPiece[][] = [
      [coat, top, bottom, shoes, accessory],
      [top, bottom, shoes, accessory],
      [coat, fullBody, shoes],
      [fullBody, shoes, accessory],
      [top],
    ];
    for (const combo of combos) {
      for (const placement of flatLayPlacements(combo)) {
        const { center, size, slot } = placement;
        expect(center.x - size.x / 2, `${slot} left edge`).toBeGreaterThan(-0.05);
        expect(center.x + size.x / 2, `${slot} right edge`).toBeLessThan(1.05);
        expect(center.y - size.y / 2, `${slot} top edge`).toBeGreaterThan(-0.05);
        expect(center.y + size.y / 2, `${slot} bottom edge`).toBeLessThan(1.05);
      }
    }
  });

  it("a lone piece is centered", () => {
    const placement = flatLayPlacements([top], { jitter: false })[0];
    expect(placement?.center).toEqual({ x: 0.5, y: 0.5 });
  });

  it("bad aspect ratios fall back to square", () => {
    expect(flatLayPiece(newId(), "top", Number.NaN).aspectRatio).toBe(1);
    expect(flatLayPiece(newId(), "top", 0).aspectRatio).toBe(1);
  });

  // Beyond the Swift suite.

  it("no pieces, no placements", () => {
    expect(flatLayPlacements([])).toEqual([]);
  });
});
