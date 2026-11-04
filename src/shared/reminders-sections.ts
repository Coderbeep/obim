const prefix = "obim-section:";

/** Virtual project containers are local-only and never reach Apple's calendar APIs. */
export const sectionCalendarId = (calendarId: string, sectionId: string | null) =>
  `${prefix}${encodeURIComponent(calendarId)}:${sectionId === null ? "" : encodeURIComponent(sectionId)}`;

export const parseSectionCalendarId = (value: string): { calendarId: string; sectionId: string | null } | undefined => {
  if (!value.startsWith(prefix)) return undefined;
  const parts = value.slice(prefix.length).split(":");
  if (parts.length !== 2) return undefined;
  try {
    const calendarId = decodeURIComponent(parts[0]);
    const sectionId = parts[1] ? decodeURIComponent(parts[1]) : null;
    if (!calendarId || /\p{Cc}/u.test(calendarId) || (sectionId !== null && /\p{Cc}/u.test(sectionId)))
      return undefined;
    if (sectionCalendarId(calendarId, sectionId) !== value) return undefined;
    return { calendarId, sectionId };
  } catch {
    return undefined;
  }
};
