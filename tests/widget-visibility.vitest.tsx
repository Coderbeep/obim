import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { useWidgetVisibility, WidgetVisibilityProvider } from "../src/renderer/src/features/workspace/WidgetVisibility";

const Visibility = () => <output>{String(useWidgetVisibility())}</output>;

afterEach(cleanup);

it("defaults to visible for hosts without a visibility boundary", () => {
  render(<Visibility />);
  expect(screen.getByRole("status").textContent).toBe("true");
});

it("keeps nested widgets hidden until every visibility boundary is visible", () => {
  const content = (parentVisible: boolean, childVisible: boolean) => (
    <WidgetVisibilityProvider visible={parentVisible}>
      <WidgetVisibilityProvider visible={childVisible}>
        <Visibility />
      </WidgetVisibilityProvider>
    </WidgetVisibilityProvider>
  );
  const { rerender } = render(content(false, true));
  expect(screen.getByRole("status").textContent).toBe("false");
  rerender(content(true, false));
  expect(screen.getByRole("status").textContent).toBe("false");
  rerender(content(true, true));
  expect(screen.getByRole("status").textContent).toBe("true");
});
