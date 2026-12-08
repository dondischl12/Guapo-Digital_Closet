import { combinedHash, randomDoubleClosed, SeededGenerator } from "../support/stable-random";
import type { RandomNumberGenerator } from "../support/stable-random";
import type { Uuid } from "../support/wire";
import { slotOrder } from "./outfit-slot";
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
}

/** A piece with a usable aspect ratio, drawn as a pair only when it's shoes. */
export function flatLayPiece(
  id: Uuid,
  slot: OutfitSlot,
  aspectRatio: number,
  drawsAsPair = false,
): FlatLayPiece {
  return {
    id: id.toLowerCase(),
    slot,
    aspectRatio: Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1,
    drawsAsPair: drawsAsPair && slot === "shoes",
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
  readonly rotationDegrees: number;
  readonly zIndex: number;
}

/** Stage width ÷ height, from the mockup. */
export const STAGE_ASPECT_RATIO = 0.9;

interface Template {
  readonly center: UnitPair;
  /** Max box, as fractions of stage width and height. */
  readonly box: UnitPair;
  readonly rotation: number;
  readonly z: number;
}

export interface FlatLayOptions {
  readonly stageAspectRatio?: number;
  /** Small seeded wobble so looks don't feel stamped. Default true. */
  readonly jitter?: boolean;
}

/**
 * The flat-lay composer's geometry.
 *
 * Per the Atelier spec: outerwear top-left at about −7°, the top overlapping
 * it top-right at about +6°, bottoms centered below at about −3°, shoes
 * bottom-right (an offset pair at −12° and −4° when the photo is a single
 * shoe). Each look gets small deterministic jitter, seeded by its item ids,
 * so looks don't feel stamped but never shuffle between renders.
 *
 * Placements come back in paint order, back to front.
 */
export function flatLayPlacements(
  pieces: readonly FlatLayPiece[],
  options: FlatLayOptions = {},
): FlatLayPlacement[] {
  if (pieces.length === 0) return [];
  const stage = options.stageAspectRatio ?? STAGE_ASPECT_RATIO;
  const jitter = options.jitter ?? true;

  const slots = new Set(pieces.map((piece) => piece.slot));
  const generator = new SeededGenerator(combinedHash(pieces.map((piece) => piece.id)));
  const placements: FlatLayPlacement[] = [];
  const seenSlots = new Map<OutfitSlot, number>();
  const draw = (piece: FlatLayPiece, template: Template, suffix: string) => {
    placements.push(place(piece, template, suffix, stage, jitter, generator));
  };

  for (const piece of [...pieces].sort((a, b) => slotOrder(a.slot) - slotOrder(b.slot))) {
    const duplicateIndex = seenSlots.get(piece.slot) ?? 0;
    seenSlots.set(piece.slot, duplicateIndex + 1);

    if (pieces.length === 1) {
      draw(
        piece,
        { center: { x: 0.5, y: 0.5 }, box: { x: 0.74, y: 0.74 }, rotation: -3, z: 1 },
        "",
      );
      continue;
    }

    if (piece.slot === "shoes" && piece.drawsAsPair) {
      PAIR_TEMPLATES.forEach((twin, index) => {
        draw(piece, offset(twin, duplicateIndex), `#${index}`);
      });
      continue;
    }

    draw(piece, offset(template(piece.slot, slots), duplicateIndex), "");
  }
  return placements.sort((a, b) => a.zIndex - b.zIndex);
}

// MARK: Templates

function pair(x: number, y: number): UnitPair {
  return { x, y };
}

function template(slot: OutfitSlot, present: ReadonlySet<OutfitSlot>): Template {
  const hasOuterwear = present.has("outerwear");
  const hasFullBody = present.has("full_body");

  switch (slot) {
    case "outerwear":
      return { center: pair(0.31, 0.34), box: pair(0.52, 0.56), rotation: -7, z: 0 };
    case "top":
      return hasOuterwear
        ? { center: pair(0.69, 0.28), box: pair(0.46, 0.42), rotation: 6, z: 2 }
        : { center: pair(0.45, 0.28), box: pair(0.56, 0.44), rotation: -4, z: 2 };
    case "bottom":
      return hasOuterwear
        ? { center: pair(0.47, 0.71), box: pair(0.3, 0.5), rotation: -3, z: 1 }
        : { center: pair(0.46, 0.71), box: pair(0.32, 0.5), rotation: 2, z: 1 };
    case "full_body":
      return hasOuterwear
        ? { center: pair(0.6, 0.5), box: pair(0.46, 0.8), rotation: 4, z: 1 }
        : { center: pair(0.46, 0.48), box: pair(0.52, 0.82), rotation: -3, z: 1 };
    case "shoes":
      return { center: pair(0.8, 0.83), box: pair(0.32, 0.2), rotation: -8, z: 3 };
    case "accessory":
      return hasOuterwear || hasFullBody
        ? { center: pair(0.17, 0.84), box: pair(0.2, 0.15), rotation: 8, z: 4 }
        : { center: pair(0.84, 0.3), box: pair(0.22, 0.17), rotation: 10, z: 4 };
  }
}

/** The single-shoe offset pair: −12° behind, −4° in front. */
const PAIR_TEMPLATES: readonly Template[] = [
  { center: pair(0.77, 0.79), box: pair(0.28, 0.14), rotation: -12, z: 3 },
  { center: pair(0.82, 0.88), box: pair(0.28, 0.14), rotation: -4, z: 3.1 },
];

/** A second piece in an occupied slot is tucked slightly behind the first. */
function offset(base: Template, duplicateIndex: number): Template {
  if (duplicateIndex <= 0) return base;
  const step = duplicateIndex;
  return {
    center: pair(base.center.x - 0.06 * step, base.center.y + 0.05 * step),
    box: pair(base.box.x * 0.92, base.box.y * 0.92),
    rotation: base.rotation + 5 * step,
    z: base.z - 0.5 * step,
  };
}

// MARK: Geometry

function place(
  piece: FlatLayPiece,
  base: Template,
  suffix: string,
  stage: number,
  jitter: boolean,
  generator: RandomNumberGenerator,
): FlatLayPlacement {
  const size = aspectFit(piece.aspectRatio, base.box, stage);
  let { x, y } = base.center;
  let rotation = base.rotation;
  if (jitter) {
    x += randomDoubleClosed(generator, -0.012, 0.012);
    y += randomDoubleClosed(generator, -0.012, 0.012);
    rotation += randomDoubleClosed(generator, -1.5, 1.5);
  }
  return {
    id: piece.id + suffix,
    pieceId: piece.id,
    slot: piece.slot,
    center: { x, y },
    size,
    rotationDegrees: rotation,
    zIndex: base.z,
  };
}

/**
 * Largest size with the cutout's aspect ratio that fits the box.
 * Works in "stage units" (height = 1, width = stageAspectRatio) so the
 * aspect ratio is honored, then converts back to fractions per axis.
 */
export function aspectFit(aspectRatio: number, box: UnitPair, stageAspectRatio: number): UnitPair {
  const boxWidth = box.x * stageAspectRatio;
  const boxHeight = box.y;
  let width: number;
  let height: number;
  if (aspectRatio > boxWidth / boxHeight) {
    width = boxWidth;
    height = boxWidth / aspectRatio;
  } else {
    height = boxHeight;
    width = boxHeight * aspectRatio;
  }
  return { x: width / stageAspectRatio, y: height };
}
