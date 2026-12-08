import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BackendConfig } from "./config";

/**
 * One client for the page. The session lives in localStorage, so a friend who
 * adds the site to their home screen stays signed in. Implicit flow: the
 * email's link signs in whichever browser opens it, since a home-screen web
 * app and Safari don't share storage (the 6-digit code works in both).
 */
/** Where the auth client keeps the session in localStorage. */
export const AUTH_STORAGE_KEY = "guapo.auth";

export function createSupabase(config: BackendConfig): SupabaseClient {
  return createClient<unknown>(config.url, config.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "implicit",
      storageKey: AUTH_STORAGE_KEY,
    },
  });
}
