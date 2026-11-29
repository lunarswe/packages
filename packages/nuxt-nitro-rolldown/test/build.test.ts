import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { isSupportedNitropack } from "../src/version";

const fixture = fileURLToPath(new URL("./fixture", import.meta.url));
const output = join(fixture, ".output");

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

describe("isSupportedNitropack", () => {
  test.each([
    ["2.13.5", true],
    ["2.13.9", true],
    ["2.14.0", true],
    ["2.14.12", true],
    ["2.13.4", false],
    ["2.15.0", false],
    ["2.14.0-beta.1", false],
    ["3.0.0", false],
    ["", false],
    [undefined, false],
  ])("%p → %p", (version, expected) => {
    expect(isSupportedNitropack(version)).toBe(expected);
  });
});

describe("fixture build", () => {
  let exitCode: number;
  let log: string;

  beforeAll(async () => {
    if (
      !existsSync(fileURLToPath(new URL("../dist/module.mjs", import.meta.url)))
    ) {
      throw new Error("Run `bun run build` before the tests.");
    }
    await rm(output, { recursive: true, force: true });
    await rm(join(fixture, "node_modules"), { recursive: true, force: true });
    await rm(join(fixture, ".nuxt"), { recursive: true, force: true });
    // `bun x` honours the nuxt bin's node shebang, as `bun run build` does.
    const proc = Bun.spawn(["bun", "x", "nuxt", "build"], {
      cwd: fixture,
      env: { ...process.env, NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    exitCode = await proc.exited;
    log = stdout + stderr;
  });

  test("succeeds", () => {
    if (exitCode !== 0) console.error(log);
    expect(exitCode).toBe(0);
  });

  // Rolldown emits its runtime helpers as their own chunk; Rollup never does.
  // (The "Bundled ... with Rolldown" log line is hidden when `CI` is set.)
  test("bundles the server with Rolldown", () => {
    expect(
      existsSync(join(output, "server/chunks/virtual/rolldown-runtime.mjs")),
    ).toBe(true);
  });

  test("bundles the prerenderer with Rolldown", async () => {
    const runtimes = (await listFiles(fixture)).filter((f) =>
      f.endsWith("/prerender/chunks/virtual/rolldown-runtime.mjs"),
    );
    expect(runtimes.length).toBe(1);
  });

  test("every output .mjs passes node --check", async () => {
    const files = (await listFiles(join(output, "server"))).filter((f) =>
      f.endsWith(".mjs"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const proc = Bun.spawnSync(["node", "--check", file], { stderr: "pipe" });
      if (proc.exitCode !== 0) console.error(file, proc.stderr.toString());
      expect(proc.exitCode).toBe(0);
    }
  });

  test("writes the prerendered HTML", async () => {
    const html = await Bun.file(join(output, "public/about/index.html")).text();
    expect(html).toContain("Prerendered about page");
  });
});
