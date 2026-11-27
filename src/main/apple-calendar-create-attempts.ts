import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import {
  isAppleCalendarCreateAttempt,
  isAppleCalendarCreateInput,
  isAppleCalendarResponse,
  type AppleCalendarCreateAttempt,
  type AppleCalendarCreateInput,
  type AppleCalendarResponse,
} from "@shared/apple-calendar";

const PREPARED_TTL = 15 * 60_000;
const SUCCEEDED_TTL = 24 * 60 * 60_000;
const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/u;
export interface CalendarCreateOrigin {
  workspacePath: string;
  generation: number;
  sessionId: string;
}
type Receipt = Omit<AppleCalendarCreateAttempt, "state" | "event"> & {
  version: 1;
  origin: CalendarCreateOrigin;
  state: AppleCalendarCreateAttempt["state"] | "not-written";
  response?: AppleCalendarResponse;
  reviewed?: boolean;
};
const directory = () => path.join(app.getPath("userData"), "apple-calendar", "create-attempts");
const receiptPath = (attemptId: string) => {
  if (!UUID.test(attemptId)) throw new Error("The Calendar create attempt is invalid. Nothing was retried.");
  return path.join(directory(), `${attemptId}.json`);
};
const unknownResult = (attemptId: string, error = "Creation needs checking in Apple Calendar before trying again.") =>
  ({ success: false, error, outcome: "unknown", attemptId }) as const;

/** No backup fallback: an older prepared receipt must never authorize a second creation. */
const readReceipt = async (attemptId: string): Promise<Receipt> => {
  const filePath = receiptPath(attemptId);
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.size > 256 * 1024) throw new Error("Invalid receipt file");
    const value = JSON.parse(await readFile(filePath, "utf8")) as Receipt;
    if (
      !value ||
      value.version !== 1 ||
      value.attemptId !== attemptId ||
      !["prepared", "succeeded", "unknown", "not-written"].includes(value.state) ||
      (value.reviewed !== undefined && typeof value.reviewed !== "boolean") ||
      !value.origin ||
      typeof value.origin.workspacePath !== "string" ||
      !path.isAbsolute(value.origin.workspacePath) ||
      !Number.isSafeInteger(value.origin.generation) ||
      value.origin.generation < 0 ||
      !UUID.test(value.origin.sessionId) ||
      !isAppleCalendarCreateAttempt({
        attemptId: value.attemptId,
        input: value.input,
        state: value.state === "not-written" ? "unknown" : value.state,
        createdAt: value.createdAt,
        expiresAt: value.expiresAt,
        ...(value.response?.success && value.response.event ? { event: value.response.event } : {}),
      }) ||
      (value.state === "prepared" ? value.response !== undefined : !isAppleCalendarResponse(value.response))
    )
      throw new Error("Invalid receipt");
    if (value.state !== "prepared") {
      const response = value.response!;
      if (
        response.attemptId !== attemptId ||
        (value.state === "succeeded"
          ? !response.success || response.status !== "authorized" || !response.event
          : response.success || response.outcome !== (value.state === "not-written" ? "not-written" : "unknown"))
      )
        throw new Error("Invalid receipt result");
    }
    return value;
  } catch {
    throw new Error(
      "The Calendar create receipt is missing or unreadable. Its files were preserved; nothing was retried.",
    );
  }
};

