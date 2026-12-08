import { beforeEach, describe, expect, it } from "vitest";
import type { Place } from "../core";
import { WeatherService } from "./weather";

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

function place(name: string, latitude: number): Place {
  return { name, region: null, country: null, latitude, longitude: 0 };
}

/** An Open-Meteo answer whose temperature says which place it's for. */
function forecastJson(temperature: number) {
  const now = Math.floor(Date.now() / 1000);
  const time = Array.from({ length: 6 }, (_, i) => now + i * 3600);
  return {
    utc_offset_seconds: 0,
    hourly: {
      time,
      temperature_2m: time.map(() => temperature),
      apparent_temperature: time.map(() => temperature),
      precipitation_probability: time.map(() => 0),
      weather_code: time.map(() => 0),
      wind_speed_10m: time.map(() => 5),
    },
  };
}

describe("WeatherService", () => {
  beforeEach(() => {
    Object.assign(globalThis, { localStorage: new MemoryStorage() });
  });

  it("ends on the place chosen last, even when an earlier fetch answers later", async () => {
    const pending: ((json: unknown) => void)[] = [];
    const weather = new WeatherService(false, (url) => {
      const temperature = url.includes("latitude=10") ? 10 : 20;
      return new Promise((resolve) => {
        pending.push(() => {
          resolve(forecastJson(temperature));
        });
      });
    });

    const first = weather.choose(place("Ten", 10));
    const second = weather.choose(place("Twenty", 20));
    // The second answers first, then the first, slower one arrives.
    pending[1]?.(null);
    await second;
    pending[0]?.(null);
    await first;

    const state = weather.getSnapshot();
    expect(weather.placeName).toBe("Twenty");
    expect(state.forecast?.place).toBe("Twenty");
    expect(state.forecast?.hours[0]?.temperatureC).toBe(20);
  });
});
