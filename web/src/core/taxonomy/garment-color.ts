import taxonomy from "@shared/taxonomy.json";
import { hex6 } from "../support/text";
import { isOneOf } from "../support/wire";
import { taxonomyTable } from "./taxonomy";

/**
 * The fixed color palette garments are tagged with. A controlled vocabulary
 * (rather than free text) is what lets v1 score color harmony: warm vs cool,
 * neutral base plus at most one accent.
 */
export const GARMENT_COLORS = [
  "black",
  "charcoal",
  "grey",
  "light_grey",
  "white",
  "cream",
  "oatmeal",
  "beige",
  "tan",
  "camel",
  "brown",
  "chocolate",
  "khaki",
  "olive",
  "sage",
  "forest_green",
  "green",
  "navy",
  "indigo",
  "blue",
  "light_blue",
  "burgundy",
  "red",
  "rust",
  "orange",
  "mustard",
  "yellow",
  "pink",
  "purple",
  "lavender",
] as const;
export type GarmentColor = (typeof GARMENT_COLORS)[number];

export const COLOR_TEMPERATURES = ["warm", "cool", "neutral"] as const;
export type ColorTemperature = (typeof COLOR_TEMPERATURES)[number];

interface ColorInfo {
  readonly label: string;
  /** 0xRRGGBB swatch color. */
  readonly hex: number;
  readonly temperature: ColorTemperature;
  readonly neutral: boolean;
  readonly luminance: number;
}

const colors: Readonly<Record<GarmentColor, ColorInfo>> = (() => {
  const entries = taxonomyTable(GARMENT_COLORS, taxonomy.colors, "color");
  const table: Partial<Record<GarmentColor, ColorInfo>> = {};
  for (const color of GARMENT_COLORS) {
    const entry = entries[color];
    if (!/^#[0-9A-Fa-f]{6}$/.test(entry.hex) || !isOneOf(COLOR_TEMPERATURES, entry.temperature)) {
      throw new Error(`taxonomy.json color "${color}" has a bad hex or temperature`);
    }
    const hex = Number.parseInt(entry.hex.slice(1), 16);
    table[color] = {
      label: entry.label,
      hex,
      temperature: entry.temperature,
      neutral: entry.neutral,
      luminance: relativeLuminance(hex),
    };
  }
  return table as Record<GarmentColor, ColorInfo>;
})();

export function colorLabel(color: GarmentColor): string {
  return colors[color].label;
}

/** 0xRRGGBB swatch color. */
export function colorHex(color: GarmentColor): number {
  return colors[color].hex;
}

/** "#RRGGBB", matching taxonomy.json. */
export function colorHexString(color: GarmentColor): string {
  return hex6(colors[color].hex);
}

export function colorTemperature(color: GarmentColor): ColorTemperature {
  return colors[color].temperature;
}

/** Neutrals can anchor any outfit; non-neutrals count as accents. */
export function isNeutralColor(color: GarmentColor): boolean {
  return colors[color].neutral;
}

/** Relative luminance (0 dark … 1 light), for light–dark contrast and legible overlays. */
export function colorLuminance(color: GarmentColor): number {
  return colors[color].luminance;
}

function relativeLuminance(hex: number): number {
  const channel = (shift: number) => {
    const value = ((hex >> shift) & 0xff) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}
