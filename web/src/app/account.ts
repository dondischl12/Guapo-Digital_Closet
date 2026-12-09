import type { SupabaseClient } from "@supabase/supabase-js";
import { localTimeZone } from "../core";
import type { Session } from "../data/auth";
import type { ClosetBackend } from "../data/backend";
import { ClosetStore, clearLocalData } from "../data/closetStore";
import type { BackendConfig } from "../data/config";
import { DemoBackend } from "../data/demoBackend";
import { FitProfileStore } from "../data/fitProfileStore";
import { PhotoCompactor } from "../data/photoCompactor";
import { PhotoUrls } from "../data/photoUrls";
import { SupabaseBackend } from "../data/supabaseBackend";
import { WeatherService } from "../data/weather";
import { TodayStore } from "../features/today/todayStore";

/** Everything one signed-in person's screens share. Built at sign-in, torn down at sign-out. */
export interface Account {
  readonly session: Session;
  readonly isDemo: boolean;
  readonly backend: ClosetBackend;
  readonly closet: ClosetStore;
  readonly profile: FitProfileStore;
  readonly weather: WeatherService;
  readonly today: TodayStore;
  readonly photos: PhotoUrls;
  /** Shrinks photos stored before they were stored small. */
  readonly compactor: PhotoCompactor;
  readonly timeZone: string;
}

export function openAccount(
  session: Session,
  remote: { readonly client: SupabaseClient; readonly config: BackendConfig } | null,
): Account {
  const timeZone = localTimeZone();
  const photos = new PhotoUrls(remote?.client ?? null);
  const backend: ClosetBackend = remote
    ? new SupabaseBackend(remote.client, remote.config, session.userId)
    : new DemoBackend(photos);
  const closet = new ClosetStore(backend);
  const profile = new FitProfileStore(backend);
  const weather = new WeatherService(backend.isDemo);
  const today = new TodayStore(closet, backend, profile, weather, timeZone);
  const compactor = new PhotoCompactor(backend, photos, (id) => closet.item(id) !== undefined);
  return {
    session,
    isDemo: backend.isDemo,
    backend,
    closet,
    profile,
    weather,
    today,
    photos,
    compactor,
    timeZone,
  };
}

/** Starts loading: the cached closet shows at once, the server's follows. */
export function startAccount(account: Account): void {
  const { userId } = account.session;
  void account.closet.activate(userId).then(() => {
    // Pieces saved before photos were stored small get shrunk, quietly. Only
    // from the server's list: a cached one may hold pieces deleted elsewhere.
    const closet = account.closet.getSnapshot();
    if (!account.isDemo && closet.isFresh) account.compactor.start(closet.items, userId);
  });
  void account.profile.activate(userId);
  void account.weather.refresh();
  account.today.activate(userId);
}

/** Sign-out: nothing of this person stays in the browser. */
export function closeAccount(account: Account): void {
  // First: the compactor checks the closet before writing, and the closet is emptied next.
  account.compactor.stop();
  account.today.reset();
  account.closet.reset();
  account.profile.reset();
  account.weather.reset();
  account.photos.clear();
  clearLocalData();
}
