import { PlusIcon } from "lucide-react";

import { Button } from "@renderer/shared/ui/button";

import { BUTTON_SIZES, BUTTON_USAGE, BUTTON_VARIANTS, type ButtonVariant } from "./buttonInventory";

const usageFor = (variant: string, size: string) =>
  BUTTON_USAGE.find((row) => row.variant === variant && row.size === size);

/**
 * Every exposed variant/size pair in one grid.
 *
 * A filled cell is a pair someone writes today; a muted cell renders the pair
 * anyway so the cost of the unused surface is visible rather than theoretical.
 */
export const ButtonSchemeMatrix = () => {
  return (
    <div className="button-matrix-wrap">
      <table className="button-matrix">
        <caption className="sr-only">Button variant and size coverage with production usage counts</caption>
        <thead>
          <tr>
            <th scope="col">Variant</th>
            {BUTTON_SIZES.map((size) => (
              <th scope="col" key={size}>
                {size}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {BUTTON_VARIANTS.map((variant) => (
            <tr key={variant}>
              <th scope="row">{variant}</th>
              {BUTTON_SIZES.map((size) => {
                const usage = usageFor(variant, size);
                return (
                  <td
                    key={size}
                    className={usage ? "button-matrix-cell button-matrix-used" : "button-matrix-cell"}
                    data-design-component="button"
                    data-design-state={`matrix-${variant}-${size}`}
                  >
                    <Button
                      variant={variant as ButtonVariant}
                      size={size}
                      aria-label={`${variant} ${size}`}
                      tabIndex={-1}
                    >
                      {size.startsWith("icon") ? <PlusIcon aria-hidden="true" /> : "Aa"}
                    </Button>
                    <span className="button-matrix-count">{usage ? usage.uses : "—"}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
