import { IconCopy, IconPlus, IconSearch, IconTrash } from "@pierre/icons";
import type { ReactNode } from "react";

import { Button } from "@renderer/shared/ui/button";
import { IconButton } from "@renderer/shared/ui/IconButton";

import {
  BUTTON_SIZES,
  BUTTON_TOTALS,
  BUTTON_USAGE,
  BUTTON_VARIANTS,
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
  "ghost-destructive|icon-sm": "Remove item",
  "outline|icon-sm": "Open options",
  "default|sm": "Search files",
  "badgelike|xs": "Filter",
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
            icon={row.variant === "ghost-destructive" ? IconTrash : row.variant === "outline" ? IconCopy : IconPlus}
            label={label}
            variant={row.variant as "outline" | "ghost" | "ghost-destructive"}
            size={row.size as "icon" | "icon-sm"}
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
  const unusedSizes = BUTTON_SIZES.filter((size) => !BUTTON_USAGE.some((row) => row.size === size));
  const unusedVariants = BUTTON_VARIANTS.filter((variant) => !BUTTON_USAGE.some((row) => row.variant === variant));
  const distinctSizes = BUTTON_SIZES.filter((size) => BUTTON_USAGE.some((row) => row.size === size));
  const implicitSizeUses = BUTTON_TOTALS.implicitSizeUses;
  const topPair = BUTTON_USAGE[0];
  const iconAsButton = BUTTON_USAGE.filter((row) => row.size.startsWith("icon")).reduce(
    (total, row) => total + row.uses,
    0,
  );

  return (
    <div className="button-scheme">
      <div className="button-scheme-verdict">
        <div>
          <h3>Where the scheme stands</h3>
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

      <Section
        title="Secondary actions"
        detail="Outlined actions beside a primary one, or standing alone where a filled button would overstate."
      >
        <Grid rows={byVariant("outline")} />
      </Section>

      <Section
        title="Quiet actions"
        detail="Borderless actions in toolbars, rows, and headers. The scheme concentrates here: 3 of the 5 most-used pairs are ghost."
      >
        <Grid rows={byVariant("ghost")} />
      </Section>

      <Section title="Emphasis and danger" detail="Destructive actions, including icon-only delete affordances.">
        <Grid rows={byVariant("destructive", "ghost-destructive")} />
      </Section>

      <Section title="Other variants" detail="Low-frequency roles: selection chips, toggles, and inline links.">
        <Grid rows={byVariant("secondary", "link", "badgelike")} />
      </Section>

      <Section
        title="IconButton"
        detail="The dedicated icon primitive. It defaults to variant='outline', which renders the ghost surface."
      >
        <Grid rows={ICON_BUTTON_USAGE} iconButton />
      </Section>

      <Section title="Disabled" detail="Disabled is a state, not a variant: the same pair, unavailable.">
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

      <Section title="Rules this inventory exposes" detail="Observations from the source, not yet enforced.">
        <ul className="button-scheme-notes">
          <li>
            The size scale is now exactly the three token rungs the app uses:{" "}
            <code>--control-height-compact</code> (<code>xs</code>, <code>icon-sm</code>),{" "}
            <code>--control-height</code> (<code>sm</code>, <code>icon</code>), and{" "}
            <code>--control-height-large</code> (<code>lg</code>). Every height is a token; the retired{" "}
            <code>default</code> alias compiled identically to <code>sm</code> and had no callers.
          </li>
          <li>
            <code>Button</code> defaults to <code>size="xs"</code>, so {implicitSizeUses} of{" "}
            {BUTTON_TOTALS.buttonInstances} <code>&lt;Button&gt;</code> uses take their size by omission rather than by
            a written prop. The board attributes those to <code>xs</code> because that is what renders, not because the
            call site says so.
          </li>
          <li>
            Only {distinctSizes.length} of {BUTTON_SIZES.length} sizes are ever rendered:{" "}
            <code>{distinctSizes.join(", ")}</code>; <code>{unusedSizes.join(", ")}</code>{" "}
            {unusedSizes.length === 1 ? "has" : "have"} no caller at all.
          </li>
          <li>
            The most-used pair, <code>{topPair.variant} · {topPair.size}</code> ({topPair.uses} uses across{" "}
            {topPair.files} files), is a text button. {iconAsButton} of {BUTTON_TOTALS.buttonInstances}{" "}
            <code>&lt;Button&gt;</code> uses are icon-sized, written as <code>&lt;Button&gt;</code> rather than{" "}
            <code>&lt;IconButton&gt;</code> (which has {BUTTON_TOTALS.iconButtonInstances} uses).
          </li>
          <li>
            <code>IconButton</code> maps its <code>outline</code> variant to <code>Button</code>&rsquo;s{" "}
            <code>ghost</code> variant and then paints its own border, so the two components reach visually similar
            results by different routes. Its <code>outline</code> border is <code>--border-subtle</code> while{" "}
            <code>Button</code>&rsquo;s <code>outline</code> uses <code>--border-default</code>. Both now share{" "}
            <code>--radius-control</code>; the old <code>rounded-[7px]</code> ghost radius is gone.
          </li>
          <li>
            Unused variants: {unusedVariants.length ? <code>{unusedVariants.join(", ")}</code> : "none — every variant appears"}.
          </li>
          <li>
            <code>size="xsm"</code> was retired: it was the only size using a bare <code>h-5</code> (20px) instead of
            a token, sat below the 24px minimum target size, and 11 of its 13 call sites already overrode its height.
          </li>
        </ul>
      </Section>
    </div>
  );
};
