import { describe, expect, it } from "vitest";
import { newId } from "../test-support";
import {
  FLAT_LAY_MARGIN,
  FLAT_LAY_SOLO_MARGIN,
  flatLayPiece,
  flatLayPlacements,
  STAGE_ASPECT_RATIO,
} from "./flat-lay-layout";
import type { FlatLayPiece, FlatLayPlacement } from "./flat-lay-layout";
import { garmentScaleSize } from "./garment-scale";
import type { OutfitSlot } from "./outfit-slot";
import { tileFitSize } from "./tile-fit";

describe("Flat-lay layout", () => {
  const coat = flatLayPiece(newId(), "outerwear", 0.78, false, "parka");
  const sweater = flatLayPiece(newId(), "layer", 0.9, false, "quarter-zip");
  const top = flatLayPiece(newId(), "top", 0.95, false, "oxford shirt");
  const bottom = flatLayPiece(newId(), "bottom", 0.52, false, "jeans");
  const shoes = flatLayPiece(newId(), "shoes", 1.7, false, "loafers");

  function bySlot(placements: readonly FlatLayPlacement[]): Map<OutfitSlot, FlatLayPlacement> {
    const result = new Map<OutfitSlot, FlatLayPlacement>();
    for (const placement of placements) {
      if (!result.has(placement.slot)) result.set(placement.slot, placement);
    }
    return result;
  }

  function required(
    placements: ReadonlyMap<OutfitSlot, FlatLayPlacement>,
    slot: OutfitSlot,
  ): FlatLayPlacement {
    const placement = placements.get(slot);
    if (placement === undefined) throw new Error(`no ${slot} placed`);
    return placement;
  }

  /** A placement's size in stage units (height = 1, width = the stage's aspect ratio). */
  function stageSize(placement: FlatLayPlacement): { width: number; height: number } {
    return { width: placement.size.x * STAGE_ASPECT_RATIO, height: placement.size.y };
  }

  const bottomEdge = (placement: FlatLayPlacement) => placement.center.y + placement.size.y / 2;
  const topEdge = (placement: FlatLayPlacement) => placement.center.y - placement.size.y / 2;
  const leftEdge = (placement: FlatLayPlacement) => placement.center.x - placement.size.x / 2;
  const rightEdge = (placement: FlatLayPlacement) => placement.center.x + placement.size.x / 2;

  it("layers cascade from the coat and the bottoms tuck under them", () => {
    const placements = flatLayPlacements([shoes, bottom, top, sweater, coat]);
    const slots = bySlot(placements);
    const outer = required(slots, "outerwear");
    const layer = required(slots, "layer");
    const base = required(slots, "top");
    const pants = required(slots, "bottom");
    const loafers = required(slots, "shoes");

    expect(
      outer.center.x < base.center.x && base.center.x < layer.center.x,
      "coat, top, layer, left to right",
    ).toBe(true);
    expect(
      leftEdge(base) < rightEdge(outer) && leftEdge(layer) < rightEdge(base),
      "each overlaps the one behind",
    ).toBe(true);
    expect(
      outer.zIndex < base.zIndex && base.zIndex < layer.zIndex,
      "each in front of the one behind",
    ).toBe(true);
    expect(
      topEdge(outer) < topEdge(base) && topEdge(base) < topEdge(layer),
      "each a little lower",
    ).toBe(true);
    expect(
      topEdge(pants) < Math.max(bottomEdge(base), bottomEdge(layer)),
      "the waistband tucks under the hem",
    ).toBe(true);
    expect(pants.zIndex < base.zIndex, "the tops hang over the waistband").toBe(true);
    expect(
      Math.abs(pants.center.x - (leftEdge(base) + rightEdge(layer)) / 2),
      "bottoms centered under the tops",
    ).toBeLessThan(1e-9);
    expect(
      leftEdge(loafers) < rightEdge(pants) && rightEdge(loafers) > rightEdge(pants),
      "shoes over the lower right",
    ).toBe(true);
    expect(
      Math.abs(bottomEdge(loafers) - bottomEdge(pants)),
      "shoes stand where the bottoms end",
    ).toBeLessThan(1e-9);
    const zs = placements.map((placement) => placement.zIndex);
    expect(zs, "painted back to front").toEqual([...zs].sort((a, b) => a - b));
  });

  it("a bag sits at the right and small things at the left", () => {
    const bag = flatLayPiece(newId(), "accessory", 1.1, false, "shoulder bag");
    const glasses = flatLayPiece(newId(), "accessory", 2.4, false, "sunglasses");
    const placements = flatLayPlacements([top, bottom, shoes, bag, glasses]);
    const pants = required(bySlot(placements), "bottom");
    const loafers = required(bySlot(placements), "shoes");
    const bagPlacement = placements.find((placement) => placement.pieceId === bag.id);
    const glassesPlacement = placements.find((placement) => placement.pieceId === glasses.id);
    if (bagPlacement === undefined || glassesPlacement === undefined) {
      throw new Error("both accessories are placed");
    }
    expect(
      bagPlacement.center.x > pants.center.x && rightEdge(bagPlacement) > rightEdge(pants),
    ).toBe(true);
    expect(bottomEdge(bagPlacement), "the bag stays clear of the shoes").toBeLessThan(
      topEdge(loafers),
    );
    expect(
      glassesPlacement.center.x < pants.center.x && leftEdge(glassesPlacement) < leftEdge(pants),
    ).toBe(true);
    expect(!top.isBag && bag.isBag && !glasses.isBag).toBe(true);
  });

  it("accessories go under the coat when there is one", () => {
    const beanie = flatLayPiece(newId(), "accessory", 1, false, "beanie");
    const placements = flatLayPlacements([coat, top, bottom, beanie]);
    const outer = required(bySlot(placements), "outerwear");
    const hat = required(bySlot(placements), "accessory");
    expect(topEdge(hat)).toBeGreaterThan(bottomEdge(outer));
    expect(Math.abs(hat.center.x - outer.center.x)).toBeLessThan(1e-9);
  });

  it("pieces stand upright in real proportion", () => {
    const slots = bySlot(flatLayPlacements([coat, sweater, top, bottom, shoes]));
    const jeans = stageSize(required(slots, "bottom"));
    const parka = stageSize(required(slots, "outerwear"));
    const quarterZip = stageSize(required(slots, "layer"));
    const loafers = stageSize(required(slots, "shoes"));
    // jeans 104 cm, parka 88, quarter-zip 68; loafers 30 cm drawn 1.3× larger
    expect(Math.abs(jeans.height / parka.height - 104 / 88)).toBeLessThan(1e-9);
    expect(Math.abs(parka.height / quarterZip.height - 88 / 68)).toBeLessThan(1e-9);
    expect(Math.abs(loafers.width / jeans.height - (30 * 1.3) / 104)).toBeLessThan(1e-9);
    expect(Math.abs(parka.width / parka.height - 0.78), "keeps the cutout's shape").toBeLessThan(
      1e-9,
    );
  });

  it("a single shoe is drawn as an offset pair", () => {
    const single = flatLayPiece(newId(), "shoes", 1.9, true);
    const placements = flatLayPlacements([top, bottom, single]);
    const shoeDraws = placements.filter((placement) => placement.slot === "shoes");
    expect(shoeDraws).toHaveLength(2);
    expect(
      new Set(shoeDraws.map((placement) => placement.id)).size,
      "each drawn copy has its own id",
    ).toBe(2);
    const [behind, inFront] = shoeDraws;
    expect(behind?.center).not.toEqual(inFront?.center);
    expect(behind?.size).toEqual(inFront?.size);
  });

  it("pair rendering is ignored outside the shoe slot", () => {
    const notShoes = flatLayPiece(newId(), "top", 1, true);
    expect(notShoes.drawsAsPair).toBe(false);
  });

  it("the same look always lays out the same", () => {
    const pieces = [coat, top, bottom, shoes];
    expect(flatLayPlacements(pieces)).toEqual(flatLayPlacements([...pieces].reverse()));
  });

  it("every piece stays on stage and the board fills it", () => {
    const accessory = flatLayPiece(newId(), "accessory", 1.2, false, "cap");
    const fullBody = flatLayPiece(newId(), "full_body", 0.48, false, "dress");
    const combos: FlatLayPiece[][] = [
      [coat, sweater, top, bottom, shoes, accessory],
      [top, bottom, shoes, accessory],
      [coat, fullBody, shoes],
      [sweater, fullBody, shoes, accessory],
      [shoes, accessory],
      [top],
    ];
    for (const combo of combos) {
      const placements = flatLayPlacements(combo);
      const label = combo.map((piece) => piece.slot).join(", ");
      const left = Math.min(...placements.map(leftEdge));
      const right = Math.max(...placements.map(rightEdge));
      const topmost = Math.min(...placements.map(topEdge));
      const bottommost = Math.max(...placements.map(bottomEdge));
      expect(
        left >= -1e-9 && right <= 1 + 1e-9 && topmost >= -1e-9 && bottommost <= 1 + 1e-9,
        label,
      ).toBe(true);
      expect(
        Math.abs((left + right) / 2 - 0.5) < 1e-9 &&
          Math.abs((topmost + bottommost) / 2 - 0.5) < 1e-9,
        "centered",
      ).toBe(true);
      const fillsWidth =
        Math.abs(right - left - (1 - (2 * FLAT_LAY_MARGIN) / STAGE_ASPECT_RATIO)) < 1e-6;
      const fillsHeight = Math.abs(bottommost - topmost - (1 - 2 * FLAT_LAY_MARGIN)) < 1e-6;
      expect(combo.length === 1 || fillsWidth || fillsHeight, "fills the stage one way").toBe(true);
    }
  });

  it("a lone piece is centered with room around it", () => {
    const placement = flatLayPlacements([top])[0];
    if (placement === undefined) throw new Error("the piece is placed");
    expect(Math.abs(placement.center.x - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(placement.center.y - 0.5)).toBeLessThan(1e-9);
    expect(placement.size.y).toBeLessThanOrEqual(1 - 2 * FLAT_LAY_SOLO_MARGIN + 1e-9);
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

describe("Garment scale", () => {
  it("subcategories give real sizes with the most specific word first", () => {
    expect(garmentScaleSize("top", "Sweatshirt")).toBe(68);
    expect(garmentScaleSize("top", "oxford shirt")).toBe(78);
    expect(garmentScaleSize("top", "shirt")).toBe(77);
    expect(garmentScaleSize("outerwear", "trench coat")).toBe(110);
    expect(garmentScaleSize("bottom", "mini skirt")).toBe(42);
    expect(garmentScaleSize("accessory", "beanie")).toBe(24);
  });

  it("unknown pieces get their category's usual size", () => {
    expect(garmentScaleSize("bottom", null)).toBe(102);
    expect(garmentScaleSize("shoes", "mules")).toBe(30);
  });
});

describe("Closet tile fit", () => {
  it("wide pieces and tall pieces cover the same area", () => {
    const shoes = tileFitSize(1.6, 160, 148);
    const coat = tileFitSize(0.78, 160, 148);
    expect(Math.abs(shoes.width * shoes.height - coat.width * coat.height)).toBeLessThan(1e-6);
    expect(Math.abs(shoes.width / shoes.height - 1.6)).toBeLessThan(1e-9);
  });

  it("extreme shapes stay inside the tile", () => {
    const belt = tileFitSize(6, 160, 148);
    expect(belt.width).toBe(160);
    const scarf = tileFitSize(0.2, 160, 148);
    expect(scarf.height).toBe(148);
    expect(tileFitSize(Number.NaN, 100, 100).width).toBe(tileFitSize(1, 100, 100).width);
  });
});
