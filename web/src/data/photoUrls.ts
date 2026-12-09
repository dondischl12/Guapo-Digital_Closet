import { useEffect, useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Signed URLs live an hour; one is reused while it has 10 minutes left. */
const LIFETIME_S = 3600;
const REUSE_MS = (LIFETIME_S - 600) * 1000;
const STORAGE_KEY = "guapo.photoUrls";

interface Entry {
  readonly url: string;
  readonly until: number;
}

/**
 * Photos sit in a private bucket, so every <img> needs a signed URL. Paths
 * asked for in the same tick are signed in one request, and URLs are kept
 * (in memory and sessionStorage) while fresh, so the browser's HTTP cache
 * serves a reload instead of downloading every photo again. A photo this
 * tab just made (a piece you added, or anything in demo mode) is shown from
 * memory instead, with no request at all.
 */
export class PhotoUrls {
  private readonly entries = new Map<string, Entry>();
  /** Path → object URL for photos held in memory. */
  private readonly local = new Map<string, string>();
  /** Path → width ÷ height, learned as photos load, for the flat lay. */
  private readonly aspects = new Map<string, number>();
  private readonly queued = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private flushScheduled = false;
  private version = 0;

  constructor(
    private readonly client: SupabaseClient | null,
    private readonly bucket = "closet",
  ) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Record<
        string,
        Entry
      >;
      for (const [path, entry] of Object.entries(saved)) {
        if (entry.until > Date.now()) this.entries.set(path, entry);
      }
    } catch {
      // A corrupt cache is just a cold start.
    }
  }

  url(path: string | null | undefined): string | undefined {
    if (!path) return undefined;
    const local = this.local.get(path);
    if (local) return local;
    const entry = this.entries.get(path);
    return entry && entry.until > Date.now() ? entry.url : undefined;
  }

  request(path: string | null | undefined): void {
    if (!path || !this.client || this.url(path)) return;
    this.queued.add(path);
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      void this.flush();
    });
  }

  aspectRatio(path: string): number | undefined {
    return this.aspects.get(path);
  }

  /** Called as an image loads; the flat lay re-lays out when a ratio changes. */
  learnAspectRatio(path: string, ratio: number): void {
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    const known = this.aspects.get(path);
    if (known !== undefined && Math.abs(known - ratio) < 0.01) return;
    this.aspects.set(path, ratio);
    this.changed();
  }

  /** Shows `blob` for `path` until it's forgotten or the tab closes. */
  remember(path: string, blob: Blob): void {
    const previous = this.local.get(path);
    if (previous) URL.revokeObjectURL(previous);
    this.local.set(path, URL.createObjectURL(blob));
    this.changed();
  }

  /**
   * A photo was written over at the same path (the same picture, stored
   * smaller). One this tab holds in memory switches to the new bytes, which
   * frees the old ones. A signed URL is for the path, not the file, so it
   * goes on showing the piece with nothing reloading on screen; holding
   * every shrunk photo in memory instead could run a phone's tab out of it.
   */
  replaced(path: string, blob: Blob): void {
    if (this.local.has(path)) this.remember(path, blob);
  }

  /** A photo was just uploaded or deleted: forget its URL. */
  forget(path: string): void {
    this.entries.delete(path);
    const local = this.local.get(path);
    if (local) URL.revokeObjectURL(local);
    this.local.delete(path);
    this.changed();
  }

  /** Sign-out: nothing of the last account stays behind. */
  clear(): void {
    for (const url of this.local.values()) URL.revokeObjectURL(url);
    this.local.clear();
    this.aspects.clear();
    this.entries.clear();
    this.queued.clear();
    sessionStorage.removeItem(STORAGE_KEY);
    this.changed();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = (): number => this.version;

  private async flush(): Promise<void> {
    this.flushScheduled = false;
    const paths = [...this.queued];
    this.queued.clear();
    if (!this.client || paths.length === 0) return;
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .createSignedUrls(paths, LIFETIME_S);
    if (error) return; // The placeholder stays; the next render asks again.
    const until = Date.now() + REUSE_MS;
    for (const item of data) {
      if (item.path && item.signedUrl) this.entries.set(item.path, { url: item.signedUrl, until });
    }
    this.save();
    this.changed();
  }

  private save(): void {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this.entries)));
    } catch {
      // Storage full or private mode: memory is enough.
    }
  }

  private changed(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

/** The signed URL for a storage path, once it's ready. */
export function usePhotoUrl(urls: PhotoUrls, path: string | null | undefined): string | undefined {
  useSyncExternalStore(urls.subscribe, urls.snapshot);
  const url = urls.url(path);
  useEffect(() => {
    if (!url) urls.request(path);
  }, [urls, path, url]);
  return url;
}
