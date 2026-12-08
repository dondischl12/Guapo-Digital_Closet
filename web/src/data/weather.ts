import {
  decodeForecast,
  decodePlaces,
  forecastUrl,
  placeSearchUrl,
  type Place,
} from "../core/styling/open-meteo";
import {
  forecastBrief,
  makeDayForecast,
  type DayForecast,
  type HourlyForecast,
  type WeatherBrief,
} from "../core/styling/weather";
import { calendarDayAt, localTimeZone, startOfDay, todayIn } from "../core/support/calendar-day";
import { Store } from "./store";

export type WeatherStatus = "idle" | "loading" | "ready" | "needsPlace" | "failed";
export type WeatherSource =
  { readonly kind: "here" } | { readonly kind: "place"; readonly place: Place };

export interface WeatherState {
  readonly status: WeatherStatus;
  readonly source: WeatherSource;
  readonly forecast: DayForecast | null;
}

const MAX_AGE_MS = 3_600_000;
const STORAGE_KEY = "guapo.weather";

class LocationError extends Error {
  constructor(readonly reason: "denied" | "unavailable") {
    super(reason);
  }
}

/**
 * Today's forecast from Open-Meteo, for your approximate location or a city
 * you pick. The browser is asked for location only once you choose it (or
 * already allowed it): coordinates are rounded to about a kilometre before
 * they leave the page, and nothing about where you are is stored on a server.
 */
export class WeatherService extends Store<WeatherState> {
  private refreshing: Promise<void> | null = null;
  /** Bumped by every forced refresh and by reset: an older fetch's answer is dropped. */
  private generation = 0;

  constructor(
    private readonly isDemo: boolean,
    private readonly fetchJson: (url: string) => Promise<unknown> = defaultFetchJson,
  ) {
    super({ status: "idle", source: { kind: "here" }, forecast: null });
    this.restore();
  }

  /** What today asks of an outfit, from the hours still ahead. */
  brief(now = Date.now()): WeatherBrief | null {
    const forecast = this.state.forecast;
    if (!forecast) return null;
    const zone = localTimeZone();
    return forecastBrief(forecast, todayIn(zone, now), now, zone);
  }

  get placeName(): string | null {
    return this.state.source.kind === "place" ? this.state.source.place.name : null;
  }

  /** `askForLocation` is for a tap on "Use my location": only then may the browser prompt. */
  async refresh(force = false, askForLocation = false): Promise<void> {
    if (!force && this.isFresh()) return;
    // A forced refresh (a new place) never reuses one already running for the old place.
    if (this.refreshing && !force) return this.refreshing;
    const generation = ++this.generation;
    const run = this.performRefresh(generation, askForLocation).finally(() => {
      if (this.refreshing === run) this.refreshing = null;
    });
    this.refreshing = run;
    return run;
  }

  /** Waits briefly for a forecast before styling; looks never wait long on weather. */
  async prepare(timeoutMs = 4000): Promise<void> {
    if (this.isFresh()) return;
    await Promise.race([this.refresh(), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
  }

  async search(query: string): Promise<Place[]> {
    const url = placeSearchUrl(query);
    if (!url) return [];
    return decodePlaces(await this.fetchJson(url));
  }

  async choose(place: Place): Promise<void> {
    this.setState({ status: "loading", source: { kind: "place", place }, forecast: null });
    this.save();
    await this.refresh(true);
  }

  async useCurrentLocation(): Promise<void> {
    this.setState({ status: "loading", source: { kind: "here" }, forecast: null });
    this.save();
    await this.refresh(true, true);
  }

  /** Sign-out: forget the place and the forecast. */
  reset(): void {
    this.generation++;
    this.refreshing = null;
    localStorage.removeItem(STORAGE_KEY);
    this.setState({ status: "idle", source: { kind: "here" }, forecast: null });
  }

  private isFresh(): boolean {
    const forecast = this.state.forecast;
    if (!forecast) return false;
    const zone = localTimeZone();
    return (
      Date.now() - forecast.fetchedAt < MAX_AGE_MS &&
      calendarDayAt(forecast.fetchedAt, zone) === todayIn(zone)
    );
  }

  private async performRefresh(generation: number, askForLocation = false): Promise<void> {
    const superseded = () => generation !== this.generation;
    if (this.isDemo) {
      this.setState((current) => ({
        ...current,
        status: "ready",
        forecast: demoForecast(Date.now()),
      }));
      return;
    }
    this.setState((current) => ({ ...current, status: "loading" }));
    try {
      const source = this.state.source;
      const { latitude, longitude, name } =
        source.kind === "place"
          ? {
              latitude: source.place.latitude,
              longitude: source.place.longitude,
              name: source.place.name,
            }
          : { ...(await approximateLocation(askForLocation)), name: null };
      if (superseded()) return;
      const json = await this.fetchJson(forecastUrl(latitude, longitude));
      if (superseded()) return;
      this.setState((current) => ({
        ...current,
        status: "ready",
        forecast: decodeForecast(json, name, Date.now()),
      }));
      this.save();
    } catch (error) {
      if (superseded()) return;
      if (error instanceof LocationError) {
        this.setState((current) => ({ ...current, status: "needsPlace" }));
        return;
      }
      this.setState((current) => ({ ...current, status: current.forecast ? "ready" : "failed" }));
    }
  }

  private save(): void {
    if (this.isDemo) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ source: this.state.source, forecast: this.state.forecast }),
      );
    } catch {
      // Private mode: the forecast is fetched again next time.
    }
  }

  private restore(): void {
    if (this.isDemo) return;
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as {
        source?: WeatherSource;
        forecast?: DayForecast | null;
      } | null;
      if (!stored?.source) return;
      const forecast = stored.forecast ?? null;
      this.state = { source: stored.source, forecast, status: forecast ? "ready" : "idle" };
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`weather ${String(response.status)}`);
  return response.json();
}

/**
 * The browser's coarse location. Without a user's tap (`ask`), it's used only
 * if location is already allowed, so opening Today never pops a prompt.
 */
async function approximateLocation(ask: boolean): Promise<{ latitude: number; longitude: number }> {
  if (!("geolocation" in navigator)) throw new LocationError("unavailable");
  if (!ask) {
    try {
      const permission = await navigator.permissions.query({ name: "geolocation" });
      if (permission.state !== "granted") throw new LocationError("denied");
    } catch (error) {
      if (error instanceof LocationError) throw error;
      throw new LocationError("denied"); // Permissions API missing: wait for a tap.
    }
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude });
      },
      (error) => {
        reject(
          new LocationError(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
        );
      },
      { enableHighAccuracy: false, maximumAge: 30 * 60_000, timeout: 12_000 },
    );
  });
}

/** A cool day that turns wet mid-afternoon: enough to show what weather does to a look. */
export function demoForecast(now: number): DayForecast {
  const zone = localTimeZone();
  const start = startOfDay(todayIn(zone, now), zone);
  const hours: HourlyForecast[] = Array.from({ length: 24 }, (_, hour) => {
    const warming = Math.max(0, Math.min(1, (hour - 7) / 7));
    const cooling = Math.max(0, Math.min(1, (hour - 17) / 5));
    const feels = 6 + 5 * warming - 3 * cooling;
    return {
      time: start + hour * 3_600_000,
      temperatureC: feels + 1.5,
      apparentC: feels,
      precipitationProbability: hour >= 15 ? 70 : 10,
      weatherCode: hour >= 15 ? 61 : 3,
      windKph: 14,
    };
  });
  return makeDayForecast("Demo", hours, now);
}
