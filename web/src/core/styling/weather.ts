import type { Item } from "../models/item";
import { z } from "zod";
import { calendarDayAt, hourIn, startOfDay } from "../support/calendar-day";
import type { CalendarDay, EpochMs } from "../support/calendar-day";
import { clip, roundHalfAwayFromZero } from "../support/text";
import { decodeWith } from "../support/wire";
import type { IntRange } from "../taxonomy/taxonomy";

const HOUR_MS = 3_600_000;

/** One hour of forecast, in the units the rubric reasons in. */
export interface HourlyForecast {
  readonly time: EpochMs;
  readonly temperatureC: number;
  /** "Feels like": what clothing has to answer to. */
  readonly apparentC: number;
  /** 0–100. */
  readonly precipitationProbability: number;
  /** WMO weather code, as Open-Meteo reports it. */
  readonly weatherCode: number;
  readonly windKph: number;
}

/** Rain, drizzle, snow, showers or thunder (WMO codes 51–99). */
export function isWetCode(hour: HourlyForecast): boolean {
  return hour.weatherCode >= 51 && hour.weatherCode <= 99;
}

/** A day's hourly forecast for one place. */
export interface DayForecast {
  readonly place: string | null;
  /** In time order. */
  readonly hours: readonly HourlyForecast[];
  readonly fetchedAt: EpochMs;
}

export function makeDayForecast(
  place: string | null,
  hours: readonly HourlyForecast[],
  fetchedAt: EpochMs,
): DayForecast {
  return { place, hours: [...hours].sort((a, b) => a.time - b.time), fetchedAt };
}

/**
 * The hours you'll be out in: from now (or 8 am) until 10 pm on `day`.
 * Falls back to the whole day if that window is empty (late at night).
 */
export function wakingHours(
  forecast: DayForecast,
  day: CalendarDay,
  now: EpochMs,
  timeZone: string,
): HourlyForecast[] {
  const midnight = startOfDay(day, timeZone);
  const start = Math.max(now - HOUR_MS, midnight + 8 * HOUR_MS);
  const end = midnight + 22 * HOUR_MS;
  const outing = forecast.hours.filter((hour) => hour.time >= start && hour.time <= end);
  if (outing.length > 0) return outing;
  return forecast.hours.filter((hour) => calendarDayAt(hour.time, timeZone) === day);
}

/** What `day` asks of an outfit, from the hours you'll be out in. */
export function forecastBrief(
  forecast: DayForecast,
  day: CalendarDay,
  now: EpochMs,
  timeZone: string,
): WeatherBrief | null {
  return weatherBrief(wakingHours(forecast, day, now, timeZone), timeZone);
}

/** What the day's weather asks of an outfit, boiled down from the hourly forecast. */
export interface WeatherBrief {
  /** Lowest and highest "feels like" over the hours you'll be out. */
  readonly lowC: number;
  readonly highC: number;
  readonly wet: boolean;
  readonly windy: boolean;
  /** When rain (or snow) becomes likely, if it isn't already. */
  readonly wetFrom: EpochMs | null;
  /** "6–11° · rain likely from 3 pm" */
  readonly summary: string;
}

export const WINDY_KPH = 30;
export const WET_PROBABILITY = 50;

/** Null when there are no hours to read. */
export function weatherBrief(
  hours: readonly HourlyForecast[],
  timeZone: string,
): WeatherBrief | null {
  const first = hours[0];
  if (first === undefined) return null;
  const feels = hours.map((hour) => hour.apparentC);
  const low = Math.min(...feels);
  const high = Math.max(...feels);
  const wetHour = hours.find(
    (hour) => hour.precipitationProbability >= WET_PROBABILITY || isWetCode(hour),
  );
  const windy = hours.some((hour) => hour.windKph >= WINDY_KPH);
  const isSnow = hours.some(
    (hour) =>
      (hour.weatherCode >= 71 && hour.weatherCode <= 77) ||
      (hour.weatherCode >= 85 && hour.weatherCode <= 86),
  );

  const parts = [rangeLabel(low, high)];
  if (wetHour !== undefined) {
    const what = isSnow ? "snow" : "rain";
    if (wetHour.time === first.time) {
      parts.push(`${what} likely`);
    } else {
      parts.push(`${what} likely from ${hourLabel(wetHour.time, timeZone)}`);
    }
  }
  if (windy) parts.push("windy");

  return {
    lowC: low,
    highC: high,
    wet: wetHour !== undefined,
    windy,
    wetFrom: wetHour === undefined || wetHour.time === first.time ? null : wetHour.time,
    summary: parts.join(" · "),
  };
}

