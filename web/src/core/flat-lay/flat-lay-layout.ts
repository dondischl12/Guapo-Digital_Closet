import type { Uuid } from "../support/wire";
import { garmentScaleAxis, garmentScaleIsBag, garmentScaleSize } from "./garment-scale";
import { slotCategory, slotOrder } from "./outfit-slot";
import type { OutfitSlot } from "./outfit-slot";

/** A point or size as fractions of the stage (0…1 on each axis). */
export interface UnitPair {
  readonly x: number;
  readonly y: number;
}

/** One garment to lay out. */
export interface FlatLayPiece {
  readonly id: Uuid;
  readonly slot: OutfitSlot;
  /** Cutout width ÷ height in pixels. Unknown → 1. */
  readonly aspectRatio: number;
  /** Draw this cutout twice as an offset pair (single-shoe photos). */
  readonly drawsAsPair: boolean;
  /** Real-life size in centimetres, from `garment-scale.ts`. */
  readonly realSize: number;
  /** A bag sits at the side of the board; smaller accessories elsewhere. */
  readonly isBag: boolean;
}

/**
 * A piece with a usable aspect ratio, drawn as a pair only when it's shoes,
 * sized from its subcategory.
 */
export function flatLayPiece(
  id: Uuid,
  slot: OutfitSlot,
  aspectRatio: number,
  drawsAsPair = false,
  subcategory: string | null = null,
): FlatLayPiece {
  return {
    id: id.toLowerCase(),
    slot,
    aspectRatio: Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1,
    drawsAsPair: drawsAsPair && slot === "shoes",
    realSize: garmentScaleSize(slotCategory(slot), subcategory),
    isBag: slot === "accessory" && garmentScaleIsBag(subcategory),
  };
}

/** Where and how to draw one cutout on the stage. */
export interface FlatLayPlacement {
  /** Unique per drawn image: a shoe pair yields two placements for one piece. */
  readonly id: string;
  readonly pieceId: Uuid;
  readonly slot: OutfitSlot;
  /** Center, as fractions of stage width and height. */
  readonly center: UnitPair;
  /** Size, as fractions of stage width and height (already aspect-fit). */
  readonly size: UnitPair;
  readonly zIndex: number;
}

/** Stage width ÷ height, from the mockup. */
export const STAGE_ASPECT_RATIO = 0.9;

/** Space between pieces that don't touch, in centimetres. */
const GAP = 4.0;
/** How much of the piece behind each cascading piece covers, as a share of its width. */
const OVERLAP = 0.12;
/** How much lower each cascading piece starts, as a share of the height of the one behind. */
const CASCADE_STEP = 0.12;
/** How far the bottoms' waistband tucks under the tops, as a share of the tallest top. */
const HEM_TUCK = 0.045;
/** Shoes and accessories are drawn larger than life so they read at a glance. */
const SHOE_BOOST = 1.3;
const ACCESSORY_BOOST = 1.5;
const BAG_BOOST = 1.2;
/** Empty border, in stage heights: wider around a single piece. */
export const FLAT_LAY_MARGIN = 0.075;
export const FLAT_LAY_SOLO_MARGIN = 0.13;

export interface FlatLayOptions {
  readonly stageAspectRatio?: number;
}

/**
 * The flat-lay composer's geometry: an outfit board, the way a Pinterest
 * outfit collage shows one.
 *
 * Every piece stands upright and in proportion to the others (from
 * `garment-scale.ts`; shoes and accessories a little larger than life so they
 * read). Outerwear stands at the left; the top cascades in front of it, and
 * a layer in front of the top, each a little lower and to the right, so the
 * layering reads at a glance. Bottoms hang centered under them with the
 * waistband tucked under the hem, shoes stand over the bottoms' lower right,
 * a bag sits at their right, and smaller accessories at the left (under the
 * outerwear when there is some). The whole board is then scaled to fill the
 * stage and centered.
 *
 * Placements come back in paint order, back to front.
 */
export function flatLayPlacements(
  pieces: readonly FlatLayPiece[],
  options: FlatLayOptions = {},
): FlatLayPlacement[] {
  const [first] = pieces;
  if (first === undefined) return [];
  const stage = options.stageAspectRatio ?? STAGE_ASPECT_RATIO;
  const drawn = arrange(pieces);
  const solo = pieces.length === 1 && !first.drawsAsPair;
  return fit(drawn, stage, solo ? FLAT_LAY_SOLO_MARGIN : FLAT_LAY_MARGIN).sort(
    (a, b) => a.zIndex - b.zIndex,
  );
}

// MARK: Boxes

