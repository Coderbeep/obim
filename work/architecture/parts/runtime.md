# Web UI and Electron · `runtime`

[Map](../README.md) · [File index](../inventory.md) · [startup](../flows.md#startup) · [switch](../flows.md#switch) · [Decisions](../simplification.md#boundaries)

Own process startup, window lifecycle, OS access and the transport boundary. Feature handlers still decide which payloads and operations make sense. [workspace](workspace.md) decides whether pending work permits leaving.

## Start here

1. [`src/main/index.ts`](../../../src/main/index.ts) Read `./app-profile` first, feature registrars and side-effect imports next, then `app.whenReady` and the specific channel.
2. [`src/main/app-window.ts`](../../../src/main/app-window.ts) `createWindow` selects the preload and trusted dev URL or packaged document. `trusted-ipc.ts` wraps listeners.
3. [`src/preload/index.ts`](../../../src/preload/index.ts) Compare `contextBridge` calls with `src/renderer/src/env.d.ts` and the corresponding `src/shared` types.
4. [`src/renderer/src/main.tsx`](../../../src/renderer/src/main.tsx) Follow `initializeAppTheme`, `initializeSidebarPlacement` and the export-token branch into `App.tsx` or `NotePdfDocument`.

Also inspect `src/renderer/index.html` for CSP, `main-process-logging.ts` for guards, `WindowTitleBar.tsx`, `useWindowControls.ts`, `InitializationCard.tsx`, `AppErrorBoundary.tsx` for shell states. `clipboard-files.ts`, `external-links.ts`, `public-resource.ts` and the `media` protocol are separate privileged paths. [delivery](delivery.md) covers other HTML roots.

## State and contracts

Development redirects userData and sessionData to `obim-dev` before paths are captured. Main registers feature IPC and imports `workspace-session` for its side effect, cleans legacy config, registers `media`, creates a window and warms the index for a ready root. Focus rechecks degraded indexing. macOS activation can recreate a window. Quit closes Git status and indexing.

`registerTrustedRenderer` binds WebContents to one document. `isTrustedIpcSender` requires its live main frame and matching URL ignoring hash. Sandbox and context isolation are enabled, Node disabled. Preload throws without isolation, exposes `api` and `config`, serializes dropped files via `webUtils`, and returns listener removers. Shared types disappear at runtime. Check actual validation, e.g. `save-file` checks a version and resolves a workspace path, while `open-external-link` uses URL policy. A trusted sender alone does not validate data.

`App` checks `getWorkspaceStatusSync`, gates session, explorer, dialogs and panes on initialization and mounts long-lived hosts outside row lifetimes. `app-close-requested` uses a request ID, response and timeout. `media` queues a workspace read, resolves the decoded path and returns bytes or 404. The ordinary shell requires preload. The design catalog has separate browser entries.

## Change guide

For a new read-only file detail, extend the shared result, add a validated trusted handler beside related reads and a narrow preload method plus ambient declaration. Call it from a feature adapter with late-result checks. Reuse [files](files.md) resolution. No window change unless a new document or OS capability is involved. In preload, expose a fixed channel with `onSignal` for zero arguments or `onPayload<T>` for one data argument. Both dispose the exact registered listener. Keep the native event private. Check [preload tests](../../../tests/file-explorer/preload-import.test.ts) when changing either helper.

## Verification

Check rejected frames, navigation, matching close replies, removal on destruction and safe startup without a workspace. Mocked Electron cannot establish packaged CSP, permissions or OS behavior.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/trusted-ipc.test.ts tests/app-window.vitest.ts tests/app-profile.test.ts tests/main-process-logging.vitest.ts tests/workspace-close.vitest.tsx tests/electron-vite-config.vitest.ts
```
