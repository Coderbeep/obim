import { describe, expect, it } from "vitest";

import { DESIGN_GRAPH_INDEX, matchesDesignGraphEntry } from "../src/renderer/src/design-graph/designGraphIndex";

describe("design graph index", () => {
  it("keeps component and state identifiers unique", () => {
    expect(new Set(DESIGN_GRAPH_INDEX.map(({ id }) => id)).size).toBe(DESIGN_GRAPH_INDEX.length);
    DESIGN_GRAPH_INDEX.forEach((entry) => {
      expect(new Set(entry.states).size).toBe(entry.states.length);
    });

    expect(DESIGN_GRAPH_INDEX.every((entry) => matchesDesignGraphEntry(entry, "  "))).toBe(true);
  });

  it("searches labels, identifiers, groups and states without matching unrelated text", () => {
    const entry = { id: "sample-control", label: "Example button", group: "Primitives", states: ["disabled"] } as const;
    for (const query of [" sample-control ", "BUTTON", "primitives", "disabled"])
      expect(matchesDesignGraphEntry(entry, query), query).toBe(true);
    expect(matchesDesignGraphEntry(entry, "unrelated")).toBe(false);
  });
});
