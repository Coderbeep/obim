import { atom } from "jotai";
import type { FileItem } from "@shared/file-item";

/** Split Calendar views share the selected date and the resource's displayed file. */
export const calendarSelectedDateAtom = atom<Date | null>(null);
export const calendarBusyAtom = atom(false);
export const calendarDirectoryAtom = atom<string | null>(null);
/** Bridge the creation result until the explorer has published the new note. */
export const calendarCreatedFileAtom = atom<FileItem | null>(null);
