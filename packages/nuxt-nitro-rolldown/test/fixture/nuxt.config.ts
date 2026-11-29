import { fileURLToPath } from "node:url";

export default defineNuxtConfig({
  compatibilityDate: "2026-11-01",
  // The built module, as projects install it.
  modules: [fileURLToPath(new URL("../../dist/module.mjs", import.meta.url))],
  telemetry: false,
  nitro: {
    preset: "cloudflare_module",
    prerender: { routes: ["/about"] },
  },
});
