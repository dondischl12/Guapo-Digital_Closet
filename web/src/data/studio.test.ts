import { it, expect } from "vitest";
import { clearBackdrop } from "./studio";
it("keeps white logos enclosed by dark fabric and crops the background", () => {
  const pixels = new Uint8ClampedArray(100).fill(255);
  for (const index of [6, 7, 8, 11, 13, 16, 17, 18]) pixels[index * 4] = 0;
  expect(clearBackdrop(pixels, 5, 5)).toEqual({ left: 1, top: 1, width: 3, height: 3 });
  expect(pixels[3]).toBe(0);
  expect(pixels[51]).toBe(255);
});
it("rejects an empty reshoot", () => {
  expect(() => clearBackdrop(new Uint8ClampedArray(100).fill(255), 5, 5)).toThrow();
});
