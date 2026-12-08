/**
 * The website's backend config, from Vite env (web/.env.local, or the Pages
 * build's repository variables). Only the URL and the publishable key, which
 * is meant for clients: the Gemini key lives in Edge Function secrets.
 * With neither set, the site runs in demo mode on the sample closet.
 */
export interface BackendConfig {
  readonly url: string;
  readonly publishableKey: string;
}

export function readBackendConfig(
  env: Record<string, unknown> = import.meta.env,
): BackendConfig | null {
  const url = typeof env.VITE_SUPABASE_URL === "string" ? env.VITE_SUPABASE_URL.trim() : "";
  const key =
    typeof env.VITE_SUPABASE_PUBLISHABLE_KEY === "string"
      ? env.VITE_SUPABASE_PUBLISHABLE_KEY.trim()
      : "";
  if (!url || !key) return null;
  if (!/^https?:\/\/[^\s]+$/.test(url)) {
    throw new Error("VITE_SUPABASE_URL must be the project's https URL.");
  }
  if (key.startsWith("sb_secret_")) {
    // A secret key in a website is readable by anyone who opens it.
    throw new Error("VITE_SUPABASE_PUBLISHABLE_KEY is a secret key. Use the publishable one.");
  }
  return { url: url.replace(/\/+$/, ""), publishableKey: key };
}
