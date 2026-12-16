import type { useStore } from "jotai";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";

export const notifyFileOperationError = (
  store: ReturnType<typeof useStore>,
  title: string,
  message: string,
  path?: string,
) =>
  store.set(addNotificationAtom, {
    id: crypto.randomUUID(),
    level: NotificationLevel.ERROR,
    title,
    message,
    path,
    timestamp: Date.now(),
  });
export const notifyTaskOrderRepairFailed = (store: ReturnType<typeof useStore>) =>
  store.set(addNotificationAtom, {
    id: crypto.randomUUID(),
    level: NotificationLevel.ERROR,
    title: "Task order update failed",
    message: "The file operation succeeded. Task Board ordering will be reconciled when the layout is next saved.",
    timestamp: Date.now(),
  });