const writeReceipt = async (receipt: Receipt) => {
  const filePath = receiptPath(receipt.attemptId);
  await mkdir(directory(), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(JSON.stringify(receipt), "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, filePath);
    for (const parentPath of [directory(), path.dirname(directory()), app.getPath("userData")]) {
      const parent = await open(parentPath, "r");
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
    }
  } finally {
    await rm(temporary, { force: true });
  }
};

export const listCalendarCreateAttempts = async (): Promise<AppleCalendarCreateAttempt[]> => {
  let names: string[];
  try {
    names = await readdir(directory());
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw cause;
  }
  const receipts: Receipt[] = [];
  for (const name of names) {
    if (!name.endsWith(".json") || !UUID.test(name.slice(0, -5))) continue;
    const receipt = await readReceipt(name.slice(0, -5));
    if (
      (receipt.reviewed && receipt.state !== "not-written") ||
      (receipt.state !== "unknown" && Date.parse(receipt.expiresAt) <= Date.now())
    ) {
      await rm(receiptPath(receipt.attemptId));
      continue;
    }
    receipts.push(receipt);
  }
  const completed = receipts
    .filter((receipt) => receipt.state === "succeeded" || receipt.state === "not-written")
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const discarded = new Set(completed.slice(1000).map((receipt) => receipt.attemptId));
  for (const attemptId of discarded) await rm(receiptPath(attemptId));
  const attempts: AppleCalendarCreateAttempt[] = [];
  for (const receipt of receipts) {
    if (receipt.reviewed || receipt.state === "not-written" || discarded.has(receipt.attemptId)) continue;
    const response = receipt.response;
    attempts.push({
      attemptId: receipt.attemptId,
      input: receipt.input,
      state: receipt.state,
      createdAt: receipt.createdAt,
      expiresAt: receipt.expiresAt,
      ...(response?.success && response.event ? { event: response.event } : {}),
    });
    if (attempts.length > 1000)
      throw new Error("Too many Calendar create receipts need review. No records were discarded.");
  }
  return attempts.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
};

/** All receipt operations run in the Calendar request queue. */
export const prepareCalendarCreate = async (
  input: AppleCalendarCreateInput,
  origin: CalendarCreateOrigin,
  assertCurrent: () => void = () => {},
): Promise<AppleCalendarCreateAttempt> => {
  if (!isAppleCalendarCreateInput(input)) throw new Error("The Calendar event is invalid.");
  if ((await listCalendarCreateAttempts()).length >= 1000)
    throw new Error("Review existing Calendar create receipts before preparing another event.");
  const attempt: AppleCalendarCreateAttempt = {
    attemptId: randomUUID(),
    input: JSON.parse(JSON.stringify(input)) as AppleCalendarCreateInput,
    state: "prepared",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + PREPARED_TTL).toISOString(),
  };
  assertCurrent();
  await writeReceipt({ version: 1, ...attempt, origin });
  return attempt;
};

export const executeCalendarCreate = async (
  attemptId: string,
  origin: CalendarCreateOrigin,
  dispatch: (input: AppleCalendarCreateInput) => Promise<AppleCalendarResponse>,
): Promise<AppleCalendarResponse> => {
  let receipt: Receipt;
  try {
    receipt = await readReceipt(attemptId);
  } catch (cause) {
    return unknownResult(attemptId, (cause as Error).message);
  }
  if (receipt.state !== "prepared") return receipt.response!;
  if (
    receipt.origin.workspacePath !== origin.workspacePath ||
    receipt.origin.generation !== origin.generation ||
    receipt.origin.sessionId !== origin.sessionId
  )
    return {
      success: false,
      error: "This Calendar preparation belongs to an earlier workspace or app session. Nothing was created.",
      outcome: "not-written",
      attemptId,
    };
  if (Date.parse(receipt.expiresAt) <= Date.now())
    return {
      success: false,
      error: "The prepared Calendar event expired. Nothing was created.",
      outcome: "not-written",
      attemptId,
    };
  const uncertain: Receipt = { ...receipt, state: "unknown", response: unknownResult(attemptId) };
  // Flush the uncertain result before the helper can possibly commit an event.
  await writeReceipt(uncertain);
  let response: AppleCalendarResponse;
  try {
    response = await dispatch(receipt.input);
    if (
      !isAppleCalendarResponse(response) ||
      (response.success && (!response.event || response.status !== "authorized"))
    )
      response = unknownResult(attemptId);
    else
      response = response.success
        ? { ...response, attemptId, attemptState: "succeeded" }
        : { ...response, attemptId, outcome: response.outcome ?? "unknown" };
  } catch {
    response = unknownResult(attemptId);
  }
  const completed: Receipt = {
    ...uncertain,
    response,
    state: response.success ? "succeeded" : response.outcome === "not-written" ? "not-written" : "unknown",
    ...(response.success ? { expiresAt: new Date(Date.now() + SUCCEEDED_TTL).toISOString() } : {}),
  };
  try {
    await writeReceipt(completed);
    return response;
  } catch {
    return unknownResult(
      attemptId,
      "The Calendar creation result could not be recorded. Check Apple Calendar before trying again.",
    );
  }
};

export const resolveCalendarCreate = async (attemptId: string): Promise<void> => {
  const receipt = await readReceipt(attemptId);
  await writeReceipt(
    receipt.state === "prepared"
      ? {
          ...receipt,
          state: "not-written",
          reviewed: true,
          response: {
            success: false,
            error: "This Calendar preparation was canceled. Nothing was created.",
            outcome: "not-written",
            attemptId,
          },
        }
      : { ...receipt, reviewed: true },
  );
  await listCalendarCreateAttempts();
};
