import { z } from "zod";
import type { EpochMs } from "../support/calendar-day";
import { characterCount, formatFixed2, trimmed } from "../support/text";
import { decodeWith } from "../support/wire";
import type { DayForecast, HourlyForecast } from "./weather";
import { makeDayForecast } from "./weather";

// Open-Meteo (https://open-meteo.com): free forecasts with no API key, so the
// app calls it directly. This file only builds URLs and decodes answers; the
// app does the networking.

const FORECAST_ENDPOINT = "https://api.open-meteo.com/v1/forecast";
const SEARCH_ENDPOINT = "https://geocoding-api.open-meteo.com/v1/search";
const HOURLY_FIELDS =
  "temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m";

/**
 * The forecast request. Coordinates are rounded to about a kilometre before
 * they leave the device: plenty for a forecast, less precise than where you are.
 */
export function forecastUrl(latitude: number, longitude: number): string {
  return withQuery(FORECAST_ENDPOINT, [
    ["latitude", formatFixed2(latitude)],
    ["longitude", formatFixed2(longitude)],
    ["hourly", HOURLY_FIELDS],
    ["forecast_days", "2"],
    ["timeformat", "unixtime"],
    ["timezone", "auto"],
  ]);
}

/** The place search request, or null until the query has two characters. */
export function placeSearchUrl(query: string): string | null {
  const text = trimmed(query);
  if (characterCount(text) < 2) return null;
  return withQuery(SEARCH_ENDPOINT, [
    ["name", text],
    ["count", "6"],
    ["language", "en"],
    ["format", "json"],
  ]);
}

/**
 * Query items encoded as Foundation's `URLComponents` writes them, which
 * leaves `$ , ; : @ / ?` readable (so the forecast's field list keeps its
 * commas). Unlike `URLComponents`, "+" is encoded, since servers read a bare
 * "+" in a query as a space.
 */
function withQuery(endpoint: string, items: readonly (readonly [string, string])[]): string {
  const encode = (text: string) =>
    encodeURIComponent(text).replace(/%(24|2C|3B|3A|40|2F|3F)/g, (escape) =>
      decodeURIComponent(escape),
    );
  return `${endpoint}?${items.map(([name, value]) => `${encode(name)}=${encode(value)}`).join("&")}`;
}

// MARK: Forecast

/** Parallel arrays, one entry per hour. Any reading can be null. */
const forecastSchema = z.object({
  hourly: z.object({
    time: z.array(z.number()),
    temperature_2m: z.array(z.number().nullable()),
    apparent_temperature: z.array(z.number().nullable()),
    precipitation_probability: z.array(z.number().int().nullable()),
    weather_code: z.array(z.number().int().nullable()),
    wind_speed_10m: z.array(z.number().nullable()),
  }),
});

/** The reading at `index`, or null when it's null or the array is short. */
function reading(values: readonly (number | null)[], index: number): number | null {
  return values[index] ?? null;
}

/** Decodes a forecast answer. Hours with no temperature are skipped. */
export function decodeForecast(
  json: unknown,
  place: string | null,
  fetchedAt: EpochMs,
): DayForecast {
  const { hourly } = decodeWith(forecastSchema, json, "the forecast");
  const hours: HourlyForecast[] = [];
  hourly.time.forEach((seconds, index) => {
    const temperature = reading(hourly.temperature_2m, index);
    if (temperature === null) return;
    hours.push({
      time: seconds * 1000,
      temperatureC: temperature,
      apparentC: reading(hourly.apparent_temperature, index) ?? temperature,
      precipitationProbability: reading(hourly.precipitation_probability, index) ?? 0,
      weatherCode: reading(hourly.weather_code, index) ?? 0,
      windKph: reading(hourly.wind_speed_10m, index) ?? 0,
    });
  });
  return makeDayForecast(place, hours, fetchedAt);
}

// MARK: Places

export interface Place {
  readonly name: string;
  readonly region: string | null;
  readonly country: string | null;
  readonly latitude: number;
  readonly longitude: number;
}

/** Stable id for lists: name and coordinates. */
export function placeId(place: Place): string {
  return `${place.name}|${String(place.latitude)}|${String(place.longitude)}`;
}

/** "Boston, Massachusetts" */
export function placeLabel(place: Place): string {
  const area = place.region ?? place.country;
  return area === null ? place.name : `${place.name}, ${area}`;
}

const placesSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().nullish(),
        admin1: z.string().nullish(),
      }),
    )
    .nullish(),
});

export function decodePlaces(json: unknown): Place[] {
  const body = decodeWith(placesSchema, json, "the places");
  return (body.results ?? []).map((result) => ({
    name: result.name,
    region: result.admin1 ?? null,
    country: result.country ?? null,
    latitude: result.latitude,
    longitude: result.longitude,
  }));
}
