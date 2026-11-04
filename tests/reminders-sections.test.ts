import { describe, expect, it } from "vitest";
import {
  isAppleRemindersRequest,
  isAppleRemindersSectionSnapshot,
  type AppleRemindersRequest,
  type AppleRemindersResponse,
  type AppleRemindersSectionSnapshot,
  type AppleSectionReminder,
} from "../src/shared/apple-reminders";
import { parseSectionCalendarId, sectionCalendarId } from "../src/shared/reminders-sections";
import { createRemindersSectionsAdapter } from "../src/renderer/src/features/reminders/remindersSections";
import { reconcileRemindersProjects } from "../src/renderer/src/features/reminders/remindersProjects";
import { emptyRemindersSyncState, type RemindersSyncState } from "../src/shared/reminders-sync";
import { prepareRemindersContainerDeletion } from "../src/renderer/src/features/reminders/remindersDeletion";

const root = { sourceId: "icloud", calendarId: "native:list/root" };
const a = sectionCalendarId(root.calendarId, "section:a");
const b = sectionCalendarId(root.calendarId, "section:b");
const unsectioned = sectionCalendarId(root.calendarId, null);
const initial = (): AppleRemindersSectionSnapshot => ({
  list: { id: root.calendarId, title: "Obim test", sourceId: root.sourceId, sourceTitle: "iCloud", writable: true },
  sections: [
    { id: "section:a", title: "Research" },
    { id: "section:b", title: "Home" },
  ],
  reminders: [
    {
      id: "r1",
      externalId: "e1",
      revision: "1",
      calendarId: root.calendarId,
      sectionId: "section:a",
      title: "[Doing] Read",
      completed: false,
      tags: ["work"],
    },
    {
      id: "r2",
      revision: "1",
      calendarId: root.calendarId,
      sectionId: "section:b",
      title: "Sibling",
      completed: false,
      tags: [],
    },
  ],
  metadataRevision: "0".repeat(64),
});

const setup = (value = initial()) => {
  let native = structuredClone(value);
  const requests: AppleRemindersRequest[] = [];
  let sequence = 0;
  const response = (extra: object = {}): AppleRemindersResponse => ({
    success: true,
    sectionSnapshot: structuredClone(native),
    ...extra,
  });
  const call = async (request: AppleRemindersRequest): Promise<AppleRemindersResponse> => {
    expect(isAppleRemindersRequest(request)).toBe(true);
    requests.push(structuredClone(request));
    if (request.type === "section-snapshot") return response();
    if (!("expectedMetadataRevision" in request) || request.expectedMetadataRevision !== native.metadataRevision)
      return { success: false, error: "Metadata changed" };
    if (request.type === "create-section") {
      const section = { id: `new-${++sequence}`, title: request.title };
      native.sections.push(section);
      native.metadataRevision = sequence.toString(16).padStart(64, "0");
      return response({ section });
    }
    if (request.type === "rename-section") {
      const section = native.sections.find((item) => item.id === request.id)!;
      section.title = request.title;
      native.metadataRevision = (++sequence).toString(16).padStart(64, "0");
      return response({ section });
    }
    if (request.type === "delete-section") {
      native.sections = native.sections.filter((section) => section.id !== request.id);
      native.reminders = native.reminders.filter((reminder) => reminder.sectionId !== request.id);
      native.metadataRevision = (++sequence).toString(16).padStart(64, "0");
      return response();
    }
    if (request.type === "section-upsert") {
      const saved: AppleSectionReminder = {
        ...request.reminder,
        id: request.reminder.id ?? `new-reminder-${++sequence}`,
        revision: "2",
      };
      native.reminders = [...native.reminders.filter((reminder) => reminder.id !== saved.id), saved];
      native.metadataRevision = (++sequence).toString(16).padStart(64, "0");
      return response({ reminder: saved });
    }
    if (request.type === "section-delete") {
      native.reminders = native.reminders.filter((reminder) => reminder.id !== request.id);
      native.metadataRevision = (++sequence).toString(16).padStart(64, "0");
      return response();
    }
    throw new Error("Unexpected raw operation");
  };
  const adapter = createRemindersSectionsAdapter(root, call);
  return {
    adapter,
    requests,
    native: () => native,
    change: (next: AppleRemindersSectionSnapshot) => {
      native = next;
    },
  };
};

