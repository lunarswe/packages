# lunarswe/packages

Small npm packages that Lunar projects install. They are public only so that installs need no token: they are internal to Lunar and unsupported. Keep each package minimal, with no README. The shared Lunar rules in `lunarswe/.github` (`AGENTS.md`) apply here too.

## Layout

A Bun workspace. Each package lives in `packages/<name>/`, with its source in `src/`, tests in `test/`, and the build in `dist/` (not committed).

- `packages/nuxt-nitro-rolldown`: `@lunarswe/nuxt-nitro-rolldown`, a Nuxt module that makes Nitro v2 (nitropack `>=2.13.5 <2.15`) bundle production builds, including the prerenderer, with Rolldown instead of Rollup. It takes over from Rollup's `options` hook, builds with Rolldown into Nitro's server directory and gives Rollup an empty build. Outside the tested nitropack range, or on Nitro v3, it logs a warning and leaves the build to Rollup. Retire it once projects are on Nuxt 5 / Nitro v3, where Rolldown is native. The fixture build pins `vite` to 8.3.5 through root `overrides`: Vite 8.4.0 fails the Nuxt 4.6.3 SSR build with this hoisted layout, unrelated to the module.

## Commands

Run from the repository root (CI runs the same):

- `bun install --frozen-lockfile`
- `bun fmt --check` (or `bun fmt` to fix)
- `bun check` (typecheck, through the root `tsconfig.json` references)
- `bun run build` (`bun build` for the ESM, `tsc --emitDeclarationOnly` for `.d.ts`: Bun cannot emit declarations)
- `bun run test` (`bun test`; for nuxt-nitro-rolldown it builds the Nuxt fixture in `test/fixture`, so build first)

## Release

CI (`.github/workflows/ci.yml`) runs on every PR and push to `main`, on GitHub-hosted runners only (this repository is public; never use the self-hosted runner).

To publish, bump `version` in the package's `package.json` through a PR, merge it, then tag the merged commit on `main` as `<package>@<version>` (the directory name, for example `nuxt-nitro-rolldown@0.1.0`) and push the tag. `.github/workflows/release.yml` checks that the tag matches the package version and that the commit is on `main`, runs the full check, and runs `bun publish --access public` with the `NPM_TOKEN` secret. `bun publish` cannot attach npm provenance.
