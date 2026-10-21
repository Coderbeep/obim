import { atom, type useStore } from "jotai";

type Store = ReturnType<typeof useStore>;

export type WorkspaceTransition = {
  background?: boolean;
  label: string;
  phase: "preparing" | "committing";
  cancel: () => void;
};
export const pdfLinkEditGateAtom = atom(false);
let pdfLinkEditGate = false;
const editorCompositions = new Set<string>();
const compositionWaiters = new Set<() => void>();
export const setEditorComposing = (owner: string, composing: boolean) => {
  if (composing) editorCompositions.add(owner);
  else editorCompositions.delete(owner);
  if (!editorCompositions.size) {
    for (const resolve of compositionWaiters) resolve();
    compositionWaiters.clear();
  }
};
export const hasEditorCompositions = () => editorCompositions.size > 0;
export const waitForEditorCompositions = async (cancellation?: Promise<void>) => {
  while (editorCompositions.size) {
    let wake!: () => void;
    const waiting = new Promise<"finished">((resolve) => {
      wake = () => resolve("finished");
      compositionWaiters.add(wake);
    });
    try {
      const result = await (cancellation
        ? Promise.race([waiting, cancellation.then(() => "cancelled" as const)])
        : waiting);
      if (result === "cancelled") return;
    } finally {
      compositionWaiters.delete(wake);
    }
  }
};

export const workspaceTransitionAtom = atom<WorkspaceTransition | null>(null);
export const WORKSPACE_TRANSITION_MESSAGE = "Wait for the workspace operation to finish, then try again.";

let activeTransition: WorkspaceTransitionLease | null = null;
let generation = 0;
let backgroundCompletion: Promise<void> | null = null;
let transitionCompletion: Promise<void> | null = null;
const pendingActivity = new Set<Promise<unknown>>();

export interface WorkspaceTransitionLease {
  readonly cancelled: boolean;
  readonly cancellation: Promise<void>;
  gateEdits(): boolean;
  commit(): boolean;
  release(): void;
}

export const isWorkspaceTransitionActive = () =>
  pdfLinkEditGate || (activeTransition !== null && backgroundCompletion === null);

/** Saves and disk-change reconciliation resume after link repair has updated buffer paths and versions. */
export const waitForBackgroundWorkspaceOperation = async () => {
  let waited = false;
  while (backgroundCompletion) {
    waited = true;
    await backgroundCompletion;
  }
  return waited;
};
/** File watcher reads must wait for foreground moves as well as background link repair. */
export const waitForWorkspaceTransition = async () => {
  while (transitionCompletion) await transitionCompletion;
};
export const getWorkspaceTransitionGeneration = () => generation;

/** Reserve disk mutations synchronously; background link repair keeps editing available. */
export const beginWorkspaceTransition = (
  store: Store,
  label: string,
  background = false,
): WorkspaceTransitionLease | null => {
  if (activeTransition) return null;
  let completeTransition!: () => void;
  transitionCompletion = new Promise<void>((resolve) => {
    completeTransition = resolve;
  });
  let completeBackground: (() => void) | undefined;
  if (background)
    backgroundCompletion = new Promise<void>((resolve) => {
      completeBackground = resolve;
    });
  let cancelled = false;
  let committed = false;
  let signalCancellation!: () => void;
  const cancellation = new Promise<void>((resolve) => {
    signalCancellation = resolve;
  });
  const lease: WorkspaceTransitionLease = {
    cancellation,
    get cancelled() {
      return cancelled;
    },
    gateEdits() {
      if (cancelled || activeTransition !== lease || editorCompositions.size) return false;
      pdfLinkEditGate = true;
      store.set(pdfLinkEditGateAtom, true);
      return true;
    },
    commit() {
      if (cancelled || activeTransition !== lease) return false;
      committed = true;
      store.set(workspaceTransitionAtom, { label, background, phase: "committing", cancel });
      return true;
    },
    release() {
      if (activeTransition !== lease) return;
      activeTransition = null;
      pdfLinkEditGate = false;
      store.set(pdfLinkEditGateAtom, false);
      backgroundCompletion = null;
      transitionCompletion = null;
      completeTransition();
      completeBackground?.();
      store.set(workspaceTransitionAtom, null);
    },
  };
  const cancel = () => {
    if (!committed) {
      cancelled = true;
      signalCancellation();
      lease.release();
    }
  };
  activeTransition = lease;
  generation += 1;
  store.set(workspaceTransitionAtom, { label, background, phase: "preparing", cancel });
  return lease;
};

/** Includes asynchronous completion work, such as placing an imported image in its owning editor. */
export const trackWorkspaceActivity = <T>(operation: () => Promise<T>): Promise<T> => {
  let promise: Promise<T>;
  try {
    promise = Promise.resolve(operation());
  } catch (error) {
    promise = Promise.reject(error);
  }
  pendingActivity.add(promise);
  void promise.then(
    () => pendingActivity.delete(promise),
    () => pendingActivity.delete(promise),
  );
  return promise;
};

export const waitForWorkspaceActivity = async () => {
  while (pendingActivity.size) await Promise.allSettled([...pendingActivity]);
};

/** Only the owner of a frozen snapshot may write while it drains saves or captures a copy. */
export const runWorkspaceMutation = <T>(operation: () => Promise<T>, lease?: WorkspaceTransitionLease): Promise<T> => {
  if (activeTransition && activeTransition !== lease) return Promise.reject(new Error(WORKSPACE_TRANSITION_MESSAGE));
  if (lease?.cancelled) return Promise.reject(new Error("Workspace operation cancelled."));
  return trackWorkspaceActivity(operation);
};