describe("scoped project-section adapter", () => {
  it("encodes root and section identities without allowing foreign or malformed containers", () => {
    expect(parseSectionCalendarId(a)).toEqual({ calendarId: root.calendarId, sectionId: "section:a" });
    expect(parseSectionCalendarId(unsectioned)).toEqual({ calendarId: root.calendarId, sectionId: null });
    for (const id of [
      "native-calendar",
      "obim-section::x",
      "obim-section:bad%:x",
      "obim-section:root:a:b",
      "obim-section:%72oot:a",
    ])
      expect(parseSectionCalendarId(id)).toBeUndefined();
  });

  it("reads only the bound real list and projects section IDs, titles and native tags", async () => {
    const h = setup();
    const listing = await h.adapter.apple({ type: "snapshot", calendarIds: [] });
    expect(listing.success && listing.snapshot?.lists.map((list) => list.id)).toEqual([a, b, unsectioned]);
    expect(listing.success && listing.snapshot?.reminders).toEqual([]);
    const result = await h.adapter.apple({ type: "snapshot", calendarIds: [a, b] });
    expect(result.success && result.snapshot?.reminders[0]).toMatchObject({
      calendarId: a,
      tags: ["work"],
      title: "[Doing] Read",
    });
    expect(h.requests).toEqual([
      { type: "section-snapshot", ...root },
      { type: "section-snapshot", ...root },
    ]);
  });

  it("rejects a foreign snapshot request before calling Apple", async () => {
    const h = setup();
    const result = await h.adapter.apple({ type: "snapshot", calendarIds: [sectionCalendarId("personal-list", "x")] });
    expect(result.success).toBe(false);
    expect(h.requests).toEqual([]);
  });

  it.each([
    { list: { ...initial().list, id: "other-list" } },
    { list: { ...initial().list, sourceId: "other-account" } },
    { reminders: [{ ...initial().reminders[0], tags: undefined }] },
    { reminders: [{ ...initial().reminders[0], sectionId: undefined }] },
    { metadataRevision: undefined },
    { sections: undefined },
    {
      sections: [
        { id: "a", title: "Research" },
        { id: "b", title: " research " },
      ],
    },
  ])("refuses missing or mismatched metadata rather than projecting an empty catalog (%j)", async (change) => {
    const adapter = createRemindersSectionsAdapter(root, async () => ({
      success: true,
      sectionSnapshot: { ...initial(), ...change } as AppleRemindersSectionSnapshot,
    }));
    const result = await adapter.apple({ type: "snapshot", calendarIds: [] });
    expect(result.success).toBe(false);
    expect(adapter.snapshot()).toBeUndefined();
  });

  it("requires a complete snapshot even after an otherwise successful write", async () => {
    let reads = 0;
    const adapter = createRemindersSectionsAdapter(root, async () =>
      reads++ ? { success: true, section: { id: "new", title: "New" } } : { success: true, sectionSnapshot: initial() },
    );
    const result = await adapter.apple({ type: "create-list", title: "New" });
    expect(result.success).toBe(false);
    expect(result).toMatchObject({ error: expect.stringContaining("complete section and tag metadata") });
  });

  it("reuses the project reconciler to create sections without creating or discovering real lists", async () => {
    const h = setup({ ...initial(), sections: [], reminders: [] });
    const snapshot = await h.adapter.apple({ type: "snapshot", calendarIds: [] });
    if (!snapshot.success || !snapshot.snapshot) throw new Error("Missing projected snapshot");
    const result = await reconcileRemindersProjects(
      { ...emptyRemindersSyncState(), enabled: true, sourceId: root.sourceId },
      [{ name: "Research" }],
      snapshot.snapshot,
      {
        current: () => true,
        apple: h.adapter.apple,
        save: async () => {},
        createProject: async (name) => expect(name).toBe("Inbox"),
        renameProject: async () => {},
      },
    );
    expect(result.state.mappings[0].calendarId).toBe(sectionCalendarId(root.calendarId, "new-1"));
    expect(h.requests.map((request) => request.type)).toEqual(["section-snapshot", "create-section"]);
    expect(h.native().list.id).toBe(root.calendarId);
  });

  it("renames the exact section with fresh catalog expectations", async () => {
    const h = setup();
    const result = await h.adapter.apple({ type: "rename-list", id: a, title: "Papers", expectedTitle: "Research" });
    expect(result).toMatchObject({ success: true, list: { id: a, title: "Papers" } });
    expect(h.requests[1]).toMatchObject({
      type: "rename-section",
      ...root,
      id: "section:a",
      expectedSections: initial().sections,
      expectedMetadataRevision: initial().metadataRevision,
    });
    expect(h.native().sections[1].title).toBe("Home");
  });

  it("maps a project move and native tags while preserving raw expected source membership", async () => {
    const h = setup();
    const result = await h.adapter.apple({
      type: "upsert",
      reminder: { id: "r1", calendarId: b, title: "[Review] Read", completed: false, tags: ["review"] },
      expected: { ...initial().reminders[0], calendarId: a },
    });
    expect(result).toMatchObject({ success: true, reminder: { id: "r1", calendarId: b, tags: ["review"] } });
    expect(h.requests[1]).toMatchObject({
      type: "section-upsert",
      reminder: { calendarId: root.calendarId, sectionId: "section:b" },
      expected: { calendarId: root.calendarId, sectionId: "section:a", tags: ["work"], revision: "1" },
    });
  });

  it.each(["", "# Notes\r\n\t- [ ] Zażółć 📝  \n"])(
    "passes exact notes through section writes and reads",
    async (notes) => {
      const value = initial();
      value.reminders[0].notes = "Original Apple note";
      const h = setup(value);
      const result = await h.adapter.apple({
        type: "upsert",
        reminder: { id: "r1", calendarId: a, title: "[Doing] Read", completed: false, tags: ["work"], notes },
        expected: { ...value.reminders[0], calendarId: a },
      });
      expect(result).toMatchObject({ success: true, reminder: { notes } });
      expect(h.requests[1]).toMatchObject({
        type: "section-upsert",
        reminder: { notes },
        expected: { notes: "Original Apple note" },
      });
    },
  );

  it("rejects native success when requested notes were not saved", async () => {
    const value = initial();
    value.reminders[0].notes = "Original Apple note";
    const adapter = createRemindersSectionsAdapter(root, async (request) => ({
      success: true,
      sectionSnapshot: value,
      ...(request.type === "section-upsert" ? { reminder: value.reminders[0] } : {}),
    }));
    const result = await adapter.apple({
      type: "upsert",
      reminder: { id: "r1", calendarId: a, title: "[Doing] Read", completed: false, tags: ["work"], notes: "New note" },
      expected: { ...value.reminders[0], calendarId: a },
    });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("all saved reminder fields") });
  });

  it("does not require a legacy write to replace existing Apple notes", async () => {
    const value = initial();
    value.reminders[0].notes = "Preserved Apple note";
    const adapter = createRemindersSectionsAdapter(root, async (request) => ({
      success: true,
      sectionSnapshot: value,
      ...(request.type === "section-upsert" ? { reminder: value.reminders[0] } : {}),
    }));
    const result = await adapter.apple({
      type: "upsert",
      reminder: { id: "r1", calendarId: a, title: "[Doing] Read", completed: false, tags: ["work"] },
      expected: { ...value.reminders[0], calendarId: a },
    });
    expect(result).toMatchObject({ success: true, reminder: { notes: "Preserved Apple note" } });
  });

  it("deletes exactly one section's expected reminders and preserves sibling sections", async () => {
    const h = setup();
    const result = await h.adapter.apple({
      type: "delete-list",
      id: a,
      sourceId: root.sourceId,
      expectedTitle: "Research",
      expectedReminders: [{ ...initial().reminders[0], calendarId: a }],
    });
    expect(result).toEqual({ success: true });
    expect(h.native().sections).toEqual([{ id: "section:b", title: "Home" }]);
    expect(h.native().reminders.map((reminder) => reminder.id)).toEqual(["r2"]);
    expect(h.native().list.id).toBe(root.calendarId);
    expect(h.requests[1]).toMatchObject({
      type: "delete-section",
      id: "section:a",
      expectedReminders: [{ id: "r1", sectionId: "section:a", tags: ["work"] }],
    });
  });

  it("refuses a deletion containing reminders from another section", async () => {
    const h = setup();
    const result = await h.adapter.apple({
      type: "delete-list",
      id: a,
      sourceId: root.sourceId,
      expectedTitle: "Research",
      expectedReminders: [{ ...initial().reminders[1], calendarId: b }],
    });
    expect(result.success).toBe(false);
    expect(h.requests.map((request) => request.type)).toEqual(["section-snapshot"]);
    expect(h.native().reminders).toHaveLength(2);
  });

  it("keeps the native default Inbox permanent and allows deleting individual unsectioned tasks", async () => {
    const value = initial();
    value.reminders[0].sectionId = null;
    const h = setup(value);
    const snapshot = await h.adapter.apple({ type: "snapshot", calendarIds: [unsectioned] });
    expect(snapshot.success && snapshot.snapshot?.lists.find((list) => list.id === unsectioned)?.title).toBe("Inbox");
    expect(
      (await h.adapter.apple({ type: "rename-list", id: unsectioned, title: "Changed", expectedTitle: "Inbox" }))
        .success,
    ).toBe(false);
    const result = await h.adapter.apple({
      type: "delete-list",
      id: unsectioned,
      sourceId: root.sourceId,
      expectedTitle: "Inbox",
      expectedReminders: [{ ...value.reminders[0], calendarId: unsectioned }],
    });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("cannot be deleted") });
    expect(h.requests.map((request) => request.type)).toEqual(["section-snapshot"]);
    expect(
      await h.adapter.apple({
        type: "delete",
        id: value.reminders[0].id,
        expected: { ...value.reminders[0], calendarId: unsectioned },
      }),
    ).toEqual({ success: true });
    expect(h.native().sections).toEqual(value.sections);
    expect(h.native().reminders.map((reminder) => reminder.id)).toEqual(["r2"]);
  });

  it.each([false, true])(
    "rejects the reserved native section name even when unsectioned is empty (%s)",
    async (hasUnsectioned) => {
      const value = initial();
      value.sections[0].title = "Inbox";
      if (hasUnsectioned) value.reminders[1].sectionId = null;
      const h = setup(value);
      expect(await h.adapter.apple({ type: "snapshot", calendarIds: [] })).toMatchObject({
        success: false,
        error: expect.stringContaining("Inbox is reserved"),
      });
      expect(h.requests).toHaveLength(1);
    },
  );

  it("does not checkpoint a native success when tag or ordinary-field readback is wrong", async () => {
    const value = initial();
    const adapter = createRemindersSectionsAdapter(root, async (request) => ({
      success: true,
      sectionSnapshot: value,
      ...(request.type === "section-upsert" ? { reminder: value.reminders[0] } : {}),
    }));
    const result = await adapter.apple({
      type: "upsert",
      reminder: { id: "r1", calendarId: a, title: "[Review] Changed", completed: false, tags: ["new"] },
      expected: { ...value.reminders[0], calendarId: a },
    });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("all saved reminder fields") });
  });

  it("rejects a sibling reminder returned for an existing update even when all desired fields match", async () => {
    const value = initial();
    const sibling = { ...value.reminders[0], id: "sibling", externalId: "sibling-external", title: "Changed" };
    const adapter = createRemindersSectionsAdapter(root, async (request) => ({
      success: true,
      sectionSnapshot: { ...value, reminders: [...value.reminders, sibling] },
      ...(request.type === "section-upsert" ? { reminder: sibling } : {}),
    }));
    const result = await adapter.apple({
      type: "upsert",
      reminder: { ...value.reminders[0], calendarId: a, title: "Changed" },
      expected: { ...value.reminders[0], calendarId: a },
    });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("all saved reminder fields") });
  });

  it("does not accept a section rename until the fresh catalog confirms it", async () => {
    const adapter = createRemindersSectionsAdapter(root, async (request) => ({
      success: true,
      sectionSnapshot: initial(),
      ...(request.type === "rename-section" ? { section: { id: request.id, title: request.title } } : {}),
    }));
    const result = await adapter.apple({ type: "rename-list", id: a, title: "Papers", expectedTitle: "Research" });
    expect(result.success).toBe(false);
  });

  it.each(["move", "delete"])(
    "the last unsectioned reminder can %s without suggesting Inbox deletion",
    async (change) => {
      const value = initial();
      value.reminders[0].sectionId = null;
      const h = setup(value);
      let state: RemindersSyncState = { ...emptyRemindersSyncState(), enabled: true, sourceId: root.sourceId };
      const projects = [{ name: "Inbox" }, { name: "Research" }, { name: "Home" }];
      const reconcile = async () => {
        const response = await h.adapter.apple({ type: "snapshot", calendarIds: [unsectioned, a, b] });
        if (!response.success || !response.snapshot) throw new Error("Missing projected snapshot");
        const result = await reconcileRemindersProjects(state, projects, response.snapshot, {
          current: () => true,
          apple: h.adapter.apple,
          save: async () => {},
          createProject: async () => {
            throw new Error("All projects already exist");
          },
          renameProject: async () => {
            throw new Error("No project was renamed");
          },
        });
        state = result.state;
        return { ...result, snapshot: response.snapshot };
      };
      await reconcile();
      const next = structuredClone(h.native());
      if (change === "move") next.reminders[0].sectionId = "section:a";
      else next.reminders.shift();
      h.change(next);
      const result = await reconcile();
      expect(result.state.pendingContainerDeletion).toBeUndefined();
      expect(result.state.mappings.find((mapping) => mapping.calendarId === unsectioned)).toMatchObject({
        project: "Inbox",
      });
      expect(result.state.mappings.some((mapping) => mapping.detached)).toBe(false);
      expect(result.snapshot.reminders.filter((reminder) => reminder.calendarId === unsectioned)).toEqual([]);
      expect(result.warnings).toEqual([]);
      expect(h.requests.every((request) => request.type === "section-snapshot")).toBe(true);
    },
  );

  it("pairs an empty Obim Inbox with Others and receives the next unsectioned reminder", async () => {
    const h = setup({ ...initial(), sections: [], reminders: [] });
    const response = await h.adapter.apple({ type: "snapshot", calendarIds: [] });
    if (!response.success || !response.snapshot) throw new Error("Missing projected snapshot");
    const result = await reconcileRemindersProjects(
      { ...emptyRemindersSyncState(), enabled: true, sourceId: root.sourceId },
      [{ name: "Inbox" }],
      response.snapshot,
      {
        current: () => true,
        apple: h.adapter.apple,
        save: async () => {},
        createProject: async () => {},
        renameProject: async () => {},
      },
    );
    expect(result.state.mappings).toEqual([
      { project: "Inbox", calendarId: unsectioned, baseProject: "Inbox", baseTitle: "Inbox" },
    ]);
    expect(h.native().sections).toEqual([]);
    expect(h.requests.map((request) => request.type)).toEqual(["section-snapshot"]);
    const next = structuredClone(h.native());
    next.reminders.push({ ...initial().reminders[0], sectionId: null });
    h.change(next);
    const imported = await h.adapter.apple({ type: "snapshot", calendarIds: [unsectioned] });
    expect(imported).toMatchObject({
      success: true,
      snapshot: { reminders: [{ id: "r1", calendarId: unsectioned, tags: ["work"] }] },
    });
  });

  it("refuses Inbox deletion before saving any durable deletion journal", async () => {
    const h = setup();
    const response = await h.adapter.apple({ type: "snapshot", calendarIds: [] });
    if (!response.success || !response.snapshot) throw new Error("Missing projected snapshot");
    const state: RemindersSyncState = {
      ...emptyRemindersSyncState(),
      enabled: true,
      sourceId: root.sourceId,
      mappings: [{ project: "Inbox", calendarId: unsectioned }],
    };
    let saved = false;
    await expect(
      prepareRemindersContainerDeletion(state, "Inbox", "to-apple", response.snapshot, {
        current: () => true,
        tasks: () => [],
        dirty: () => false,
        read: async () => "",
        exists: async () => false,
        trash: async () => {},
        removeProject: async () => {},
        apple: h.adapter.apple,
        save: async () => {
          saved = true;
        },
      }),
    ).rejects.toThrow("cannot be deleted");
    expect(saved).toBe(false);
    expect(state.pendingContainerDeletion).toBeUndefined();
    expect(h.requests).toHaveLength(1);
  });

  it("passes native conflict failures through without retrying writes", async () => {
    const h = setup();
    await h.adapter.apple({ type: "snapshot", calendarIds: [] });
    h.change({ ...h.native(), metadataRevision: "f".repeat(64) });
    expect(await h.adapter.apple({ type: "rename-list", id: a, title: "Papers", expectedTitle: "Research" })).toEqual({
      success: false,
      error: "Metadata changed",
    });
    expect(h.requests.filter((request) => request.type === "rename-section")).toHaveLength(1);
  });
});

