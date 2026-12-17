# Obim interface design system

Implemented 2026-11-24 from `dev` at `0bb627b`.

## Purpose

Give Obim one visual language for writing, browsing, planning and reviewing changes. The scope includes the window and workspace, file explorer, editor and inspectors, settings, search, command surfaces, notifications, tasks, daily notes, image and PDF viewers, and source control. Keep the existing entry points, persisted data, shortcuts, drag and drop, editing behavior and native integrations.

## Design rules

- **Foundation.** Use shadcn New York for Radix with Tailwind v4 and the Neutral palette. `components.json` identifies the registry, aliases and token stylesheet. The app follows the saved or system appearance through the root `.dark` class.
- **Surfaces.** Give the Explorer, workspace, and Inspector matching 18 px corners and one neutral border each. Use `background` for the workspace, `sidebar` for the side panels, and a low-contrast Neutral fill behind the panels and status bar. The toolbar and side panels use the small shared shadow. Split editors share the workspace frame and meet at a one-pixel seam. Use `muted` for inset groups, `card` for grouped content, and `popover` for menus and anchored tools. Menus, popovers, drag previews, and revealed Focus Mode chrome share medium depth. Modal dialogs use the strongest shadow with a scrim. Keep local previews below menus and dialogs.
- **Window layout.** Align the three panels and the 40 px icon-only toolbar at the top and bottom. Keep the toolbar on the outside of the Explorer, with file and history controls above workspace app shortcuts and Settings at the bottom. Use 32 px square toolbar buttons with accessible names and hover titles. Use 8 px between panels and 8 px at the window sides, reduced to 4 px in compact windows. Leave 8 px below the title bar and 4 px above the status bar. Keep the toolbar visible when the Explorer is collapsed. A collapsed or absent Inspector gives its gutter back to the editor.
- **Color.** Use `primary` for the leading action, `accent` for interaction fills, and the matching foreground token for text. Reserve destructive and status colors for meaning. Project labels, calendar events, PDF highlights, diffs, and syntax can use their content colors, with text or icons to communicate meaning independently.
- **Type and spacing.** Use system sans for the interface, including the filename, note details, and editor controls. Use the Cascadia Mono stack for Markdown note content, code, and JSON in the editor. Use system monospace for technical values in the interface. Start with the default component type and radius. Use a 4 px spacing rhythm and put spacing on the parent. Choose 24 px for dense inline actions and the status bar, 32 px for toolbars, 36 px for standard inputs and actions, and 40 px where a larger target is useful.
- **Composition.** Use Button for actions, Field and Input or Textarea for forms, Tabs for panel navigation, a selection group for exclusive controls, Card for grouped content, Empty for empty states, Alert for callouts, Badge for labels and Separator for structural boundaries. Use Dialog for modal tools, Alert Dialog for consequential confirmation, Dropdown Menu for anchored action lists and Popover for anchored interactive content. Give overlays a title. Place options in their primitive's group. Pair Field's `data-invalid` with the control's `aria-invalid` and give each item a visible label or an accessible name.
- **Interaction.** The primitive owns its hover, focus, selected, disabled and invalid states. Use built-in variants first. Use `className` for layout and `cn()` for conditional styles. Keep visible keyboard focus and honor reduced motion. The Neutral focus ring is adjusted to retain contrast on both light and dark surfaces. Keep command search ordering, contextual shortcuts and focus restoration intact. Settings toggle groups move focus with arrow keys and select with Space. Task priority uses a radio group and follows radio keyboard behavior.
- **Desktop adaptations.** Workspace tabs, the file tree, split panes, the calendar grid, CodeMirror, and PDF canvases keep their existing interaction model. Style each host with the same public tokens and reuse the standard primitives for its controls. Preserve user-chosen document colors and native window controls. Keep resize hit areas centered on the gutter. Give each enabled resize handle a short, dotted grip aligned with its boundary, visible at rest. Highlight the grip on hover, outline it on keyboard focus, and fill it during resize. Static separators use an unadorned rule. Hide the grip when resizing is disabled or a split drop target takes over. Split panes use arrow keys to resize and Enter or double-click to reset. If resizing collapses a sidebar, move focus to its expand button. Let editor insets follow the pane width.
- **Icons.** Reuse the same Pierre glyph wherever the same action or destination appears. Use 16 px for standard controls and smaller glyphs for dense indicators and disclosures. Use the built-in icons for shadcn component indicators. Use muted foreground for secondary icons and semantic colors for status. Indicate the current workspace with the radio dot. Keep distinct file-type, product and platform symbols where they carry meaning. Use a fallback when Pierre lacks a glyph with the same meaning. Pass decorative inline icons with `data-icon` and name standalone icon buttons.
- **Explorer.** Align Workspace, Search, and Order on a 32 px toolbar row. Use the shared Dropdown Menu for switching workspaces, sorting and expanding folders. The Files plus reveals New note and New folder in place on hover or activation, and Escape returns focus to the plus. Use left-aligned 14 px section labels with trailing disclosure chevrons that appear on hover and keyboard focus. Keep the chevrons visible on touch layouts. Keep the panel group's height stable during disclosure. When all three sections are collapsed, group their headers directly beneath the toolbar. Use names and file-type icons in the tree, keep the PDF Notes control with its file, and show Git details in Version History. Keep Bookmarks and Recent as secondary sections for reopening files.
- **Scrollbars.** Use the same 12 px scrollbar in the Files tree and other scrollable surfaces, with a rounded thumb and directional arrows. In the Explorer, use transparent tracks, reveal the thumb and arrows immediately during scrolling, and fade them out together after a brief pause. Honor reduced motion. Reserve the gutter at the panel’s trailing edge to prevent row widths from shifting. Align Create and Order on the inset used by the toolbar.
- **Note metadata.** Place the property summary under the title. Keep note classification in the file and omit type controls and badges from the header. Use ghost icon buttons for property type menus. Give daily notes one date title that includes the weekday. Place the ISO week below in muted text and show its year when it differs from the date’s year. Use the same pane header, date position, and reading column for days with and without a note.
- **Task editor.** Align the Tags label beside its leading icon and give Date enough room for `DD-MM-YYYY`. Stack the controls when the card narrows. Use the shared segmented control for priority and preserve its radio keyboard behavior.