/** "6–11°", or "11°" when the day holds steady. */
export function weatherRangeLabel(brief: WeatherBrief): string {
  return rangeLabel(brief.lowC, brief.highC);
}

/** "6–11°" from two temperatures, rounded half away from zero as Swift's `rounded()`. */
export function rangeLabel(lowC: number, highC: number): string {
  // `+ 0` turns a rounded -0 into 0, as Swift's Int(-0.0) does.
  const low = roundHalfAwayFromZero(lowC) + 0;
  const high = roundHalfAwayFromZero(highC) + 0;
  return low === high ? `${low}°` : `${low}–${high}°`;
}

/** "3 pm", in the forecast's time zone, without minutes. */
export function hourLabel(instant: EpochMs, timeZone: string): string {
  const hour = hourIn(instant, timeZone);
  if (hour === 0) return "midnight";
  if (hour === 12) return "noon";
  if (hour < 12) return `${hour} am`;
  return `${hour - 12} pm`;
}

// MARK: What it asks of an outfit

/** The day calls for a layer over the top. */
export function needsLayer(brief: WeatherBrief): boolean {
  return brief.lowC < 15 || (brief.wet && brief.lowC < 20);
}

/** Warmth (1–5) the layer should have, when one is needed. */
export function layerWarmth(brief: WeatherBrief): IntRange {
  if (brief.lowC < 1) return { min: 4, max: 5 };
  if (brief.lowC < 7) return { min: 3, max: 4 };
  if (brief.lowC < 12) return { min: 2, max: 3 };
  return { min: 1, max: 2 };
}

/** Too warm for anything heavier than this on top. */
export function maxTopWarmth(brief: WeatherBrief): number {
  if (brief.lowC >= 24) return 2;
  if (brief.lowC >= 18) return 3;
  return 5;
}

/** Too cold for anything lighter than this on top, with no layer over it. */
export function minTopWarmthWithoutLayer(brief: WeatherBrief): number {
  if (brief.lowC < 8) return 4;
  if (brief.lowC < 15) return 3;
  if (brief.lowC < 20) return 2;
  return 1;
}

/**
 * Whether this forecast changes what you should wear compared with the
 * one a look was built for: colder by 4° or more, or rain that wasn't there.
 */
export function callsForChange(brief: WeatherBrief, earlier: WeatherBrief): boolean {
  return (
    brief.lowC <= earlier.lowC - 4 ||
    (brief.wet && !earlier.wet) ||
    (needsLayer(brief) && !needsLayer(earlier))
  );
}

// MARK: Wire

/** The forecast as it goes to the stylist and onto a saved outfit. */
export interface WeatherWire {
  readonly summary: string;
  readonly lowC: number;
  readonly highC: number;
  readonly wet: boolean;
  readonly windy: boolean;
}

export interface WeatherWireJson {
  readonly summary: string;
  readonly low_c: number;
  readonly high_c: number;
  readonly wet: boolean;
  readonly windy: boolean;
}

/** Summary capped at 120 characters, temperatures to one decimal. */
export function weatherWire(brief: WeatherBrief): WeatherWire {
  return {
    summary: clip(brief.summary, 120),
    lowC: roundHalfAwayFromZero(brief.lowC * 10) / 10,
    highC: roundHalfAwayFromZero(brief.highC * 10) / 10,
    wet: brief.wet,
    windy: brief.windy,
  };
}

export function encodeWeatherWire(wire: WeatherWire): WeatherWireJson {
  return {
    summary: wire.summary,
    low_c: wire.lowC,
    high_c: wire.highC,
    wet: wire.wet,
    windy: wire.windy,
  };
}

const weatherWireSchema = z
  .object({
    summary: z.string(),
    low_c: z.number(),
    high_c: z.number(),
    wet: z.boolean(),
    windy: z.boolean(),
  })
  .transform((raw): WeatherWire => ({
    summary: raw.summary,
    lowC: raw.low_c,
    highC: raw.high_c,
    wet: raw.wet,
    windy: raw.windy,
  }));

/** Reads the weather saved on an `outfits` row. */
export function decodeWeatherWire(json: unknown): WeatherWire {
  return decodeWith(weatherWireSchema, json, "the weather");
}

export function allowsJacket(weather: WeatherBrief, item: Item): boolean {
  const warmth = item.warmth ?? 3;
  const low = weather.lowC;
  if (low >= 22 && !weather.wet) return false;
  if (warmth >= 5) return low < 3;
  if (warmth >= 4) return low < 11;
  if (
    low >= 7 &&
    item.warmth === null &&
    /overcoat|parka|down puffer/i.test([item.name, item.subcategory, item.fabric].join(" "))
  )
    return false;
  return low < 16 || warmth <= 2;
}
