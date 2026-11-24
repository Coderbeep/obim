import { IconCopy, IconPlus, IconSearch } from "@pierre/icons";
import type { ReactNode } from "react";

import { Button } from "@renderer/shared/ui/button";
import { IconButton } from "@renderer/shared/ui/IconButton";

import {
  BUTTON_TOTALS,
  BUTTON_USAGE,
  DYNAMIC_BUTTON_SITES,
  ICON_BUTTON_USAGE,
  buttonStateId,
  type ButtonUsage,
} from "./buttonInventory";
import { ButtonSchemeMatrix } from "./ButtonSchemeMatrix";

/**
 * Representative text for pairs whose production call sites pass no literal
 * label (icon-only buttons, or labels built from expressions).
 */
const FALLBACK_LABEL: Record<string, string> = {
  "ghost|icon-sm": "Go back",
  "outline|icon-sm": "Open options",
  "default|sm": "Search files",
  "destructive|xs": "Delete",
  "link|default": "Learn more",
};

const labelFor = (row: ButtonUsage) => FALLBACK_LABEL[`${row.variant}|${row.size}`] ?? row.samples[0] ?? "Action";

/** One real variant/size pair, annotated with the usage that justifies it. */
const Specimen = ({ row, iconButton }: { row: ButtonUsage; iconButton?: boolean }) => {
  const label = labelFor(row);
  const isIconSize = row.size.startsWith("icon");
  const state = iconButton ? `icon-${buttonStateId(row.variant, row.size)}` : buttonStateId(row.variant, row.size);

  return (
    <div
      className="design-graph-state"
      data-design-component={iconButton ? "icon-button" : "button"}
      data-design-state={state}
    >
      <div className="design-graph-state-label">
        <span>
          {row.variant} · {row.size}
        </span>
        <span className="button-scheme-usage">
          {row.uses} use{row.uses === 1 ? "" : "s"} · {row.files} file{row.files === 1 ? "" : "s"}
        </span>
      </div>
      <div className="design-graph-state-content">
        {iconButton ? (
          <IconButton
            icon={row.variant === "outline" ? IconCopy : IconPlus}
            label={label}
            variant={row.variant as "outline" | "ghost"}
            size={row.size as "icon" | "icon-sm" | "icon-xs"}
          />
        ) : (
          <Button
            variant={row.variant}
            size={row.size}
            aria-label={isIconSize ? label : undefined}
            className={isIconSize ? undefined : "pointer-events-none"}
          >
            {isIconSize ? <IconPlus /> : label}
          </Button>
        )}
      </div>
    </div>
  );
};

const Section = ({ title, detail, children }: { title: string; detail: string; children: ReactNode }) => (
  <section className="button-scheme-section">
    <header className="button-scheme-section-heading">
      <h3>{title}</h3>
      <p>{detail}</p>
    </header>
    {children}
  </section>
);

const Grid = ({ rows, iconButton }: { rows: readonly ButtonUsage[]; iconButton?: boolean }) => (
  <div className="design-graph-state-grid button-scheme-grid">
    {rows.map((row) => (
      <Specimen key={`${row.variant}-${row.size}`} row={row} iconButton={iconButton} />
    ))}
  </div>
);

const Row = ({ children }: { children: ReactNode }) => <div className="button-scheme-top-row">{children}</div>;

const byVariant = (...variants: string[]) => BUTTON_USAGE.filter((row) => variants.includes(row.variant));

export const ButtonScheme = () => {
  const implicitSizeUses = BUTTON_TOTALS.implicitSizeUses;
  return (
    <div className="button-scheme">
      <div className="button-scheme-verdict">
        <div>
          <h3>Button usage</h3>
          <p>
            {BUTTON_TOTALS.buttonInstances} <code>&lt;Button&gt;</code> and {BUTTON_TOTALS.iconButtonInstances}{" "}
            <code>&lt;IconButton&gt;</code> occurrences across {BUTTON_TOTALS.files} files use{" "}
            <strong>
              {BUTTON_TOTALS.usedCombinations} of {BUTTON_TOTALS.exposedCombinations}
            </strong>{" "}
            exposed variant/size pairs. Each pair below renders at its real size, with the usage count from source.
          </p>
        </div>
        <dl className="button-scheme-facts">
          {BUTTON_USAGE.slice(0, 2).map((row, index) => (
            <div key={`${row.variant}-${row.size}`}>
              <dt>#{index + 1} pair</dt>
              <dd>
                {row.variant} · {row.size}
                <span>{row.uses}</span>
              </dd>
            </div>
          ))}
          <div>
            <dt>Distinct</dt>
            <dd>
              {new Set(BUTTON_USAGE.map((row) => row.variant)).size} variants ·{" "}
              {new Set(BUTTON_USAGE.map((row) => row.size)).size} sizes
            </dd>
          </div>
        </dl>
      </div>

      <Section title="Primary actions" detail="The committed action of a view: create, save, confirm, open.">
        <Grid rows={byVariant("default")} />
      </Section>

      <Section title="Secondary actions" detail="Outlined actions accompany a primary action or stand on their own.">
        <Grid rows={byVariant("outline")} />
      </Section>

      <Section title="Quiet actions" detail="Borderless actions in toolbars, rows and headers.">
        <Grid rows={byVariant("ghost")} />
      </Section>

      <Section title="Emphasis and danger" detail="Destructive actions, including icon-only delete affordances.">
        <Grid rows={byVariant("destructive")} />
      </Section>

      <Section title="Other variants" detail="Low-frequency roles: selection chips, toggles, and inline links.">
        <Grid rows={byVariant("secondary", "link")} />
      </Section>

      <Section title="IconButton" detail="The shared Button with a named icon and a square size.">
        <Grid rows={ICON_BUTTON_USAGE} iconButton />
      </Section>

      <Section title="Disabled" detail="Disabled controls keep their size and communicate unavailability.">
        <Row>
          <Button disabled>Open in default app</Button>
          <Button variant="outline" disabled>
            Show in file manager
          </Button>
          <Button variant="ghost" disabled>
            Reveal
          </Button>
          <IconButton icon={IconPlus} label="Add unavailable" disabled />
        </Row>
      </Section>

      <Section
        title="Selected and runtime variants"
        detail="Icon buttons carry a pressed state; one call site switches variant from a mode."
      >
        <Row>
          <IconButton icon={IconSearch} label="Search, selected" aria-pressed="true" />
          <Button variant="secondary" size="xs">
            Fit
          </Button>
          <Button variant="ghost" size="xs">
            Actual size
          </Button>
        </Row>
        <ul className="button-scheme-notes">
          {DYNAMIC_BUTTON_SITES.map((site) => (
            <li key={site.file}>
              <code>{site.file}</code> switches between {site.variants.map((v) => `"${v}"`).join(" and ")} at size{" "}
              <code>{site.size}</code> depending on zoom mode.
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="Full matrix"
        detail="Every exposed pair. Cells with a count are written in production today; the rest are surface with no caller."
      >
        <ButtonSchemeMatrix />
      </Section>

      <Section title="Sizing rules" detail="Choose a size at the call site when a dense region needs it.">
        <ul className="button-scheme-notes">
          <li>Use the 36 px default for form actions. {implicitSizeUses} Buttons use it by omission.</li>
          <li>
            Use <code>sm</code> or <code>icon-sm</code> for 32 px toolbar actions and <code>xs</code> or{" "}
            <code>icon-xs</code> for 24 px inline actions.
          </li>
          <li>Use Button variants as provided, with descriptive labels for icon-only actions.</li>
        </ul>
      </Section>
    </div>
  );
};