/** A rectangle on the board, in centimetres, y growing downward. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const EMPTY_BOX: Box = { x: 0, y: 0, width: 0, height: 0 };

function maxX(box: Box): number {
  return box.x + box.width;
}

function maxY(box: Box): number {
  return box.y + box.height;
}

function midX(box: Box): number {
  return box.x + box.width / 2;
}

function union(a: Box, b: Box): Box {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  return {
    x: minX,
    y: minY,
    width: Math.max(maxX(a), maxX(b)) - minX,
    height: Math.max(maxY(a), maxY(b)) - minY,
  };
}

/** The boxes' union, folded from the first; undefined when there are none. */
function unionAll(boxes: readonly Box[]): Box | undefined {
  const [first, ...rest] = boxes;
  return first === undefined ? undefined : rest.reduce(union, first);
}

/** One image to draw: a piece, or one shoe of a pair. */
interface Drawn {
  readonly id: string;
  readonly piece: FlatLayPiece;
  readonly box: Box;
  readonly z: number;
}

// MARK: Arrangement

function arrange(pieces: readonly FlatLayPiece[]): Drawn[] {
  // Slot order, keeping the given order inside a slot (the sort is stable).
  const ordered = [...pieces].sort((a, b) => slotOrder(a.slot) - slotOrder(b.slot));
  const drawn: Drawn[] = [];
  const draw = (piece: FlatLayPiece, box: Box, z: number) => {
    drawn.push({ id: piece.id, piece, box, z });
  };

  // Outerwear stands at the left.
  const outer: Box[] = [];
  let x = 0;
  ordered
    .filter((piece) => piece.slot === "outerwear")
    .forEach((piece, index) => {
      const size = realSize(piece);
      const box: Box = { x, y: 0, width: size.width, height: size.height };
      draw(piece, box, 10 + index / 10);
      outer.push(box);
      x = box.x + box.width * (1 - OVERLAP);
    });

  // The top (or a full-body piece), then its layer, cascade in front of it.
  const torsoPieces = [
    ...ordered.filter((piece) => piece.slot === "top" || piece.slot === "full_body"),
    ...ordered.filter((piece) => piece.slot === "layer"),
  ];
  const torso: Box[] = [];
  let y = (outer[0]?.height ?? 0) * 0.09;
  torsoPieces.forEach((piece, index) => {
    const size = realSize(piece);
    const behind = torso.at(-1);
    if (behind !== undefined) {
      x = behind.x + behind.width * (1 - OVERLAP);
      y = behind.y + behind.height * CASCADE_STEP;
    }
    const box: Box = { x, y, width: size.width, height: size.height };
    draw(piece, box, 20 + index);
    torso.push(box);
  });

  // Bottoms hang centered under the tops, the waistband tucked under the hem.
  const lower: Box[] = [];
  const bottoms = ordered.filter((piece) => piece.slot === "bottom");
  if (bottoms.length > 0) {
    const sizes = bottoms.map(realSize);
    const total =
      sizes.map((size) => size.width).reduce((sum, width) => sum + width, 0) +
      GAP * (sizes.length - 1);
    const tops = unionAll(torso);
    const outerwear = unionAll(outer);
    let left: number;
    let top: number;
    if (tops !== undefined) {
      left = midX(tops) - total / 2;
      top = maxY(tops) - HEM_TUCK * Math.max(...torso.map((box) => box.height));
    } else if (outerwear !== undefined) {
      left = maxX(outerwear) - outerwear.width * OVERLAP;
      top = outerwear.y + outerwear.height * 0.35;
    } else {
      left = 0;
      top = 0;
    }
    bottoms.forEach((piece, index) => {
      const size = sizes[index] ?? realSize(piece);
      const box: Box = { x: left, y: top, width: size.width, height: size.height };
      draw(piece, box, 15);
      lower.push(box);
      left += size.width + GAP;
    });
  }

  // What shoes and accessories gather around: the bottoms, else a
  // full-body piece or the top, else the outerwear.
  const anchor = unionAll(lower) ?? unionAll(torso) ?? unionAll(outer);

  // Shoes stand over the anchor's lower right, on its bottom edge.
  let shoesTop = Infinity;
  let shoeX: number | undefined;
  for (const piece of ordered) {
    if (piece.slot !== "shoes") continue;
    const shoes = shoeDraws(piece);
    const group = unionAll(shoes.map((shoe) => shoe.box)) ?? EMPTY_BOX;
    const left = shoeX ?? (anchor === undefined ? 0 : maxX(anchor) - group.width * 0.08);
    const dx = left - group.x;
    const dy = (anchor === undefined ? group.height : maxY(anchor)) - maxY(group);
    for (const shoe of shoes) {
      const box: Box = { ...shoe.box, x: shoe.box.x + dx, y: shoe.box.y + dy };
      drawn.push({ ...shoe, box });
      shoesTop = Math.min(shoesTop, box.y);
    }
    shoeX = left + group.width + GAP;
  }

  // A bag at the anchor's right, from its upper third, clear of the shoes.
  const accessories = ordered.filter((piece) => piece.slot === "accessory");
  let bagBottom = shoesTop - GAP;
  accessories
    .filter((piece) => piece.isBag)
    .forEach((piece, index) => {
      const size = realSize(piece);
      const anchorBox = anchor ?? EMPTY_BOX;
      const top = Math.min(anchorBox.y + anchorBox.height * 0.3, bagBottom - size.height);
      const box: Box = {
        x: maxX(anchorBox) - size.width * 0.2,
        y: top,
        width: size.width,
        height: size.height,
      };
      draw(piece, box, 45 + index / 10);
      bagBottom = box.y - GAP;
    });

  // Smaller accessories at the left: under the outerwear, or overlapping
  // the anchor's left edge from its upper part down.
  const coat = unionAll(outer);
  let next: number | undefined;
  accessories
    .filter((piece) => !piece.isBag)
    .forEach((piece, index) => {
      const size = realSize(piece);
      let box: Box;
      if (coat !== undefined) {
        box = {
          x: midX(coat) - size.width / 2,
          y: next ?? maxY(coat) + GAP,
          width: size.width,
          height: size.height,
        };
      } else {
        const anchorBox = anchor ?? EMPTY_BOX;
        box = {
          x: anchorBox.x - size.width * 0.85,
          y: next ?? anchorBox.y + anchorBox.height * 0.15,
          width: size.width,
          height: size.height,
        };
      }
      draw(piece, box, 50 + index);
      next = maxY(box) + GAP;
    });
  return drawn;
}

