import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { defineNuxtModule } from "@nuxt/kit";
import type { Nitro } from "nitropack/types";

import { logger, PLUGIN_NAME, rolldownTakeover } from "./rolldown";
import { isSupportedNitropack, SUPPORTED_RANGE } from "./version";

type DefineEnv = (options: Record<string, unknown>) => {
  env: { inject: Record<string, string | string[]> };
};

function resolveFrom(id: string, from: string): string | undefined {
  try {
    return createRequire(from).resolve(id);
  } catch {
    return undefined;
  }
}

/** Load the `unenv` that Nuxt's nitropack itself uses. */
async function loadDefineEnv(rootDir: string): Promise<DefineEnv | undefined> {
  const root = join(rootDir, "package.json");
  const nuxt = resolveFrom("nuxt/package.json", root);
  const server = nuxt && resolveFrom("@nuxt/nitro-server/package.json", nuxt);
  const nitropack = resolveFrom(
    "nitropack/package.json",
    server ?? nuxt ?? root,
  );
  const unenv = nitropack && resolveFrom("unenv", nitropack);
  if (!unenv) return undefined;
  const mod = await import(pathToFileURL(unenv).href);
  return typeof mod.defineEnv === "function" ? mod.defineEnv : undefined;
}

/** The inject map that nitropack's `getRollupConfig` computes. */
function computeInject(nitro: Nitro, defineEnv: DefineEnv) {
  const { env } = defineEnv({
    nodeCompat: nitro.options.node === false,
    npmShims: true,
    resolve: true,
    presets: nitro.options.unenv,
    overrides: { alias: nitro.options.alias },
  });
  return env.inject;
}

function attach(nitro: Nitro, defineEnv: DefineEnv) {
  nitro.hooks.hook("rollup:before", (nitro, rollupConfig) => {
    if (nitro.options.dev || !Array.isArray(rollupConfig.plugins)) return;
    rollupConfig.plugins.unshift(
      rolldownTakeover(nitro, computeInject(nitro, defineEnv)) as never,
    );
  });
  // The prerenderer (preset `nitro-prerender`) is a separate Nitro instance.
  nitro.hooks.hook("prerender:init", (renderer) => attach(renderer, defineEnv));
}

export default defineNuxtModule({
  meta: { name: PLUGIN_NAME },
  setup(_options, nuxt) {
    if (nuxt.options.dev) return;
    nuxt.hook("nitro:init", async (nitro) => {
      const meta = (
        nitro as { meta?: { version?: string; majorVersion?: number } }
      ).meta;
      if (meta?.majorVersion !== 2 || !isSupportedNitropack(meta.version)) {
        logger.warn(
          `nitropack ${meta?.version ?? "(unknown)"} is outside the tested range ${SUPPORTED_RANGE}; building with Rollup.`,
        );
        return;
      }
      const defineEnv = await loadDefineEnv(nuxt.options.rootDir);
      if (!defineEnv) {
        logger.warn("Could not load nitropack's unenv; building with Rollup.");
        return;
      }
      attach(nitro as unknown as Nitro, defineEnv);
    });
  },
});
