import { useCallback, useEffect, useRef, useState } from "react";
import { decodePhoto, encodeJpeg, fittedSize, FOR_STYLIST } from "../../data/photos";

/**
 * A photo ready for the stylist (the mirror check or an inspo match): upright,
 * at most 1600 px, re-encoded from pixels so no EXIF or location leaves the
 * device. It lives in memory for the length of the check and is never stored
 * or uploaded to storage.
 */
export interface StylistPhoto {
  /** The re-encoded JPEG, for the on-screen preview. */
  readonly blob: Blob;
  /** The same bytes, for the request. */
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export async function prepareStylistPhoto(file: Blob): Promise<StylistPhoto> {
  const image = await decodePhoto(file);
  try {
    const blob = await encodeJpeg(image, FOR_STYLIST);
    const { width, height } = fittedSize(image.width, image.height, FOR_STYLIST.maxSide);
    return { blob, jpeg: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    image.close();
  }
}

/**
 * An object URL for showing a picked photo, revoked when it's replaced and
 * when the component goes away, so the photo's bytes don't outlive the sheet.
 */
export function usePreviewUrl(): readonly [string | null, (blob: Blob | null) => void] {
  const [url, setUrl] = useState<string | null>(null);
  const current = useRef<string | null>(null);

  const show = useCallback((blob: Blob | null) => {
    if (current.current !== null) URL.revokeObjectURL(current.current);
    current.current = blob ? URL.createObjectURL(blob) : null;
    setUrl(current.current);
  }, []);

  useEffect(
    () => () => {
      if (current.current !== null) URL.revokeObjectURL(current.current);
      current.current = null;
    },
    [],
  );

  return [url, show] as const;
}