describe("section native trust boundary", () => {
  const expectation = {
    ...root,
    expectedSections: initial().sections,
    expectedMetadataRevision: initial().metadataRevision,
  };
  it("accepts the bounded metadata operations", () => {
    const expected = initial().reminders[0];
    for (const request of [
      { type: "create-section-list", sourceId: root.sourceId, title: "Test" },
      { type: "section-snapshot", ...root },
      { type: "create-section", ...expectation, title: "Project" },
      { type: "rename-section", ...expectation, id: "section:a", title: "Project", expectedTitle: "Research" },
      {
        type: "delete-section",
        ...expectation,
        id: "section:a",
        expectedTitle: "Research",
        expectedReminders: [expected],
      },
      {
        type: "section-upsert",
        ...expectation,
        reminder: { calendarId: root.calendarId, sectionId: null, title: "New", completed: false, tags: [] },
      },
      {
        type: "section-upsert",
        ...expectation,
        reminder: {
          id: "r1",
          calendarId: root.calendarId,
          sectionId: "section:a",
          title: "New",
          completed: false,
          tags: [],
        },
        expected,
      },
      { type: "section-delete", ...expectation, id: "r1", expected },
    ])
      expect(isAppleRemindersRequest(request)).toBe(true);
    expect(isAppleRemindersSectionSnapshot(initial())).toBe(true);
  });

  it.each([
    { expectedMetadataRevision: undefined },
    { expectedSections: undefined },
    { expectedSections: [initial().sections[0], initial().sections[0]] },
    { expectedReminders: [{ ...initial().reminders[0], tags: undefined }] },
    { expectedReminders: [{ ...initial().reminders[0], tags: ["two words"] }] },
    { expectedReminders: [{ ...initial().reminders[0], tags: ["#literal"] }] },
    { expectedReminders: [{ ...initial().reminders[0], tags: ["Work", "work"] }] },
    { expectedReminders: [{ ...initial().reminders[0], sectionId: "other" }] },
    { expectedReminders: [{ ...initial().reminders[0], calendarId: "other" }] },
    { expectedReminders: [{ ...initial().reminders[0], revision: undefined }] },
  ])("rejects incomplete or widened deletion expectations (%j)", (change) => {
    expect(
      isAppleRemindersRequest({
        type: "delete-section",
        ...expectation,
        id: "section:a",
        expectedTitle: "Research",
        expectedReminders: [initial().reminders[0]],
        ...change,
      }),
    ).toBe(false);
  });
});
