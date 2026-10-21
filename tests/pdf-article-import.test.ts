import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  workspace: "/notes",
  config: vi.fn(),
  create: vi.fn(),
}));
vi.mock("../src/main/app-config", () => ({ default: { getConfigValue: mocks.config } }));
vi.mock("../src/main/workspace-mutations", () => ({ createWorkspaceFileUniquely: mocks.create }));
vi.mock("node:fs/promises", () => ({ lstat: vi.fn(async () => ({})) }));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "8.8.8.8", family: 4 }]) }));
vi.mock("../src/main/workspace-files", () => ({
  toFileItem: (path: string, _stat: unknown, root: string) => ({
    id: path,
    path,
    filename: path.split("/").at(-1),
    relativePath: path.slice(root.length + 1),
    isDirectory: false,
    mimeType: "application/pdf",
  }),
}));

import { importPdfArticle } from "../src/main/pdf-article-import";

beforeEach(() => {
  mocks.workspace = "/notes";
  mocks.config.mockReset().mockImplementation(async () => mocks.workspace);
  mocks.create.mockReset().mockImplementation(async (path: string) => path);
});
afterEach(() => vi.unstubAllGlobals());

it("keeps a delayed PDF download in its starting workspace when the active workspace changes", async () => {
  let finishLookup!: (response: Response) => void;
  const fetchMock = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finishLookup = resolve;
        }),
    )
    .mockResolvedValueOnce(new Response("%PDF-1.7\nfixture", { headers: { "content-type": "application/pdf" } }));
  vi.stubGlobal("fetch", fetchMock);
  const pending = importPdfArticle("10.1000/example");
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  mocks.workspace = "/other-workspace";
  finishLookup(
    Response.json({
      message: {
        URL: "https://example.org/article",
        link: [{ "content-type": "application/pdf", URL: "https://example.org/paper.pdf" }],
      },
    }),
  );
  const result = await pending;
  expect(result).toMatchObject({
    success: true,
    file: { path: "/notes/10.1000-example.pdf", relativePath: "10.1000-example.pdf" },
  });
  expect(mocks.create).toHaveBeenCalledWith("/notes/10.1000-example.pdf", expect.any(Uint8Array));
  expect(mocks.config).toHaveBeenCalledTimes(1);
});
