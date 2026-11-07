/**
 * Opens local file links and normalizes web links while preventing Electron from launching
 * unsupported or potentially unsafe URL schemes.
 */
import { shell } from "electron";
import { fileURLToPath } from "node:url";

const normalizeExternalUrl = (url: string) => (/^[a-z][a-z\d+.-]*:/i.test(url) ? url : `https://${url}`);

export const openExternalUrl = async (rawUrl: string): Promise<void> => {
  const url = new URL(normalizeExternalUrl(rawUrl));
  if (url.protocol === "file:") {
    if (!/^file:\/\//i.test(rawUrl) || url.hostname) throw new Error("Only local file URLs are supported.");
    const filePath = fileURLToPath(url);
    if (filePath.includes("\0")) throw new Error("Invalid file path.");
    const error = await shell.openPath(filePath);
    if (error) throw new Error(error);
    return;
  }
  if (!["http:", "https:", "mailto:", "tel:"].includes(url.protocol)) {
    throw new Error(`Unsupported external URL: ${rawUrl}`);
  }

  await shell.openExternal(url.toString(), { activate: true });
};
