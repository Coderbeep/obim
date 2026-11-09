import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const jump = vi.hoisted(() => vi.fn());

vi.mock("../src/renderer/src/features/editor/inspector/DocumentOutline", () => ({
  focusActiveEditorLine: jump,
}));

import { buildJsonStructure } from "../src/renderer/src/features/editor/json/jsonDocument";
import {
  JsonStructure,
  JsonStructureActions,
  useJsonStructure,
} from "../src/renderer/src/features/editor/json/JsonStructure";

function JsonStructureFixture({ text }: { text: string }) {
  const structure = buildJsonStructure(text);
  const outline = useJsonStructure(structure, "settings.json");
  return (
    <>
      <header>
        <JsonStructureActions outline={outline} />
      </header>
      <JsonStructure structure={structure} outline={outline} />
    </>
  );
}

afterEach(() => {
  cleanup();
  jump.mockReset();
});

describe("JsonStructure", () => {
  it("renders keys, previews and line numbers in one navigation tree", () => {
    render(<JsonStructureFixture text={'{\n  "name": "Obim",\n  "items": [true, null]\n}'} />);

    expect(screen.getByRole("navigation", { name: "JSON structure" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^root line 1, object/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^name line 2, string/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^items line 3, array/ })).toBeTruthy();
    expect(screen.getByText("L2")).toBeTruthy();
    expect(screen.getByText('"Obim"')).toBeTruthy();
    expect(screen.getByText("[2]")).toBeTruthy();
  });

  it("navigates to the selected node line and supports collapse/expand", () => {
    render(<JsonStructureFixture text={'{\n  "name": "Obim",\n  "items": [true, null]\n}'} />);

    fireEvent.click(screen.getByRole("button", { name: /^items line 3, array/ }));
    expect(jump).toHaveBeenCalledWith(3);

    const collapseRoot = screen.getByRole("button", { name: "Collapse root" });
    expect(collapseRoot.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapseRoot);
    expect(screen.queryByRole("button", { name: /^name line 2/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Expand root" }).getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Expand structure" }));
    expect(screen.getByRole("button", { name: /^name line 2/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse structure" })).toBeTruthy();
  });

  it("shows an explicit empty state for invalid JSON", () => {
    render(<JsonStructureFixture text={'{"name": }'} />);

    expect(screen.queryByRole("navigation", { name: "JSON structure" })).toBeNull();
    expect(screen.getByText("No JSON structure")).toBeTruthy();
    expect(screen.getByText("Fix the JSON syntax error to inspect its structure.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /structure/i })).toBeNull();
  });
});
