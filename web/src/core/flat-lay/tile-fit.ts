// Sizes a cutout inside a closet tile so every piece reads with about the
// same presence: a wide pair of shoes and a long coat cover a similar area,
// instead of one filling the tile's height and the other only its width.
// A port of GuapoCore's `TileFit`.

/** Share of the tile a piece covers, before the tile's edges cap it. */
export const TILE_FIT_COVERAGE = 0.5;

export function tileFitSize(
  aspectRatio: number,
  width: number,
  height: number,
): { readonly width: number; readonly height: number } {
  const ratio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const area = TILE_FIT_COVERAGE * width * height;
  let fitted = { width: Math.sqrt(area * ratio), height: Math.sqrt(area / ratio) };
  if (fitted.width > width) fitted = { width, height: width / ratio };
  if (fitted.height > height) fitted = { width: height * ratio, height };
  return fitted;
}