Use the official [skill](https://ui.shadcn.com/docs/skills), [theme reference](https://ui.shadcn.com/docs/theming), and [component configuration reference](https://ui.shadcn.com/docs/components-json) when extending the system.

## Verification

- [x] Apply the rules across production entry points and the design graph, including empty, loading, error, disabled and selection states.
- [x] Run type checking, lint, the standalone editor and consumer checks, and all 272 app test files. The seven expected failures in each test project remain expected.
- [x] Build the Electron renderer and inspect the synthetic workspace offscreen. Reviewed the shell, Markdown editor, settings, search, context menu, task board and composer, calendar, PDF and image viewers, and Git in both themes. Also checked the compact task board at 820 px and the design graph and its companion previews in Chromium.
- [x] Independently review keyboard behavior, focus, PDF checkbox contrast, and document and task row wrapping.

The visual pass uses a synthetic workspace. Visible operating-system chrome and live Apple Reminders permissions are outside that pass.

### Resize and Settings refinement

- Reviewed Appearance, Shortcuts, Workspace, Task Board and Reminders, Obim MCP, Backup & export, Version history, and About & help.
- Settings pages start at the top when selected. Folder pickers support keyboard filtering and selection, and keep the saved value when saving fails. Backup becomes busy as soon as file saves begin.
- Judge the main layout at 100% zoom in full-size windows. Use compact windows to check overflow and resize limits. This pass verified all eight pages in light and dark at 1920 × 1200 and 1600 × 1000, plus a compact stress pass at 760 × 560. The Electron fixture also verified drag-to-split, keyboard and pointer resizing, reset, focus handoff on collapse, and theme and folder selection.

### Shell and note typography refinement

- Verified the explorer, inspector, and status bar in both themes at 1920 × 1200 and 1600 × 1000 at 100% zoom. Checked both sidebar placements, collapse, keyboard resize, and Focus Mode reveal.
- Verified Markdown body, heading, list, and table typography in a regular note and confirmed monospace in the Calendar daily-note editor. The standalone editor and its consumer checks passed.

### Rounded workspace panels

- Verified the production build in light and dark at 1920 × 1200 and 1600 × 1000 at 100% zoom. Checked icon-only button names and titles, left and right sidebar placement, pointer and keyboard resizing, collapse, drag-to-split, and both Focus Mode layouts.
- At 760 × 560, the toolbar and 220 px editor frame remain available with both sidebars open. The Calendar workspace reclaims the absent Inspector's gutter.
- All 272 app test files passed across the main run and a loopback-enabled rerun of the two integration suites. The seven expected failures remain expected.

### Explorer toolbar and menus

- Verified toolbar alignment and the Workspace, Order, and Create menus in both themes at 1920 × 1200 and 1600 × 1000 at 100% zoom. Checked sorting, folder expansion, keyboard dismissal, and focus in the new note and folder rename fields with normal animations.
- All 271 Explorer tests passed, along with web and test type checks and the design graph build.

### App icon review

- Pierre covers the shell, Explorer, workspace tabs, editor and Inspector, Calendar, Task Board, search, viewers, Version History, and Settings navigation. Calendar uses the same glyph from launcher to tab to Inspector. The file information view reuses the Explorer’s file-type glyphs.
- Shared shadcn indicators keep their built-in Lucide glyphs. Settings Zoom uses Lucide `ZoomIn` for its magnifier with a plus. Keep file-type, Task Board, and other purpose-specific glyphs where they identify content or a destination.

## Decisions

**D-001 · Official neutral New York, 2026-11-24.** The current renderer already uses Tailwind v4 and individual Radix packages. Keep that base and bring the shared recipes back to the registry style. Existing visual tokens used by specialist renderers derive from the public shadcn tokens. Keep the standalone editor's color contract usable independently.

**D-002 · Isolated branch, 2026-11-24.** The worktree uses the committed tip of local `dev`. The original checkout contains staged and unstaged Calendar development.

**D-003 · Rounded workspace panels, 2026-11-24.** Use the approved three-panel layout with a separate icon-only toolbar. Shared panel corners and gutters distinguish the workspace regions, and keeping the toolbar beside the Explorer preserves the vertical space for editing. The Inspector and Explorer continue to support mirrored placement and Focus Mode reveal.
