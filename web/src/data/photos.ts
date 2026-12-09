/**
 * Photos leave the browser only as pixels re-encoded here, so no EXIF (and
 * no GPS) survives, and every photo is upright: createImageBitmap applies the
 * camera's orientation before drawing. The same sizes as the iOS app:
 *
 *   - original, kept in storage: ≤ 1600 px JPEG
 *   - the piece's display image: ≤ 1024 px JPEG
 *   - for tagging: ≤ 768 px JPEG on white
 *   - for the stylist (mirror and inspo photos, never stored): ≤ 1600 px JPEG
 *   - the cutout, where the browser can make one: ≤ 1400 px transparent PNG,
 *     cropped to the piece, cut from a ≤ 2048 px copy of the photo
 */

export interface EncodeOptions {
  readonly maxSide: number;
  readonly quality?: number;
  /** Painted under the photo, for formats or models that want no transparency. */
  readonly background?: string;
}

export const ORIGINAL: EncodeOptions = { maxSide: 1600, quality: 0.84 };
export const DISPLAY: EncodeOptions = { maxSide: 1024, quality: 0.84 };
export const FOR_TAGGING: EncodeOptions = { maxSide: 768, quality: 0.8, background: "#ffffff" };
export const FOR_STYLIST: EncodeOptions = { maxSide: 1600, quality: 0.82, background: "#ffffff" };
/** The cutout's long side, as the iPhone app's. */
export const CUTOUT_MAX_SIDE = 1400;
/** The copy of the photo the cutout is cut from, as large as the iPhone app's. */
export const CUTOUT_SOURCE_MAX_SIDE = 2048;

export class PhotoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoError";
  }
}

/** Decodes a picked file, upright. HEIC works where the browser can decode it (Safari). */
export async function decodePhoto(file: Blob): Promise<ImageBitmap> {
  if (file.size === 0) throw new PhotoError("That file is empty.");
  if (file.size > 40 * 1024 * 1024)
    throw new PhotoError("That photo is too large. Pick one under 40 MB.");
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PhotoError("That file isn't a photo this browser can open. Try a JPEG or PNG.");
  }
}

/** The size a photo is drawn at so its long side is at most maxSide. */
export function fittedSize(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Re-encodes from pixels: a new JPEG with no metadata from the original. */
export async function encodeJpeg(image: ImageBitmap, options: EncodeOptions): Promise<Blob> {
  const { width, height } = fittedSize(image.width, image.height, options.maxSide);
  const canvas = drawn(image, width, height, options.background ?? "#ffffff");
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", options.quality ?? 0.84);
  });
  if (!blob) throw new PhotoError("Couldn't process that photo.");
  return blob;
}

/** A smaller, opaque copy of the photo (white under any transparency), for the cutout tool. */
export async function scaledBitmap(image: ImageBitmap, maxSide: number): Promise<ImageBitmap> {
  const { width, height } = fittedSize(image.width, image.height, maxSide);
  return createImageBitmap(drawn(image, width, height, "#ffffff"));
}

/**
 * A transparent PNG turned clockwise by quarter turns: Rotate in the add
 * flow, or the tagger's reading of which edge of the photo is up.
 */
export async function turnedPng(
  png: Blob,
  quarterTurns: number,
): Promise<{ png: Blob; width: number; height: number }> {
  const turns = ((quarterTurns % 4) + 4) % 4;
  const image = await createImageBitmap(png);
  try {
    if (turns === 0) return { png, width: image.width, height: image.height };
    const sideways = turns % 2 === 1;
    const canvas = document.createElement("canvas");
    canvas.width = sideways ? image.height : image.width;
    canvas.height = sideways ? image.width : image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoError("This browser can't process photos.");
    // The canvas's y grows downward, so a positive angle turns clockwise;
    // the translation brings the turned picture back onto the canvas.
    context.translate(turns === 3 ? 0 : canvas.width, turns === 1 ? 0 : canvas.height);
    context.rotate((turns * Math.PI) / 2);
    context.drawImage(image, 0, 0);
    const turned = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
    if (!turned) throw new PhotoError("Couldn't turn that picture.");
    return { png: turned, width: canvas.width, height: canvas.height };
  } finally {
    image.close();
  }
}

/** The photo drawn at the given size on a background. */
function drawn(
  image: ImageBitmap,
  width: number,
  height: number,
  background: string,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new PhotoError("This browser can't process photos.");
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

/** Plain base64 (no data: prefix), as the Edge Functions take images. */
export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** A stylist-ready photo: ≤ 1600 px, upright, no metadata, as the function's image field. */
export async function photoForStylist(
  file: Blob,
): Promise<{ mime_type: "image/jpeg"; data: string; preview: string }> {
  const image = await decodePhoto(file);
  try {
    const jpeg = await encodeJpeg(image, FOR_STYLIST);
    return {
      mime_type: "image/jpeg",
      data: await toBase64(jpeg),
      preview: URL.createObjectURL(jpeg),
    };
  } finally {
    image.close();
  }
}