/**
 * One shoe, or a single-shoe photo drawn as a pair: a long, low shoe
 * (side view) pairs one in front of and below the other, a tall one
 * (top view, toe up) pairs side by side.
 */
function shoeDraws(piece: FlatLayPiece): Drawn[] {
  const { width, height } = realSize(piece);
  if (!piece.drawsAsPair) {
    return [{ id: piece.id, piece, box: { x: 0, y: 0, width, height }, z: 30 }];
  }
  const wide = piece.aspectRatio >= 1;
  const behind: Box = { x: wide ? width * 0.18 : 0, y: 0, width, height };
  const inFront: Box = {
    x: wide ? 0 : width * 0.62,
    y: height * (wide ? 0.42 : 0.08),
    width,
    height,
  };
  return [
    { id: `${piece.id}#0`, piece, box: behind, z: 30 },
    { id: `${piece.id}#1`, piece, box: inFront, z: 30.1 },
  ];
}

/** A piece's drawn size in centimetres, keeping its cutout's shape. */
function realSize(piece: FlatLayPiece): { readonly width: number; readonly height: number } {
  let boost = 1.0;
  if (piece.slot === "shoes") boost = SHOE_BOOST;
  else if (piece.slot === "accessory") boost = piece.isBag ? BAG_BOOST : ACCESSORY_BOOST;
  const extent = piece.realSize * boost;
  switch (garmentScaleAxis(slotCategory(piece.slot))) {
    case "height":
      return { width: extent * piece.aspectRatio, height: extent };
    case "longestSide":
      return piece.aspectRatio >= 1
        ? { width: extent, height: extent / piece.aspectRatio }
        : { width: extent * piece.aspectRatio, height: extent };
  }
}

// MARK: Fitting

/**
 * Scales the board to fill the stage inside the margin, centered. Works in
 * "stage units" (height = 1, width = stageAspectRatio), then converts to
 * fractions per axis.
 */
function fit(
  drawn: readonly Drawn[],
  stageAspectRatio: number,
  margin: number,
): FlatLayPlacement[] {
  const board = unionAll(drawn.map((item) => item.box));
  if (board === undefined) return [];
  const scale = Math.min(
    (stageAspectRatio - 2 * margin) / Math.max(board.width, 1e-9),
    (1 - 2 * margin) / Math.max(board.height, 1e-9),
  );
  const offsetX = (stageAspectRatio - board.width * scale) / 2 - board.x * scale;
  const offsetY = (1 - board.height * scale) / 2 - board.y * scale;
  return drawn.map((item) => {
    const box = item.box;
    return {
      id: item.id,
      pieceId: item.piece.id,
      slot: item.piece.slot,
      center: {
        x: (offsetX + midX(box) * scale) / stageAspectRatio,
        y: offsetY + (box.y + box.height / 2) * scale,
      },
      size: { x: (box.width * scale) / stageAspectRatio, y: box.height * scale },
      zIndex: item.z,
    };
  });
}
