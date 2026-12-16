# Delivery and verification · `delivery`

[Map](../README.md) · [File index](../inventory.md) · [startup](../flows.md#startup) · [Decisions](../simplification.md#native-build)

Own build roots, package API verification, CI and release artifacts. [runtime](runtime.md) owns actual Electron composition. [editor](editor.md) owns source behavior. The catalog is for browser inspection. No production web workspace build was found.

## Start here

1. [`package.json`](../../../package.json) Compare `verify`, `dev`, `build`, `design-graph` and `build:mac` with `.github/workflows/{ci,release}.yml`.
2. [`electron.vite.config.ts`](../../../electron.vite.config.ts) Main, preload and renderer are separate targets. `pdfAssetsPlugins` serves/emits cmaps, standard_fonts, iccs and wasm. Development CSP changes apply only on serve.
3. [`install-dependencies/action.yml`](../../../.github/actions/install-dependencies/action.yml) fetches the pinned private editor using a read-only deploy key before running the frozen install. Fork PRs skip the private CI job.
4. [`vitest.config.mts`](../../../vitest.config.mts) defines Node and renderer projects using [`tests/setup.ts`](../../../tests/setup.ts).

`tsconfig*.json`, `eslint.config.mjs`, `pnpm-workspace.yaml`, lockfile, `components.json`, `postcss.config.js`, `.nvmrc`, `vite.design-graph.config.ts` and `electron-builder.yml` are root controls. Native build scripts and `build/*` supply helpers and packaging assets. `scripts/benchmark-pdf-geometry.mjs` compares a baseline. `scripts/inventory-buttons.mjs` writes a generated catalog input.

## State and contracts

`@shared` resolves to `src/shared`, `@renderer` to `src/renderer/src` on web and tests. Node/tests TypeScript also map `@/*` to main. Do not assume every TypeScript path exists in Vite. Root TS is references-only. Obim consumes a prebuilt Git revision of `@obim/editor` through package exports. Preserve compatible React, CodeMirror and Lezer peers. Main also reaches editor leaf helpers via shared re-exports.

[`architecture.test.ts`](../../../tests/architecture.test.ts) checks process imports and cycles in the normal test suite. ESLint confines atom construction to renderer store and restricts React, feature imports and direct preload globals there. It does not enforce transitive purity. `calendarStore` and `dailyNoteDirectoryStore` import renderer config. `explorerSortStore` uses storage. `store-lifecycle`, `trusted-ipc` and `electron-vite-config` test concrete boundaries.

Builder includes out and package metadata. macOS adds two helpers and purpose strings. Darwin scripts use xcrun, Swift, lipo and Objective-C for Reminders. Linux CI verifies, builds and checks unpacked packaging. Tag release checks version and main ancestry, verifies, builds DMGs, NSIS, AppImage and deb, builds and tests universal Reminders and Calendar helpers before packaging, checks signatures and both packaged helper architecture slices, and creates a draft with checksums. Release overrides signing/notarization. See [release gap](../simplification.md#native-build).

On macOS the renderer's serve hook prepares a cached Obim Dev bundle via [prepare-mac-dev.mjs](../../../scripts/prepare-mac-dev.mjs). It reuses the release purpose strings and beta entitlements. Electron Vite invokes [launch-mac-dev.swift](../../../native/launch-mac-dev.swift) through `ELECTRON_EXEC_PATH` to launch that bundle with its own permission identity and forward shutdown. Explicit executable overrides take precedence. Keep this cache outside packaged output.

## Change guide

For a new editor export, update the separate package, pin a prebuilt `package-v*` commit in the manifest, refresh the lockfile with `pnpm install` and verify the importing application paths. For a new PDF asset family change dev and packaged plugin allowlists together. For native changes also check bundle resources, architecture slices and actual release workflow.

## Checks

Use Node 26.7.0 and pnpm 11.19.0 with `pnpm install --frozen-lockfile`. A fresh install needs SSH access to the private editor repository. See [build instructions](../../../README.md#build-from-source). The application consumes the installed editor directly. Package builds and package-level tests live in that repository.

`pnpm run verify` covers typecheck, non-fixing lint and tests. `pnpm run build` additionally produces app and native output. `pnpm run lint` modifies files.

Root `.test.ts(x)` uses Node and `.vitest.ts(x)` jsdom by project, subject to file overrides. Root setup supplies a storage fallback. Coverage thresholds apply to selected extension and explorer paths, not the entire app. Browser and native checks require separate environments. All commands here are recommendations.

From the repository root, run

```sh
pnpm exec vitest run tests/electron-vite-config.vitest.ts tests/design-graph.test.ts tests/trusted-ipc.test.ts tests/store-lifecycle.test.ts
```
