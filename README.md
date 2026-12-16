<div align="center">

<img src="resources/brand/obim-app-icon.svg" width="96" alt="obim app icon" />

# obim

**Give your thinking room.**

A local-first desktop workspace that keeps your Markdown notes, PDFs, tasks, and Git
history together — in plain files that stay yours.

[![CI](https://github.com/Coderbeep/obim/actions/workflows/ci.yml/badge.svg)](https://github.com/Coderbeep/obim/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Built with](https://img.shields.io/badge/built%20with-Electron%20%C2%B7%20React%20%C2%B7%20TypeScript-blueviolet)

</div>

## Your folder is your workspace

Open any folder and make yourself at home. Your notes, papers, and tasks live on your
computer, in files you can read and use beyond obim.

There is no proprietary database holding your work:

- Notes stay plain `.md` Markdown — open them in any other editor, anytime
- PDFs stay ordinary PDFs, carrying their highlights and annotation colors
- A task is a Markdown note with a small YAML header, not a row in a hidden store
- obim's internal index and board layout are derived, disposable state — your files
  remain the source of truth

## Read side by side

A paper and a place to think, next to each other.

- **Built-in PDF reader** with text selection and copying, document search, outline
  navigation, page links, zoom, and spread display
- **Import articles** straight into the workspace with a DOI, `doi.org` URL, arXiv
  identifier, or arXiv link — the PDF lands in your workspace as an ordinary file
- Select text and choose **Copy reference** to paste just a link into a Markdown
  note. A link to a text range highlights it in yellow, even if you type the link
  yourself. Removing the last link clears that highlight. The PDF stays unchanged.
  Use **Copy page link** for scans.
- Choose a color to save a highlight inside the PDF. The picker stays open so you
  can copy its link immediately. Removing a citation leaves the saved highlight intact.
- Click a saved highlight to reveal its dashed outline and color menu. Drag either
  end to resize it on the same page. Release to save or press Escape to cancel.
  Existing links to the highlight stay intact.
- Click a highlight, then click a note title to jump to the exact mention.
  **Highlights** lists all highlights in page order.

An inline reference reads **Canopy study, p. 2**. Click it to open the PDF and
reveal the target. In Markdown, Obim uses Obsidian-style links for a saved
highlight, a text selection, or a page.

```markdown
[[Papers/Canopy study.pdf#page=2&annotation=13R|Canopy study, p. 2]]
[[Papers/Canopy study.pdf#page=2&selection=15,0,15,63|Canopy study, p. 2]]
[[Papers/Canopy study.pdf#page=2|Canopy study, p. 2]]
```

The PDF and the note are the only files needed. Replacing or rebuilding the PDF
can change annotation IDs and text positions. If Obim cannot find a target, it
still opens the recorded page when available.

## Write in Markdown

Room for a sentence, an equation, or a working explanation — and it all stays in an
ordinary Markdown file.

- WYSIWYG-style editor with live inline preview: headings, tables, callouts, KaTeX
  equations, checklists, and links render as you write
- Link to files outside your workspace with `[label](file:///absolute/path/to/file)`
  and open them in their default application. Encode spaces as `%20` in the URL.
- Tabs and split panes keep a note, its source PDF, and the board in view at once
- Command menu, workspace search, bookmarks, and recent files for fast navigation
- Focus mode hides both sidebars and the bottom toolbar. Choose **Settings → Appearance →
  Focus mode**: **All panes** (default) keeps every pane and its tab bar; **Active pane**
  shows only the current view, without tabs. Your choice is saved on this device.
  Use the pane's **Enter focus mode** button, the command menu (search
  “focus” or “zen”), or **⌘⇧F** on macOS / **Ctrl+Shift+F** on Windows and Linux.
  Hover at the left, right, or bottom edge to reveal its bar over the document,
  without moving your content or changing saved sidebar settings. Leave using
  **Exit focus** in the bottom bar, the same shortcut, or **Escape twice**.
  PDFs support the same focus shortcut. The shortcut can be changed in keyboard settings.

## Built-in Git, local by default

Keep the path you took.

- Review changes, browse file history, and return to an earlier version of a note
- Git history can stay entirely local
- Connect your own remote when you want to sync, with optional automatic sync

## Connect an agent to tasks

In **Settings → Task Board → Agent access**, enable access for the current
workspace and select **Copy Codex configuration**. Paste the configuration into
your local Codex `config.toml`, then reconnect or restart Codex. Obim appears as
an MCP server with `list_projects`, `list_tasks`, `get_task`, `create_task`, and
`update_task` tools. Other MCP clients can use the same endpoint and bearer token.

Obim and the connected workspace window must remain open. The endpoint is local
to your computer, access defaults off, and switching workspaces does not transfer
access. Disabling access revokes the token; enabling it again generates a new
one. Keep the copied token private.

Tasks stay Markdown files. Updates preserve unrelated metadata and reject stale
versions. If the agent read an unsaved draft and its version still matches,
updating the task can save that draft too. Creation retries must reuse the same `requestId` and
arguments to avoid duplicates. Put context and source links in the task body.

Creation receipts stay in Obim's local app storage, outside note frontmatter.
They survive restarts on the same device. If Obim cannot verify the original file
after a move, deletion or replacement, the retry stops without creating a duplicate.
Older receipts that only recorded a path also require a check with `list_tasks`.
Clearing app storage removes these receipts.

## Download

Grab an installer for your platform from the
[v0.9.0-beta-1 release](https://github.com/Coderbeep/obim/releases/tag/v0.9.0-beta-1):

| Platform | Artifact            |
| -------- | ------------------- |
| macOS    | `.dmg`              |
| Windows  | `obim-*-setup.exe`  |
| Linux    | `.AppImage`, `.deb` |

### Opening obim on macOS

The current beta is not signed with an Apple Developer ID or notarized by Apple,
so macOS may block it on first launch. If you trust the release downloaded from
this repository:

1. Download the `arm64.dmg` for Apple Silicon or the `x64.dmg` for an Intel Mac.
2. Open the disk image, drag obim into **Applications**, and try opening it.
3. If macOS blocks it because the developer cannot be verified or Apple cannot
   check it, dismiss the alert and open **System Settings → Privacy & Security**.
4. Scroll to **Security**, click **Open Anyway** for obim, and confirm **Open**.
   Authenticate if prompted.

macOS saves this approval for the app, so subsequent launches can open normally.
See [Apple’s instructions for opening an unnotarized app](https://support.apple.com/en-us/102445)
for more detail.

## Build from source

You need Node `26.7.0` (see [`.nvmrc`](.nvmrc)) and pnpm `11.19.0`.
Source builds also require GitHub SSH access to the private
[obim-editor repository](https://github.com/Coderbeep/obim-editor).
You can check access with `git ls-remote git@github.com:Coderbeep/obim-editor.git HEAD`.
Installed releases need no GitHub credentials.

```bash
git clone https://github.com/Coderbeep/obim.git
cd obim
pnpm install --frozen-lockfile

# Run in development mode
pnpm run dev
```

On macOS, `pnpm dev` launches **Obim Dev** through Launch Services so Calendar
permission belongs to the development app even from an editor's terminal.
The first launch prepares a locally signed Electron copy under
`node_modules/.cache/obim-dev`. Your installed Obim app has separate permissions.
Restart `pnpm dev` after updating the launcher. To check access, open
**System Settings → Privacy & Security → Calendars**.

Obim installs `@obim/editor` from a pinned, prebuilt Git commit. Edit the
CodeMirror extensions in obim-editor. To upgrade, use the commit behind a
`package-v*` tag in that repository, update the SHA in `package.json`, then run
`pnpm install` and `pnpm run verify`. Commit both the manifest and lockfile.
The editor's `main` branch contains development sources and requires a separate build.

CI and release jobs use `OBIM_EDITOR_DEPLOY_KEY`, an Actions secret containing
the private half of a dedicated read-only deploy key for obim-editor.
Fork builds cannot access this dependency.

Package an installer for your platform:

```bash
pnpm run build:mac    # macOS
pnpm run build:win    # Windows
pnpm run build:linux  # Linux
```

Use the [architecture map](work/architecture/README.md) to find the owner of a change,
its dependencies and focused tests.

Before contributing changes, run the full correctness gate — type checks, ESLint,
and the Vitest suite:

```bash
pnpm run verify
```

### UI testing scope

Every UI assertion should name a plausible user-visible failure. Keep the visual
system easy to change by testing behavior, accessibility, and saved data:

- Prefer roles, accessible names, focus, selected/expanded/disabled states, actions,
  and saved results. Keep keyboard, dismissal, validation, and recovery checks.
- Avoid assertions on colors, spacing, fonts, borders, shadows, grid columns, icon
  markup, animation offsets/timing, CSS source strings, and exact component or
  palette inventories. Avoid appearance snapshots and mandatory screenshot matrices.
- Test shared control behavior in its owning component. Feature tests should cover
  their workflows and integration without repeating each control's appearance.
- Keep visibility and input-blocking checks when hidden content must be inaccessible,
  plus a focused reduced-motion check for animated controls.
- Keep functional geometry: resizing, scrolling, zoom, PDF highlights, hit testing,
  and reachable menus. Prefer bounds or relative movement over incidental gaps.
  Classes may identify functional state, such as editor decorations, drop targets,
  theme selection, or overflow ownership; do not assert their cosmetic paint.
- Before removing an assertion, identify the behavior/accessibility checks that
  remain. Replace a brittle assertion when it is the only protection for a real
  interaction; do not remove regression coverage just to make a test pass.

For appearance-only edits, build and visually inspect the affected screen; add no
unit tests unless interaction changes. For interaction changes, run the owning
behavior tests and relevant integration tests. Shared visual changes should get a
representative light/dark and narrow/wide inspection. The full correctness gate
above remains the pre-commit and CI check.

See the [interface design system](docs/features/shadcn-rebuild.md) for the shared
shadcn rules. Run `pnpm run design-graph` to inspect the component and state catalog.

## License

[MIT](LICENSE) © Coderbeep

Thanks to [Maciej Janicki](https://github.com/majanicki) for contributions to obim.
Bundled Manrope and Outfit fonts retain their SIL Open Font License notices in
[`resources/brand`](resources/brand).

<div align="center">
Your files. Your history. Room to think.
</div>
