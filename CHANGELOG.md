# Changelog

## Unreleased

## 0.9.0-beta-2

### Added

- Configurable focus mode with all-pane and active-pane layouts, animated bars revealed near the window edges, PDF support, and double-Escape exit.
- File Explorer sorting by name or file kind then name, in either direction, with folders always first and saved choices.
- Distinct indicators for missing and ambiguous internal note links.

### Changed

- Red PDF badges, amber archive icons, and blue image icons make file kinds easier to distinguish.
- Task boards remember the selected project for each workspace.

### Fixed

- Pressing the in-file search shortcut again closes the search bar.
- Notes and PDFs retain their positions when switching workspace tabs.
- Note renames stay responsive while linked notes update in the background, with progress and failure notifications.
- Links to PDFs retain their destinations and page references when workspace files or folders move.
- PDF reference popovers dismiss without reopening from the same selection or disrupting a newer selection.
- The first line after hidden frontmatter retains its styling, and the caret stays after newly inserted text.

## 0.9.0-beta-1

First public beta of the rebuilt obim desktop application.

### Added

- Local-first workspaces with portable Markdown notes, PDFs, tasks, tabs, and split panes.
- Markdown editing with inline previews, tables, equations, checklists, and document navigation.
- A PDF reader with search, outlines, linked selections, and article imports from DOI and arXiv references.
- Task boards, workspace search, bookmarks, and local Git history with optional remote synchronization.
- Automatic updates to Markdown note links when workspace files are renamed or moved.
- Paste a URL over selected editor text to turn that text into a Markdown link.

### Fixed

- External file drops remain available until their native drop handlers complete.
- File Explorer rename fields fill the available row width instead of clipping longer filenames.
- Selected text in code blocks remains visible above the code block background.
- Workspace search opens at the intended position.

### Changed

- Published cross-platform beta installers for macOS Apple Silicon and Intel, Windows x64, and Linux x64.
