import { rm } from "node:fs/promises";
import { join } from "node:path";

import { useLogger } from "@nuxt/kit";
import type { Nitro } from "nitropack/types";
import { rolldown } from "rolldown";

/* Loose shapes for Rollup objects, so the module does not depend on `rollup`. */
type Hook = ((this: unknown, ...args: any[]) => any) | { handler: Function };
type AnyPlugin = { name?: string; [hook: string]: unknown };
type Options = Record<string, any>;

export const PLUGIN_NAME = "nuxt-nitro-rolldown";
export const logger = useLogger(PLUGIN_NAME);

/** Nitro plugins whose work Rolldown does natively (or that it replaces). */
const DROPPED_PLUGINS = new Set([
  "commonjs",
  "commonjs--resolver",
  "node-resolve",
  "json",
  "inject",
  "terser",
]);

/** Rollup output keys that Rolldown rejects. */
const DROPPED_OUTPUT_KEYS = [
  "generatedCode",
  "importAttributesKey",
  "sourcemapExcludeSources",
  "inlineDynamicImports",
];

const EMPTY_ENTRY = "\0nuxt-nitro-rolldown:empty";
const JSON_ID_RE = /\.json(?:\?|$)/;
/** Output that still looks like JSON text, not a JS module. */
const JSON_TEXT_RE = /^\s*[[{"0-9tfn-]/;
const IMPORT_META_URL_RE = /\b_import_meta_url_\b/g;

/**
 * A Rollup plugin that, when Nitro calls `rollup.rollup(config)`, builds the
 * real bundle with Rolldown and hands Rollup back an empty build.
 *
 * It runs from Rollup's `options` hook, so it sees the final config (after
 * every other `rollup:before` hook) and runs after `buildProduction` has
 * scanned handlers and snapshotted storage, exactly where Rollup would have.
 */
export function rolldownTakeover(
  nitro: Nitro,
  inject: Record<string, string | string[]>,
): AnyPlugin {
  const tmpDir = join(
    nitro.options.buildDir,
    `.nuxt-nitro-rolldown-${process.pid}-${Date.now()}`,
  );

  const sink: AnyPlugin = {
    name: `${PLUGIN_NAME}:sink`,
    resolveId: (id: string) => (id === EMPTY_ENTRY ? id : null),
    load: (id: string) => (id === EMPTY_ENTRY ? "export {};" : null),
    outputOptions: () => ({ dir: tmpDir, format: "es" }),
    generateBundle(_: unknown, bundle: Record<string, unknown>) {
      for (const fileName of Object.keys(bundle)) delete bundle[fileName];
    },
    async writeBundle() {
      await rm(tmpDir, { recursive: true, force: true });
    },
  };

  return {
    name: PLUGIN_NAME,
    async options(inputOptions: Options) {
      const start = performance.now();
      const config = await toRolldownConfig(nitro, inputOptions, inject);
      const bundle = await rolldown(config.input);
      try {
        await bundle.write(config.output);
      } finally {
        await bundle.close();
      }
      // Nitro quiets the prerenderer's own logger, so log through ours.
      logger.info(
        `Bundled the ${nitro.options.preset} server with Rolldown in ${Math.round(performance.now() - start)}ms`,
      );
      return {
        input: EMPTY_ENTRY,
        plugins: [sink],
        onLog(level: string, log: { code?: string }, handler: Function) {
          if (log.code !== "EMPTY_BUNDLE") handler(level, log);
        },
      };
    },
  };
}

async function flattenPlugins(plugins: unknown): Promise<AnyPlugin[]> {
  const resolved = await plugins;
  if (!resolved) return [];
  if (!Array.isArray(resolved)) return [resolved as AnyPlugin];
  const nested = await Promise.all(resolved.map(flattenPlugins));
  return nested.flat();
}

/** Turn Nitro's final Rollup config into a Rolldown config. */
export async function toRolldownConfig(
  nitro: Nitro,
  inputOptions: Options,
  inject: Record<string, string | string[]>,
): Promise<{ input: Options; output: Options }> {
  const { output: rollupOutput = {}, plugins, ...input } = inputOptions;
  const allPlugins = await flattenPlugins(plugins);

  const output: Options = { ...rollupOutput };
  for (const key of DROPPED_OUTPUT_KEYS) delete output[key];
  if (rollupOutput.inlineDynamicImports) output.codeSplitting = false;
  output.minify = !!nitro.options.minify;

  const rolldownInput: Options = {
    ...input,
    plugins: allPlugins
      .filter((p) => !p.name?.startsWith(PLUGIN_NAME))
      .filter((p) => !DROPPED_PLUGINS.has(p.name ?? ""))
      .map(adaptPlugin),
    platform: "node",
    transform: {
      inject,
      // Rolldown decodes unhead's `typeof window` escape inside a string, so
      // the replace plugin's text replace at render time would break it.
      define: { "typeof window": JSON.stringify("undefined") },
    },
    resolve: {
      conditionNames: nitro.options.exportConditions,
      mainFields: ["main", "module"],
      extensions: [
        ".mjs",
        ".js",
        ".cjs",
        ".json",
        ".ts",
        ".mts",
        ".cts",
        ".tsx",
        ".jsx",
      ],
    },
  };
  return { input: rolldownInput, output };
}

function adaptPlugin(plugin: AnyPlugin): AnyPlugin {
  let adapted = plugin;
  if (plugin.name === "replace" && plugin.renderChunk) {
    // Keep only the `_import_meta_url_` rewrite; `typeof window` moves to
    // `transform.define`, and everything else was replaced at transform time.
    adapted = {
      ...adapted,
      renderChunk(code: string) {
        if (!code.includes("_import_meta_url_")) return null;
        return {
          code: code.replace(IMPORT_META_URL_RE, "import.meta.url"),
          map: null,
        };
      },
    };
  }
  const transform = adapted.transform as Hook | undefined;
  if (!transform) return adapted;
  const handler = (
    typeof transform === "function" ? transform : transform.handler
  ) as (this: unknown, code: string, id: string, ...rest: unknown[]) => any;
  async function wrapped(
    this: unknown,
    code: string,
    id: string,
    ...rest: unknown[]
  ) {
    const result = await handler.call(this, code, id, ...rest);
    if (!result || !JSON_ID_RE.test(id)) return result;
    const out = typeof result === "string" ? { code: result } : result;
    // A plugin turned a .json file into JS: tell Rolldown not to parse it as JSON.
    if (typeof out.code === "string" && !JSON_TEXT_RE.test(out.code)) {
      return { ...out, moduleType: "js" };
    }
    return result;
  }
  return {
    ...adapted,
    transform:
      typeof transform === "function"
        ? wrapped
        : { ...transform, handler: wrapped },
  };
}
