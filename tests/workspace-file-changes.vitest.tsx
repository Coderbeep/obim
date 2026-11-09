import { beginWorkspaceTransition, setEditorComposing } from "../src/renderer/src/store/workspaceTransitionStore";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readTextFile: vi.fn(), saveFile: vi.fn() }));

vi.mock("@renderer/features/files/workspaceFileService", () => ({
  readTextFile: mocks.readTextFile,
  saveFile: mocks.saveFile,
}));

import { useWorkspaceFileChanges } from "../src/renderer/src/app/useWorkspaceFileChanges";
import { fileBufferIdentitiesAtom, fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { reloadRevisionAtom } from "../src/renderer/src/store/fileExplorerStore";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";
import type { WorkspaceFileChange } from "../src/shared/workspace-change";

const path = "/notes/Note.md";
const openedVersion = { id: "note", mtimeMs: 1, sizeBytes: 3 };
const changedVersion = { id: "note", mtimeMs: 2, sizeBytes: 7 };

describe("external workspace changes", () => {
  let listener: ((changes: WorkspaceFileChange[]) => void) | undefined;

  beforeEach(() => {
    listener = undefined;
    mocks.saveFile.mockReset().mockResolvedValue({ success: true, version: changedVersion });
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        onWorkspaceFilesChanged: vi.fn((callback: (changes: WorkspaceFileChange[]) => void) => {
          listener = callback;
          return () => {
            listener = undefined;
          };
        }),
      },
    });
  });

  afterEach(() => {
    cleanup();
    mocks.readTextFile.mockReset();
  });

  const setup = () => {
    const store = createStore();
    store.set(fileBuffersByPathAtom, {
      [path]: { editorText: "Old", savedText: "Old", version: openedVersion },
    });
    const wrapper = ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>;
    renderHook(() => useWorkspaceFileChanges(true), { wrapper });
    return store;
  };

  it("refreshes the tree and silently reloads a clean open note", async () => {
    mocks.readTextFile.mockResolvedValue({ success: true, content: "Changed", version: changedVersion });
    const store = setup();

    act(() => listener?.([{ kind: "change", path }]));

    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("Changed"));
    expect(store.get(reloadRevisionAtom)).toBe(1);
    expect(store.get(notificationsAtom)).toHaveLength(0);
    expect(store.get(fileSaveStatesByPathAtom)[path]?.phase).toBe("saved");
  });

  it("silently accepts a metadata-only version change", async () => {
    mocks.readTextFile.mockResolvedValue({ success: true, content: "Old", version: changedVersion });
    const store = setup();

    act(() => listener?.([{ kind: "change", path }]));

    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].version).toEqual(changedVersion));
    expect(store.get(fileSaveStatesByPathAtom)[path]).toBeUndefined();
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });
  it("waits for a foreground grouped move before reading filesystem events", async () => {
    const store = setup();
    mocks.readTextFile.mockResolvedValue({ success: true, content: "Old", version: openedVersion });
    const lease = beginWorkspaceTransition(store, "Moving PDF and notes");
    if (!lease) throw new Error("Expected a transition lease");
    try {
      act(() => listener?.([{ kind: "rename", path }]));
      await Promise.resolve();
      expect(mocks.readTextFile).not.toHaveBeenCalled();
    } finally {
      act(() => lease.release());
    }
    await waitFor(() => expect(mocks.readTextFile).toHaveBeenCalledWith(path));
    expect(store.get(notificationsAtom)).toEqual([]);
  });
  it("merges and persists a disjoint remote edit with an unsaved draft", async () => {
    const store = setup();
    store.set(fileBuffersByPathAtom, {
      [path]: { savedText: "title\nbody\n", editorText: "title\nmy draft\n", version: openedVersion },
    });
    mocks.readTextFile.mockResolvedValue({ success: true, content: "agent title\nbody\n", version: changedVersion });
    act(() => listener?.([{ kind: "change", path }]));
    await waitFor(() => expect(mocks.saveFile).toHaveBeenCalledWith(path, "agent title\nmy draft\n", changedVersion));
    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].savedText).toBe("agent title\nmy draft\n"));
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });

  it("preserves the original base and latest remote through repeated overlapping changes", async () => {
    const store = setup();
    store.set(fileBuffersByPathAtom, { [path]: { savedText: "Old", editorText: "My draft", version: openedVersion } });
    mocks.readTextFile.mockResolvedValue({ success: true, content: "Agent version", version: changedVersion });
    act(() => listener?.([{ kind: "change", path }]));
    await waitFor(() => expect(store.get(fileSaveStatesByPathAtom)[path]?.remote?.content).toBe("Agent version"));
    mocks.readTextFile.mockResolvedValue({
      success: true,
      content: "New agent version",
      version: { ...changedVersion, mtimeMs: 3 },
    });
    act(() => listener?.([{ kind: "change", path }]));
    await waitFor(() => expect(store.get(fileSaveStatesByPathAtom)[path]?.remote?.content).toBe("New agent version"));
    expect(store.get(fileBuffersByPathAtom)[path]).toEqual({
      savedText: "Old",
      editorText: "My draft",
      version: openedVersion,
    });
    expect(store.get(notificationsAtom)).toHaveLength(1);
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });

  it("ignores a superseded read and reruns once for the latest event", async () => {
    let finish!: (result: unknown) => void;
    mocks.readTextFile
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue({ success: true, content: "Final", version: changedVersion });
    const store = setup();
    act(() => listener?.([{ kind: "change", path }]));
    await waitFor(() => expect(mocks.readTextFile).toHaveBeenCalledTimes(1));
    act(() => listener?.([{ kind: "change", path }]));
    expect(mocks.readTextFile).toHaveBeenCalledTimes(1);
    await act(async () => finish({ success: true, content: "Obsolete", version: changedVersion }));
    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("Final"));
    expect(mocks.readTextFile).toHaveBeenCalledTimes(2);
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });

  it("does not apply a read to a replacement buffer at the same path", async () => {
    let finish!: (result: unknown) => void;
    mocks.readTextFile.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const store = setup();
    act(() => listener?.([{ kind: "change", path }]));
    await waitFor(() => expect(mocks.readTextFile).toHaveBeenCalled());
    act(() => {
      store.set(fileBufferIdentitiesAtom, { [path]: {} });
      store.set(fileBuffersByPathAtom, { [path]: { savedText: "Reopened", editorText: "Reopened" } });
    });
    await act(async () => finish({ success: true, content: "Obsolete", version: changedVersion }));
    expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("Reopened");
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });

  it("recovers missed events on focus and reads content even when stat metadata matches", async () => {
    const store = setup();
    mocks.readTextFile.mockResolvedValue({ success: true, content: "Same-stat edit", version: openedVersion });
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("Same-stat edit"));
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });

  it("retries temporary read failures and preserves the buffer when the file stays missing", async () => {
    const store = setup();
    mocks.readTextFile
      .mockResolvedValueOnce({ success: false, error: "File changed while opening" })
      .mockResolvedValueOnce({ success: true, content: "Changed", version: changedVersion });
    act(() => listener?.([{ kind: "rename", path }]));
    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("Changed"));
    expect(store.get(notificationsAtom)).toHaveLength(0);
    mocks.readTextFile.mockResolvedValue({ success: false, error: "ENOENT" });
    act(() => listener?.([{ kind: "rename", path }]));
    await waitFor(() => expect(store.get(fileSaveStatesByPathAtom)[path]?.phase).toBe("conflict"));
    expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("Changed");
  });
  it("waits for composition and reconciles against the committed local text", async () => {
    const store = setup();
    store.set(fileBuffersByPathAtom, {
      [path]: { savedText: "title\nbody\n", editorText: "title\nbody\n", version: openedVersion },
    });
    mocks.readTextFile.mockResolvedValue({ success: true, content: "remote title\nbody\n", version: changedVersion });
    setEditorComposing("test-composition", true);
    try {
      act(() => listener?.([{ kind: "change", path }]));
      await Promise.resolve();
      expect(mocks.readTextFile).not.toHaveBeenCalled();
      act(() =>
        store.set(fileBuffersByPathAtom, (buffers) => ({
          ...buffers,
          [path]: { ...buffers[path], editorText: "title\n日本語\n" },
        })),
      );
    } finally {
      setEditorComposing("test-composition", false);
    }
    await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("remote title\n日本語\n"));
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });
});
