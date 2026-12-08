import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

// The repo root: the web app reads taxonomy.json and the wire-contract goldens
// from supabase/functions/_shared, so every client and the server share one copy.
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const webRoot = fileURLToPath(new URL(".", import.meta.url));

/**
 * GitHub Pages can't send headers, so the built page carries its Content
 * Security Policy in a meta tag: scripts, styles and fonts from this site
 * only, and network calls only to this Supabase project and Open-Meteo. An
 * injected script or a stray third-party request is refused by the browser.
 * 'wasm-unsafe-eval' lets the cutout worker compile this site's own
 * WebAssembly (ONNX Runtime); it allows no eval of JavaScript.
 * Dev builds skip it (Vite's dev server injects inline styles and a socket).
 */
function contentSecurityPolicy(mode: string): Plugin {
  const env = loadEnv(mode, webRoot, "VITE_");
  let supabase = "";
  try {
    supabase = env.VITE_SUPABASE_URL ? new URL(env.VITE_SUPABASE_URL).origin : "";
  } catch {
    // readBackendConfig reports a malformed URL on the page itself.
  }
  const policy = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "font-src 'self'",
    `img-src 'self' blob: data: ${supabase}`.trim(),
    `connect-src 'self' ${supabase} https://api.open-meteo.com https://geocoding-api.open-meteo.com`.replace(
      /\s+/g,
      " ",
    ),
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return {
    name: "guapo-content-security-policy",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: policy },
        injectTo: "head-prepend",
      },
    ],
  };
}

export default defineConfig(({ mode }) => ({
  // Relative asset URLs, so the same build works at a GitHub Pages subpath
  // (/Guapo-Digital_Closet/) and at the root of localhost.
  base: "./",
  plugins: [react(), contentSecurityPolicy(mode)],
  resolve: {
    alias: {
      "@shared": `${repoRoot}supabase/functions/_shared`,
    },
  },
  server: {
    fs: { allow: [repoRoot] },
  },
  build: {
    target: "es2023",
    sourcemap: true,
  },
  // The cutout worker loads ONNX Runtime on demand: a module worker can split it off.
  worker: {
    format: "es",
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
  },
}));
