import {
  EMPTY_FIT_PROFILE,
  FIT_PROFILE_MAX_NOTES,
  decodeFitProfile,
  encodeFitProfile,
  type FitProfile,
} from "../core/models/records";
import type { ClosetBackend } from "./backend";
import type { LoadPhase } from "./closetStore";
import { userMessage } from "./errors";
import { Store } from "./store";

export interface FitProfileState {
  readonly profile: FitProfile;
  readonly phase: LoadPhase;
}

const EMPTY: FitProfileState = { profile: EMPTY_FIT_PROFILE, phase: { kind: "idle" } };

/** Your height and body notes, which shape every outfit. A port of the app's FitProfileStore. */
export class FitProfileStore extends Store<FitProfileState> {
  private userId: string | null = null;
  private epoch = 0;
  private saves = 0;
  private savesInFlight = 0;
  private refreshing: Promise<void> | null = null;

  constructor(private readonly backend: ClosetBackend) {
    super(EMPTY);
  }

  get profile(): FitProfile {
    return this.state.profile;
  }

  async activate(userId: string): Promise<void> {
    if (this.userId !== userId) {
      this.reset();
      this.userId = userId;
      const cached = readCache(userId);
      if (cached) this.setState({ profile: cached, phase: { kind: "loaded" } });
    }
    await this.refresh();
  }

  reset(): void {
    this.epoch++;
    this.refreshing = null;
    this.userId = null;
    this.setState(EMPTY);
  }

  refresh(): Promise<void> {
    this.refreshing ??= this.performRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async performRefresh(): Promise<void> {
    const epoch = this.epoch;
    const savesBefore = this.saves;
    if (this.state.phase.kind !== "loaded")
      this.setState((s) => ({ ...s, phase: { kind: "loading" } }));
    try {
      // No row yet means nobody has saved one: an empty profile, not an error.
      const fetched = (await this.backend.fetchFitProfile()) ?? EMPTY_FIT_PROFILE;
      if (epoch !== this.epoch || this.saves !== savesBefore || this.savesInFlight > 0) return;
      this.setState({ profile: fetched, phase: { kind: "loaded" } });
      this.persist();
    } catch (error) {
      if (epoch !== this.epoch) return;
      this.setState((s) => ({
        ...s,
        phase: { kind: "failed", error: userMessage(error, "load your fit profile") },
      }));
    }
  }

  async save(profile: FitProfile): Promise<void> {
    const cleaned: FitProfile = { ...profile, notes: cleanNotes(profile.notes) };
    const epoch = this.epoch;
    this.saves++;
    this.savesInFlight++;
    try {
      await this.backend.saveFitProfile(cleaned);
      if (epoch !== this.epoch) return;
      this.setState({ profile: cleaned, phase: { kind: "loaded" } });
      this.persist();
    } finally {
      this.saves++;
      this.savesInFlight--;
    }
  }

  private persist(): void {
    if (!this.userId || this.backend.isDemo) return;
    try {
      localStorage.setItem(
        cacheKey(this.userId),
        JSON.stringify(encodeFitProfile(this.state.profile)),
      );
    } catch {
      // Storage full: fetched again next time.
    }
  }
}

/** Trimmed, de-duplicated (case-insensitively), in the order written. */
export function cleanNotes(notes: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const note of notes) {
    const trimmed = note.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length === FIT_PROFILE_MAX_NOTES) break;
  }
  return result;
}

const cacheKey = (userId: string) => `guapo.fitProfile.v1.${userId}`;

function readCache(userId: string): FitProfile | null {
  try {
    const raw = localStorage.getItem(cacheKey(userId));
    return raw ? decodeFitProfile(JSON.parse(raw)) : null;
  } catch {
    localStorage.removeItem(cacheKey(userId));
    return null;
  }
}
