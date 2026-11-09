import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgentTaskSettings } from "../src/renderer/src/app/AgentTaskSettings";

const get = vi.fn();
const set = vi.fn();
const copy = vi.fn();
beforeEach(() => {
  get.mockReset().mockResolvedValue({ enabled: false });
  set.mockReset();
  copy.mockReset().mockResolvedValue(undefined);
  window.config = { getMainDirectoryPathSync: () => "/notes" } as Window["config"];
  window.api = { getAgentTaskAccess: get, setAgentTaskAccess: set } as unknown as Window["api"];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
});
afterEach(cleanup);

test("enables workspace access and copies a usable Codex configuration without displaying the token", async () => {
  set.mockResolvedValueOnce({
    enabled: true,
    workspace: "/notes",
    url: "http://127.0.0.1:47823/mcp",
    token: "private-token",
  });
  render(<AgentTaskSettings />);
  const toggle = screen.getByRole("switch", { name: "Allow agents to manage tasks" });
  await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByRole("button", { name: "Copy Codex configuration" })).toBeNull();
  expect(screen.queryByText(/private access token/)).toBeNull();
  expect(screen.queryByText(/workspace window must remain open/)).toBeNull();
  fireEvent.click(toggle);
  await screen.findByRole("button", { name: "Copy Codex configuration" });
  expect(set).toHaveBeenCalledWith("/notes", true);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(screen.queryByText("private-token")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Copy Codex configuration" }));
  await waitFor(() => expect(copy).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("status")).toBeNull();
  expect(copy.mock.calls[0][0]).toBe(
    '[mcp_servers.obim]\nurl = "http://127.0.0.1:47823/mcp"\nhttp_headers = { Authorization = "Bearer private-token" }\n',
  );
  set.mockResolvedValueOnce({ enabled: false });
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  expect(screen.queryByRole("button", { name: "Copy Codex configuration" })).toBeNull();
});

test("retains the prior selection on a failed enable and displays server startup errors", async () => {
  set.mockRejectedValueOnce(new Error("Could not save access settings"));
  const view = render(<AgentTaskSettings />);
  const toggle = screen.getByRole("switch");
  await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(toggle);
  expect((await screen.findByRole("alert")).textContent).toContain("Could not save");
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  view.unmount();
  get.mockResolvedValueOnce({ enabled: true, error: "Port is already in use" });
  render(<AgentTaskSettings />);
  expect((await screen.findByRole("alert")).textContent).toContain("Port is already in use");
  expect(screen.queryByRole("button", { name: "Copy Codex configuration" })).toBeNull();
});
