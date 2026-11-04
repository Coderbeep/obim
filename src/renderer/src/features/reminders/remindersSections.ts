import {
  isAppleRemindersSectionSnapshot,
  isAppleRemindersTags,
  type AppleReminder,
  type AppleReminderList,
  type AppleRemindersRequest,
  type AppleRemindersResponse,
  type AppleRemindersSectionSnapshot,
  type AppleRemindersSnapshot,
  type AppleSectionReminder,
} from "@shared/apple-reminders";
import { parseSectionCalendarId, sectionCalendarId } from "@shared/reminders-sections";
import { taskBoardProjectNameKey } from "@renderer/shared/taskBoard";

export const REMINDERS_UNSECTIONED_PROJECT = "Inbox";

/** Reuse the guarded project/list engine inside one explicitly bound real list. */
export const createRemindersSectionsAdapter = (
  connection: { sourceId: string; calendarId: string },
  callNative: (request: AppleRemindersRequest) => Promise<AppleRemindersResponse>,
) => {
  let latest: AppleRemindersSectionSnapshot | undefined;
  const scope = { sourceId: connection.sourceId, calendarId: connection.calendarId };
  const accept = (value: unknown) => {
    if (!isAppleRemindersSectionSnapshot(value))
      throw new Error("Apple did not return complete section and tag metadata. Nothing was treated as deleted.");
    if (value.list.id !== scope.calendarId || value.list.sourceId !== scope.sourceId)
      throw new Error("Apple returned a different Reminders list or account. Synchronization stopped.");
    const names = new Set<string>();
    for (const section of value.sections) {
      const key = taskBoardProjectNameKey(section.title);
      if (!key || names.has(key)) throw new Error("Give each Reminders section a distinct name before syncing.");
      names.add(key);
    }
    if (names.has(taskBoardProjectNameKey(REMINDERS_UNSECTIONED_PROJECT)))
      throw new Error(
        "Inbox is reserved for Apple's unsectioned reminders. Rename the actual Inbox section before syncing. No reminders were changed.",
      );
    latest = structuredClone(value);
    return latest;
  };
  const invoke = async (request: AppleRemindersRequest) => {
    const response = await callNative(request);
    if (!response.success) throw new Error(response.error);
    accept(response.sectionSnapshot);
    return response;
  };
  const projectedList = (id: string | null, title: string): AppleReminderList => ({
    ...latest!.list,
    id: sectionCalendarId(scope.calendarId, id),
    title,
  });
  const projectedReminder = (reminder: AppleSectionReminder): AppleReminder => ({
    ...reminder,
    calendarId: sectionCalendarId(scope.calendarId, reminder.sectionId),
    tags: [...reminder.tags],
  });
  const project = (): AppleRemindersSnapshot => {
    if (!latest) throw new Error("Read the selected Reminders list before syncing its sections.");
    return {
      lists: [
        ...latest.sections.map((section) => projectedList(section.id, section.title)),
        projectedList(null, REMINDERS_UNSECTIONED_PROJECT),
      ],
      reminders: latest.reminders.map(projectedReminder),
      defaultSourceId: scope.sourceId,
      sources: [{ id: scope.sourceId, title: latest.list.sourceTitle }],
    };
  };
  const decode = (id: string) => {
    const parsed = parseSectionCalendarId(id);
    if (!parsed || parsed.calendarId !== scope.calendarId)
      throw new Error("A section operation targeted a different Reminders list. Nothing was changed.");
    return parsed.sectionId;
  };
  const rawReminder = (reminder: AppleReminder): AppleSectionReminder => {
    if (!isAppleRemindersTags(reminder.tags))
      throw new Error("The reminder's tag snapshot is unavailable. Refresh before syncing.");
    return {
      ...reminder,
      calendarId: scope.calendarId,
      sectionId: decode(reminder.calendarId),
      tags: [...reminder.tags],
    };
  };
  const expectations = () => {
    if (!latest) throw new Error("Read the selected Reminders list before changing its sections.");
    return {
      ...scope,
      expectedMetadataRevision: latest.metadataRevision,
      expectedSections: latest.sections.map((section) => ({ ...section })),
    };
  };
  const ensureSnapshot = async () => {
    if (!latest) await invoke({ type: "section-snapshot", ...scope });
  };
  const apple = async (request: AppleRemindersRequest): Promise<AppleRemindersResponse> => {
    try {
      if (request.type === "snapshot") {
        // Reject foreign IDs before asking the native store for any data.
        request.calendarIds.forEach(decode);
        await invoke({ type: "section-snapshot", ...scope, ...(request.requestAccess ? { requestAccess: true } : {}) });
        const snapshot = project();
        snapshot.reminders = snapshot.reminders.filter((reminder) => request.calendarIds.includes(reminder.calendarId));
        return { success: true, snapshot };
      }
      await ensureSnapshot();
      if (request.type === "create-list") {
        if (request.sourceId !== undefined && request.sourceId !== scope.sourceId)
          throw new Error("Choose the bound Reminders account for project sections.");
        if (taskBoardProjectNameKey(request.title) === taskBoardProjectNameKey(REMINDERS_UNSECTIONED_PROJECT))
          return { success: true, list: projectedList(null, REMINDERS_UNSECTIONED_PROJECT) };
        const response = await invoke({ type: "create-section", ...expectations(), title: request.title });
        if (
          !response.section ||
          response.section.title !== request.title ||
          !latest!.sections.some((section) => section.id === response.section!.id && section.title === request.title)
        )
          throw new Error("Apple did not confirm the created section. Refresh before trying again.");
        return { success: true, list: projectedList(response.section.id, response.section.title) };
      }
      if (request.type === "rename-list") {
        const id = decode(request.id);
        if (id === null)
          throw new Error(
            "Inbox represents Apple's permanent unsectioned reminders and cannot be renamed. Move its tasks into another project instead.",
          );
        if (taskBoardProjectNameKey(request.title) === taskBoardProjectNameKey(REMINDERS_UNSECTIONED_PROJECT))
          throw new Error("Inbox is reserved for Apple's unsectioned reminders. Choose another section name.");
        const response = await invoke({
          type: "rename-section",
          ...expectations(),
          id,
          title: request.title,
          expectedTitle: request.expectedTitle,
        });
        if (
          !response.section ||
          response.section.id !== id ||
          response.section.title !== request.title ||
          !latest!.sections.some((section) => section.id === id && section.title === request.title)
        )
          throw new Error("Apple did not confirm the renamed section. Refresh before trying again.");
        return { success: true, list: projectedList(id, response.section.title) };
      }
      if (request.type === "delete-list") {
        if (request.sourceId !== scope.sourceId)
          throw new Error("The section deletion belongs to a different account.");
        const id = decode(request.id);
        if (id === null)
          throw new Error(
            "Inbox represents Apple's permanent unsectioned reminders and cannot be deleted. Move or delete its individual tasks instead.",
          );
        const expectedReminders = request.expectedReminders.map(rawReminder);
        if (expectedReminders.some((reminder) => reminder.sectionId !== id))
          throw new Error("Section deletion contains reminders from another section. Nothing was deleted.");
        await invoke({
          type: "delete-section",
          ...expectations(),
          id,
          expectedTitle: request.expectedTitle,
          expectedReminders,
        });
        if (
          latest!.sections.some((section) => section.id === id) ||
          latest!.reminders.some((reminder) =>
            expectedReminders.some(
              (expected) =>
                expected.id === reminder.id || (expected.externalId && expected.externalId === reminder.externalId),
            ),
          )
        )
          throw new Error("Apple did not confirm the complete section deletion. Local notes were preserved.");
        return { success: true };
      }
      if (request.type === "upsert") {
        const id = decode(request.reminder.calendarId);
        if (!isAppleRemindersTags(request.reminder.tags)) throw new Error("The task's native tag set is unavailable.");
        const response = await invoke({
          type: "section-upsert",
          ...expectations(),
          reminder: {
            ...request.reminder,
            calendarId: scope.calendarId,
            sectionId: id,
            tags: [...request.reminder.tags],
          },
          ...(request.expected ? { expected: rawReminder(request.expected) } : {}),
        });
        const saved = response.reminder && latest!.reminders.find((reminder) => reminder.id === response.reminder!.id);
        if (
          !saved ||
          (request.reminder.id !== undefined && saved.id !== request.reminder.id) ||
          (request.reminder.externalId !== undefined && saved.externalId !== request.reminder.externalId) ||
          saved.sectionId !== id ||
          saved.title !== request.reminder.title ||
          (request.reminder.notes !== undefined && saved.notes !== request.reminder.notes) ||
          saved.completed !== request.reminder.completed ||
          saved.dueDate !== request.reminder.dueDate ||
          saved.priority !== request.reminder.priority ||
          JSON.stringify(saved.tags.map((tag) => tag.toLocaleLowerCase()).sort()) !==
            JSON.stringify(request.reminder.tags.map((tag) => tag.toLocaleLowerCase()).sort())
        )
          throw new Error(
            "Apple did not confirm all saved reminder fields, tags and section. Refresh before retrying.",
          );
        return { success: true, reminder: projectedReminder(saved) };
      }
      if (request.type === "delete") {
        const expected = rawReminder(request.expected);
        await invoke({
          type: "section-delete",
          ...expectations(),
          id: request.id,
          ...(request.externalId ? { externalId: request.externalId } : {}),
          expected,
        });
        if (
          latest!.reminders.some(
            (reminder) =>
              reminder.id === expected.id || (expected.externalId && reminder.externalId === expected.externalId),
          )
        )
          throw new Error("Apple did not confirm the reminder deletion. Refresh before retrying.");
        return { success: true };
      }
      throw new Error("This operation is unavailable in section sync. Nothing was changed.");
    } catch (cause) {
      return { success: false, error: cause instanceof Error ? cause.message : String(cause) };
    }
  };
  return { apple, snapshot: () => (latest ? structuredClone(latest) : undefined) };
};
