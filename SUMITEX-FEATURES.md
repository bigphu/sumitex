# SumiTeX — Agreed Features

_Last updated: 16 Nov 2026 (Phase 1 done; synced with the design doc, roadmap and Build Guide) · branch `zen-shell` · base: AyakaLeaf Pro (AGPL-3.0)_

SumiTeX is a self-hosted LaTeX editor with a calm, minimalist interface, built as a fork of AyakaLeaf Pro. It runs locally first and on a VPS later.

This file lists every feature agreed so far: what it does, how it behaves, what's tricky and how it's built. Related documents:
- **[Software design document](https://claude.ai/artifact/PsxQCmzRWnZWmSBmRmRJNR):** priorities, architecture, security and the full list of tiers.
- **[UI mockup](https://claude.ai/artifact/Kx8PqyQTSJpgtaSjGJixmW):** every screen, from the default view to the edit pop-ups.
- **[Roadmap whiteboard](https://claude.ai/artifact/DNmEjYxj6KhibYYM82Vs1j):** the phases and their gates.
- **[SumiTeX Build Guide](https://claude.ai/artifact/9o8ZBvLhzaC8w4LhEsQWkh):** step-by-step build instructions with code sketches.

> **Status (16 Nov 2026):** features 1 and 2, persistent editor state and the installable app are built (Build Guide Phase 1, committed on `zen-shell`); the command palette is switched on; the compile output rework (feature 6) has started with the log as a bottom panel. Everything else is still to build. File paths were checked against the code. Sizes are rough guesses. Trigger names and preset lists are suggestions you can change.

---

## Decisions

| Topic | Decision |
|---|---|
| Route | Fork AyakaLeaf Pro. Don't build a new editor from scratch. |
| Licence | AGPL-3.0. Anyone using your server must be offered the changed source (public `sumitex` repo + "Source code" link in the footer). Never bypass Overleaf Server Pro's licence. |
| Name | SumiTeX |
| Default view | Minimalist IDE layout in the JetBrains "Islands" style: thin strips on a dark frame around rounded panels, one side panel at a time on each side. Zen mode is optional. |
| Stock features | Nothing Overleaf or AyakaLeaf offers is removed: stock parts are restyled, moved or hidden behind a setting, and every command stays in the palette (see "Stock features in the new layout" under feature 1). |
| Interface rule | Quiet by default: controls show on hover, selection or in a pop-up; no panel opens by itself; every action is in the command palette. |
| Where code lives | One module, `services/web/modules/sumitex/`, plugged in through the existing module slots, plus a few small upstream edits marked `// SumiTeX` |
| Dev environment | `~/sumitex/develop` in WSL, lean `dev.rc` (extras off), live reload with `bin/dev web webpack` |
| Git | Work on `zen-shell`. No Claude attribution in commits; `.claude/` and `CLAUDE.md` stay out of git. |

---

## Feature overview

| # | Feature | Status in the code today | Size |
|---|---|---|---|
| 1 | Minimalist IDE layout | **Done** 16 Nov 2026 | Medium |
| 2 | Zen focus mode | **Done** 15 Nov 2026 | Small–medium |
| 3 | VS Code keyboard shortcuts | **Done** 16 Nov 2026 (Phase 2) | Small |
| 4 | Command palette | **Done** 16 Nov 2026 (Phase 2); `@` blocks come with feature 11 | Small |
| 5 | Project folders: nested folders on the dashboard, plus polish for folders inside a project | Dashboard folders done (v0.5.0, 18 Nov 2026); folders inside a project already work, polish still to do | About 1 week (dashboard) + small polish |
| 6 | Better linter and compile output | Started: the log is a bottom panel (Problems with filters, Log with folds and search); linter and plain-language rules still to do | Medium |
| 7 | Snippets that bring their packages | Partial: snippet completions exist | Medium |
| 8 | Math auto-expansion | New | Medium |
| 9 | Draggable lists | Partial: Visual-mode list markers exist | Large |
| 10 | Draggable table columns | Partial: Visual-mode table generator exists | Large |
| 11 | Outline with blocks (sections plus figures, tables, lists, equations…; blocks can be toggled off) | Partial: section outline exists under the file tree | Small–medium (v1) → Large (all versions) |
| 12 | Notion-like preview editing | Partial: Visual editor exists | Large, **deferred** |

---

## 1 · Minimalist IDE layout (default)

**What you see.** The document fills the window. Following JetBrains' "Islands" UI (decided 14 Nov 2026), the bars sit on a dark frame and the side panel, editor and PDF are rounded islands with small gaps between them. The [UI mockup](https://claude.ai/artifact/Kx8PqyQTSJpgtaSjGJixmW) draws every screen.

| Area | What it holds |
|---|---|
| Title bar (40 px) | Ensō main menu (every stock File, View, Edit, Insert and Help action), project name, search box (Ctrl+P), run widget, Share with collaborator avatars |
| Left strip (48 px) | Files, Outline, Search, History, Integrations (only when one is on); Settings at the bottom |
| Title bar, after Share | Review, Chat, AI assistant (only when AI is on), Notifications. Their panels open on the right (a strip at the right edge until 21 Nov 2026) |
| Editor and PDF island | One island for both (decided 14 Nov 2026), as JetBrains does for Markdown preview, so the tab row spans the full width. Its right end holds the Code / Visual switch and the Source / Split / PDF switch. Inside: folding, a problem widget (counts, F8 / Shift+F8), an overview ruler, review comments as author tags at line ends, and the PDF behind a thin divider with one floating bar (page, zoom, jump to cursor, download) |
| Status bar (24 px) | Path (project › folder › file › chapter › section; the last item opens a section jump menu), position, word count, save state |

| View | What is on screen | Shortcut |
|---|---|---|
| Split (default) | Side panel, source and PDF | Ctrl+2 |
| Source only | Side panel and source | Ctrl+1 |
| PDF only | Large PDF; double-click opens a source peek; review comments in the margin | Ctrl+3 |
| Zen | See feature 2 | Ctrl+K Z |
| Narrow window (below ~900 px) | Source or PDF, never split; the side panel opens as a drawer | Automatic |

**Run widget** (in the title bar)
- **Profile name:** opens the compile menu. Profiles are Full build, Draft, and Current chapter only (through `\includeonly`). The menu also has recompile, recompile from scratch, stop, auto-compile when idle, stop on first error, syntax check, compiler, TeX Live version and main document.
- **▶ button:** icon-only, recompiles (Ctrl+S or Ctrl+Enter). It shows a spinner while compiling, turns into a red stop square on hover, and carries a small dot for the last result: ochre for warnings, red for errors.

**Quiet by default:** problem text at the end of a line shows only on the cursor line (errors always); elsewhere a gutter dot is enough.

**Acceptance:** a fresh sign-in opens Split view with the Files panel; every panel and view opens and closes by keyboard; screenshots at laptop and narrow widths are in the smoke suite.

**How it's built**
- **Styles:** a SumiTeX stylesheet `frontend/stylesheets/pages/editor/sumitex.scss`, imported last from `pages/all.scss`. Change the existing colour/spacing tokens rather than single elements.
- **Hiding buttons:** toolbar items such as online users and the upgrade prompt are hidden behind a SumiTeX setting in `ide-react/components/toolbar/toolbar.tsx`, not deleted.
- **Name:** the site is renamed with `APP_NAME=SumiTeX`. Reword the footer trademark notice (`app/views/layout/thin-footer.pug`) to say SumiTeX is derived from Overleaf.

### Installed app (P0, decided 14 Nov 2026)

In a browser tab, the tab strip and address bar take 80–100 px. Installed as an app, SumiTeX gets its own window without them.
- **Already there:** `services/web/public/web.sitemanifest.json` (linked from `app/views/_metadata.pug`) has `display: standalone`, so installing works today. It's still named Overleaf, with one SVG icon.
- **Work:**
  - Rebrand the manifest: name SumiTeX, `start_url` the project list, an `id`, SumiTeX colours, and PNG icons at 192 and 512 px plus a maskable one.
  - Add `display_override: ["window-controls-overlay"]`. Our 40 px title bar then becomes the window's title bar, next to the window buttons: it uses the `env(titlebar-area-*)` CSS values, its empty space drags the window, and its buttons don't.
  - Add "Install SumiTeX" to main menu › File when the browser allows it.
- **Limits:** installing needs HTTPS (localhost counts). Firefox doesn't install web apps, so there it stays a normal tab.
- **Not adopted for now:** compact mode (no title bar), fullscreen Zen and browser-safe shortcut alternatives.

### Stock features in the new layout

Nothing is removed. Every stock command also stays in the palette.

| Stock feature | Where it lives |
|---|---|
| File tree, outline, project search, history | Left strip panels |
| Integrations (Git bridge, GitHub/GitLab/Gitea sync, Dropbox, Zotero, Mendeley, MCP) | Left strip, shown when one is on |
| Settings | Bottom of the left strip; compile items also in the run widget |
| Review and track changes, chat | Title-bar buttons; panels on the right |
| AI assistant (AyakaLeaf workbench) | Title-bar button, shown when AI is on; error-assistant Fix buttons stay on problem entries |
| Code / Visual (rich-text) editor | Switch in the editor's tab bar; main menu › View |
| Formatting toolbar | Main menu › Insert and the palette; Ctrl+B / Ctrl+I later (P2) |
| Make a copy, download source and PDF, export DOCX / Markdown / HTML | Main menu › File |
| Detached PDF, presentation mode | Main menu › View and the palette |
| Keyboard shortcuts, dictionary, contact, labs | Main menu › Help; shortcut sheet on Ctrl+K Ctrl+S |
| Compile, logs, SyncTeX, share, word count | Run widget and Problems panel; PDF bar; title bar; status bar |
| Python runner (AyakaLeaf) | Not placed yet (open question) |

**The rest of the site (built 21 Nov 2026).** The pages outside the editor and the project list share the dashboard's look (`shell/_site.scss`): a 40 px title bar on the frame with the ensō and quiet menu buttons, the page on one white island, small-capital section headings, hairline tables, and the same buttons and fields. This covers Account settings, Your sessions, the error pages (404, restricted), Templates, and the sign-in pages. Log in and register keep AyakaLeaf's card, and password reset, set password and re-confirm keep upstream's bare form; all of them become a card on the frame with the ensō, and Overleaf's logo goes. These pages are always light (`layout-base.pug`). Templates: the gallery's header text was missing because AyakaLeaf's keys aren't in `frontend/extracted-translations.json`. `modules/sumitex/frontend/extra-translation-keys.json` adds them, read by `frontend/translations-loader.js` (marked lines). The "{overleaf template gallery}" eyebrow is hidden, and the category art is muted until hovered. The **history view** (`shell/_history.scss`) shows the selected version on the accent tint instead of green, with a segmented All history / Labels switch, muted file tags and a plain Back to editor button. History also shows a version in **syntax colours**: the file's language and the editor's colour theme (`history/history-syntax.ts`, marked lines in `document-diff-viewer.tsx`). It shows no problem markers: those belong to the current version. **One look for switches and drop lists** (`shell/_controls.scss`): every segmented switch (Code / Visual, the layout buttons, All history / Labels, the pop-ups' choices, the image width bar) is a groove with the chosen option raised out of it (`--sx-track` / `--sx-thumb`, set for both themes). Every drop list (the Outline's filter, the pop-ups' and the Settings dialog's) is as wide as its value, with a small chevron. Where the browser supports `appearance: base-select` (Chrome 135+), the open list is a SumiTeX menu, with the chosen option ticked; elsewhere the browser's own list opens. The **Share dialog** (`shell/_share.scss`) stays light in both themes, as upstream builds it, and takes the light token set (the `sx-light-tokens` mixin) and the other dialogs' look.

**Review and Chat (built 21 Nov 2026).** The Review list (`shell/_review.scss`) shows comments and suggestions as quiet rows instead of bordered cards: author and time on one line, the author's colour as a small dot, and small muted buttons. Hovering raises a row, and the selected one gets the accent edge. A suggestion shows its text tinted green (added) or red (deleted), and replies sit under a hairline. The reply and new-comment boxes are fields with the accent focus ring; they are CodeMirror in a shadow root, so only the host box and `--rp-input-min-height` reach them. While you write a new comment, the editor's panel shows just that box beside its line, without its tabs or copies of the other rows. The previews on the editor's small markers open over the text: upstream opens them to the right, past the editor's edge, where the island cut them off. The Add comment button above a selection and the resolved-comments list are restyled too. Chat (`shell/_chat.scss`) gets a header like Review's, bubbles in the SumiTeX colours with tucked corners for consecutive messages, and a message box like the other fields. **Accept and Reject in the list** (added 21 Nov 2026): the open file's suggestions get ✓ and ✕, as on the markers' previews. Upstream's overview leaves them off (`editable={false}`), since the actions apply to the open document only. A marked line in `review-panel-overview-file.tsx` turns them on for the file whose live ranges the list shows, which is the open one. Other files' suggestions stay without buttons: open the file (a click on the suggestion does it) to act on them, as with Accept all / Reject all.

**The PDF pill's page and zoom (built 21 Nov 2026).** In `shell/_pdfpill.scss`, the page box is a small field: sunken, with the accent focus ring instead of a heavy outline. The zoom level is a quiet button with the drop lists' chevron, which turns over while the menu is open. In the zoom menu, the six preset levels sit in two rows of three instead of one column, so the menu is about a third shorter, and the custom-level field is no longer dimmed. Download keeps its accent fill on purpose. The PDF already keeps its place across recompiles and reloads (upstream), so that needed no change.

**History: whole words, and readable in dark (built 21 Nov 2026).** The history service compares by character, so a changed word came back split ("We [roast][~~brew~~]ed"). `history/word-diff.ts` widens each change to the words it touches, and shows the old words struck out, then the new ones ("We ~~brewed~~ roasted"), before the highlights are built (a marked line in `diff-view.tsx`). A change that already starts and ends on word edges stays as sent. Accented letters count as letters, and `test/frontend/history/word-diff.test.ts` checks this. Colours: the viewer's own theme hard-codes black text and a light colour scheme, and SumiTeX loaded only the editor theme's code colours. In dark mode, the page stayed white and plain text was nearly invisible. `history-syntax.ts` now loads the whole editor theme (background, gutter, selection), lets the text take the theme's colour, and redraws added and deleted text in the author's hue so it reads on either page. The page behind a short file is the island, and Restore this version (which restores the selected file) is a small secondary button. Restoring the whole project stays in the version's ⋮ menu.

**Project thumbnails (built 21 Nov 2026).** Each project on the dashboard shows a small image of its PDF's first page beside its name; hovering it shows it larger. The editor makes the image: after each new PDF, `thumbnails/pdf-thumbnail.ts` (run from the right strip) waits two seconds, draws page 1 with pdf.js at 360 px wide, and sends it as WebP (about 13 KB). It sends only when the image differs from the last one sent, and only for people who can edit the project. The server (`app/src/ThumbnailRouter.mjs`) checks that it is a real WebP, JPEG or PNG under 200 KB. It keeps one image per project in its own collection, `sumitexThumbnails`, so Overleaf's Project model is unchanged. The dashboard (`thumbnails/thumbnail-store.ts`, `project-thumbnail.tsx`, a marked line in `project-list-table-row.tsx`) asks once which of its projects have a thumbnail, among those the user can read, then loads only those images. Each image URL carries its time, so the browser caches it until it changes. A project not compiled since this change shows a blank page outline until someone who can edit it opens it. A project's thumbnail is removed when the project is deleted for good, through Overleaf's `projectExpired` hook (`index.mjs`), with the rest of its data. While it is only in the trash, the thumbnail stays, so a restored project keeps it. On a self-hosted install, Overleaf expires deleted projects only when `ENABLE_CRON_RESOURCE_DELETION=true`. Without it, deleted projects and their thumbnails are kept, like the rest of their data.

**Admin pages (built 21 Nov 2026).** The admin pages (AyakaLeaf's admin-tools module: Users and a user, Projects and a project; and the Admin Panel at `/admin`) already sat in the site's look. `shell/_admin.scss` gives them the dashboard's and editor's look. Tabs are the segmented switch, as History's All history / Labels. The lists sit straight on the island with the dashboard's sunken search, and rows raise under the pointer. Badges are ink marks, a small dot in the meaning's colour and then the word, instead of coloured pills. Buttons are the dashboard's, and destructive ones (Clear all messages, Close Editor) are a quiet red outline instead of a red block. The rest of Overleaf's green is the accent: a set filter, the current page and the copy button. It gives every table header the same small capitals (the sort and filter buttons too) and rows 13 px text. Names and titles read as the row's text, other links in a row are muted, and the action icons are muted until hovered. The filter menus open inside a header cell, so they had taken its capitals; they are back to plain menu text in the SumiTeX menu look. Every admin page uses the same 1076 px column, so moving between them doesn't shift the page: the Admin Panel and Register users were upstream's card in the full-width container. The Admin Panel drops the rule under its tabs when there are no messages yet. Across the site's title bar, the menus' carets are the drop lists' chevron, and the items are evenly spaced: Projects and Account had 16 px of stock margin on the left. **Raw keys:** these pages showed `user_administration`, `items_per_page_x` and so on. AyakaLeaf's release build merges its own translations (`locales/locales_patches/added`) and then regenerates the frontend's key list. SumiTeX's `deploy/build-image` only merges, and dev does neither. So `frontend/translations-loader.js` (marked lines) now also reads AyakaLeaf's added keys, and falls back to its added text where a locale file lacks it (in a release build that text is already merged). The stock keys these pages use are added to `extra-translation-keys.json`.

**A roomier editor (built 21 Nov 2026).** The editor had grown crowded: on a 1366 px laptop screen the code had about 460 px. Four changes, plus the scrollbars:
- **The problems box only shows when there's something to report** (`layout/problems-widget.tsx`). With no compile problems and nothing marked in the file, it's gone, so it no longer covers line 1. The status bar has a quiet item instead: a green dot and "No problems", or the counts with an amber or red dot. Either way, a click opens the log.
- **Review, Chat, the AI assistant and Notifications moved into the title bar**, after Share. `right-strip.tsx` portals its buttons into a slot that `title-bar.tsx` keeps. Their panel still opens in the island on the right, and the notifications list drops down from the bell. No strip takes a column at the right edge any more. With the stock toolbar, the strip comes back as before.
- **The side panel starts closed below 1500 px** (`useCompactSidePanel` in `layout/use-narrow-layout.ts`). It also closes when the window shrinks below that, and comes back when the window grows again. A panel opened or closed by hand keeps the user's choice, and a localStorage mark tells the two apart across reloads.
- **One layout button instead of three** (`layout/work-tab-bar.tsx`): the current layout's icon and a chevron, opening Source only, Source and PDF, and PDF only, each with its Ctrl+1/2/3.
- **Scrollbars** (`shell/_scrollbars.scss`): a thin knob in the accent, everywhere, on no track. In Chromium it is a 5 px bar with the thumb drawn 3 px wide, filling out to full strength under the pointer. Firefox has no pixel width, so it gets its thinnest bar in the same blue.

At 1366 px the code now has about 630 px. A second pass (22 Nov 2026):
- **The title-bar search gives way on smaller windows:** below 1500 px it says just "Search", with the shortcut in a tooltip on hover; below 1200 px it is just the icon, with the same tooltip (`shell/_titlebar.scss`). The full box at 1500 px and up shows the shortcut itself, so it has no tooltip. It keeps its accessible name, "Search (Ctrl+P)".
- **The overview ruler no longer marks the cursor**, since the accent scrollbar shows where you are. Its problem marks now come from the full list in `inline-problems.ts`, so warnings and notes from the syntax check and the compile log are marked too, notes in grey (`editor/overview-ruler.ts`).
- **The divider arrows** that hide the side panel and the PDF appear only while the pointer is on the divider (`shell/_togglers.scss`).
- **The status bar starts at the file**, since the title bar already names the project.

**Better side panels (built 22 Nov 2026).**
- **The Outline, rebuilt around two tabs** (`outline/sumitex-outline.tsx`), for documents split across many files. The tab is the per-project "show blocks" setting; the palette has "Outline: Contents" and "Outline: Blocks", and either one opens the Outline.
  - **Contents** (`outline/contents-view.tsx`): the whole document's headings as one tree, nested by level across every file the main file pulls in. `outline/document-map.ts` follows `\input`, `\include`, `\subfile`, `\import` and `\subimport` from the main file, using the project text SumiTeX already reads. The open file's headings come from its live outline, so they update as you type.
    - Files don't show: a heading's file and line are in its tooltip. A click opens that file at the heading, or jumps within the open file; a double-click also shows it in the PDF.
    - It starts folded to the top level. The heading the cursor is under is marked and kept in view, with the way to it unfolded. That unfolding is undone when you move on; what you unfold or fold yourself stays.
    - A filter finds a heading anywhere, ignoring case and accents ("phuong phap" finds "Phương pháp"). Matches show with their file; Enter opens the first, Esc clears.
    - On a 15-chapter test document, the tree starts at 15 rows, one per chapter.
    - **No flash while switching files.** The editor's outline catches up with a newly opened file a moment later (about 1.8 s on the test document), and until then it still holds the previous file's headings. Meanwhile Contents uses the new file's saved headings, already in the right place (`currentHeadings` from the document map), and keeps "where you are" where it was. Blocks shows nothing for that moment rather than the wrong file. The panel first draws once the project text is in, so the document doesn't reshuffle right after it appears.
  - **Blocks:** the open file's sections with their figures, tables, lists, equations, code, theorems and notes, the type filter on its own row, and the ✎ and ⋯ actions. Only the section the cursor is in starts unfolded, and moving the cursor into a section unfolds it. Its tree is drawn like Contents': 26 px rows, 20 px fold arrows (the same glyphs), 14 px indents and no guide lines. Hover and the selected row cover the whole row, not just the title. The stock tree had 24 px indents, 32 px fold buttons, guide lines and gaps.
  - The tabs replace the ▦ toggle and its one-time tip.
  - Tested: `test/frontend/outline/document-map.test.ts` (comments, short titles, nested includes, loops, `\import`/`\subimport`) and `contents-entries.test.ts` (the open file's live headings in place, what it pulls in at its line, the whole document with an image open).
- **A cleaner Search panel** (`shell/_search.scss`, CSS only):
  - No blue Search button: Enter searches.
  - The field takes the full width, in the dashboard's sunken look.
  - Match case, Regular expression and Whole word sit under the field, at its right, as small toggles on the accent when set; their names are in the module's tooltips. Inside the field they cut the hint to "Search all p…" in the 232 px panel.
  - A long result line ends in "…".
- **One look for every side panel, left and right** (`shell/_panels.scss`). Files, the Outline, Search, Integrations, Review and Chat share one set of parts:
  - **Header:** 36 px, an 11 px uppercase muted label, small muted icon buttons on its middle line. Review and Chat used to have a 14 px sentence-case title, and Chat a 44 px header with a rule.
  - **File row:** a file in Search's results and in Review's list uses the same fold arrow, 12 px semi-bold name, and count.
  - **Count:** a small muted pill, for Search, Review, the Outline's folded sections, and Contents.
  - **Find field:** 28 px, sunken, with a search icon and the accent focus ring, for the Search field and the Outline's "Find a heading".
  - **Rows:** hover on `--sx-island-raised`; the selected row on `--sx-row-active`, semi-bold. That covers the open file in Files, "where you are" in Contents, the cursor's row in Blocks, Search's chosen result, and Review's selected comment. Contents and Search used to use a blue tint, and Review a blue edge.
  - Review's Accept all / Reject all row sits under the header without a rule, as the Outline's filter row does.
- **Files** (`shell/_sidepanel.scss`, `files/file-tree-extras.tsx`):
  - Icons tinted by file type: `.tex` accent, `.bib` amber, images green, PDF red, `.sty`/`.cls` violet.
  - PDFs have their own icon instead of the image one: a marked line in `file-tree/util/icon-type-from-name.ts`, which also counts `.svg` and `.eps` as images.
  - The main document is tagged "main".
  - Icon and name sit on one middle line: the row is a flex box that had left the 15 px icon at its top.
- **The gutter** marks every line with a problem, with an icon for its kind: a red circle for an error, an amber triangle for a warning, a blue "i" for a note. Upstream drew only the first two, and SumiTeX had been hiding the error icons, so every icon looked like the warning triangle.
- **On the cursor line**, the message is written after the code instead, behind the same icon, and that line's gutter icon steps aside.
- **Every problem is included:** the messages read every diagnostic, as the gutter does. The lint state only keeps the underlined ones (errors and SumiTeX's checks), so the stock syntax check's warnings ("unclosed group {") and plain compile warnings had a gutter icon but never a message. The full list comes from `setDiagnosticsEffect` and is mapped through edits.
- **Layout notes** (overfull and underfull boxes) are notes rather than warnings, through a marked line in `pdf-preview/util/output-files.ts`, so they get the "i".

**Smoke checks:** every stock action is reachable from the palette; every stock panel opens from a strip or the main menu; slots used by stock add-ons (such as the error assistant's log button) still render.

**Persistent editor state** (P0, from the design doc): reopening a project brings back where you left off, with a "Back where you left off" toast. **Done** 16 Nov 2026: open file, cursor, PDF position and expanded folders.

**Built (Phase 1, 16 Nov 2026):** the islands frame and tokens, title bar with the ensō menu and run widget (Full build, Draft, Current chapter only), left and right strips, the editor-and-PDF tab bar, PDF pill, problems widget, compile log as a bottom panel, status bar, narrow-window drawer, Track changes switch, and the installable app. Light and dark themes both checked. A polishing pass added the **Notifications bell** at the foot of the right strip (your invitations and Dropbox notices, with Join and Dismiss) and **Accept / "Hide accepted"** for warnings in the Problems panel.

## 2 · Zen focus mode (optional)

**What you see.** Ctrl+K Z (or the palette) hides all chrome:
- **Text column:** centred, about 72 characters wide.
- **Gutters:** no line numbers; problem dots stay.
- **Typewriter scrolling:** the cursor line stays in the middle of the screen.

Esc or the exit button brings back the normal layout.

**How it's built**
- **Base:** turn on the existing focus mode by adding `'focus-mode': 'enabled'` to `splitTestOverrides` in `config/settings.defaults.js`. It already strips the toolbar and remembers the choice per browser.
- **Extras:** the Zen additions live in a CodeMirror _compartment_ that a small "bridge" React component switches on and off as `focusMode` changes.

**Check while building:** that hiding gutters doesn't hide lint markers you want to keep.

## 3 · VS Code keyboard shortcuts

**Done 16 Nov 2026** (Build Guide Phase 2, branch `phase-2-vscode-keys`).

**The pattern (decided 16 Nov 2026).** Ctrl for the text, Ctrl+Shift for places outside the editor, Ctrl + digit for the view, Ctrl+Alt for compile and the PDF, Ctrl+K for modes and rare actions. Cmd instead of Ctrl on a Mac.

| Keys | Action |
|---|---|
| Ctrl+P / Ctrl+Shift+P / Ctrl+Shift+O | Palette: files first / commands / sections |
| Ctrl+1 / 2 / 3 | Source only / Split / PDF only |
| Ctrl+Shift+E / F / H / M | Files / project search / History / Problems and the log |
| Ctrl+J, Ctrl+, | Review (Overleaf's), Settings |
| Ctrl+Alt+B, Ctrl+Alt+J, Shift+F5 | Compile, show the cursor in the PDF, stop |
| Ctrl+K Z, Ctrl+K Ctrl+S | Zen mode, the shortcut sheet |
| Alt+↑/↓, Shift+Alt+↑/↓, Ctrl+Shift+K | Move, copy, delete line (CodeMirror's defaults) |
| Ctrl+L, Ctrl+Shift+L | Select line (again: the next one too), select all matches |
| Ctrl+D, Ctrl+K Ctrl+D | Add the next match, skip it |
| Ctrl+G | Go to line (was Ctrl+Shift+L) |
| Shift+Alt+→ / ← | Grow / shrink the selection |
| Ctrl+K Ctrl+0 / J | Fold / unfold all (Ctrl+K Ctrl+O still folds) |
| Ctrl+Shift+[ / ] | Fold / unfold here (Cmd+Option+[ / ] on a Mac) |
| F8 / Shift+F8 | Next / previous problem |
| Alt+click, Shift+Alt+drag | Add a cursor, select a column |
| Ctrl+Alt+↑/↓, Shift+Alt+I | A cursor above / below, a cursor at the end of each selected line |
| Ctrl+F2 | Select all matches (as Ctrl+Shift+L) |
| Ctrl+H | Find and replace, cursor in Replace (Cmd+Option+F on a Mac) |
| Ctrl+K Ctrl+C / U | Comment / uncomment the lines |
| Ctrl+K Ctrl+X | Trim the spaces at the ends of lines (also in the palette) |

**Rules as built**
- **Kept from Overleaf:** Ctrl+S and Ctrl+Enter compile, Ctrl+B bold, Ctrl+U uppercase, Ctrl+J Review. Ctrl+D (delete line) moved to Ctrl+Shift+K, and Overleaf's Ctrl+Shift+M focus mode gave way to Problems; Zen is Ctrl+K Z.
- **Editor keys** live in one `Prec.highest` keymap (`editor/vscode-keymap.ts`) and step aside when Vim or Emacs keys are on.
- **Page keys** (`layout/use-global-shortcuts.ts`) work wherever the focus is. Ctrl+K Z, Ctrl+K Ctrl+S, Ctrl+G and F8 also work outside the editor; inside it the editor's keymaps answer.
- **One table of keys** (`palette/keys.ts`) feeds the palette's key column, the shortcut sheet and tooltips.
- **Keys on hover (22 Nov 2026):** a button with a shortcut shows it in its hover tip, the key in a faint chip (`palette/key-tip.tsx`): the rail (Files, Search, Outline, History, Settings), Review, the run button (Ctrl+S, or Shift+F5 while compiling), the PDF's cursor button (Ctrl+Alt+J) and the search box (Ctrl+P). The problems counts and arrows name Ctrl+Shift+M and F8 / Shift+F8 in their titles. The rail's keys are `PANEL_KEYS`.
- **Shortcut sheet** (Ctrl+K Ctrl+S, Help › Keyboard shortcuts): every key, Overleaf's included, in groups with an index on the left (the group being read is set in on a darker block) and a filter box. It replaces the stock sheet while the `sumitex-title-bar` flag is on.
- **Added (22 Nov 2026):** the VS Code keys above that were missing (fold here, comment / uncomment, find and replace, Ctrl+F2, Shift+Alt+I, trim). The sheet is grouped as VS Code groups it: Navigate, Layout, Compile and problems, Edit, then Lines, Cursors and selection, Folding (VS Code keys only), Blocks, Snippets, Review. Edit gained indent / outdent; Cursors gained a cursor above / below and Ctrl+U (undo the last cursor move), which were working but unlisted.
- **Still to come:** Alt+↑/↓ on an `\item` moves the whole item (feature 9); F12 go to label and Ctrl+. quick fix come with go to definition and feature 6.

## 4 · Command palette

**Done 16 Nov 2026** (Phase 2). Centred in the window, as in the mockup (frames 2 and 17): a search box with prefix chips under it (`@` sections, `#` labels, `:` line, `>` commands), group headings, the typed words highlighted, and keys or `file:line` on the right.

| Mode | Nothing typed | Typing |
|---|---|---|
| Ctrl+P (files) | Recent files, recently used commands, a few suggested ones | Files first, then commands |
| Ctrl+Shift+P (`>`) | Recently used, Suggested (the mockup's list), then every command | Commands; recently used ones rank higher |
| Ctrl+Shift+O (`@`) | The open file's sections, indented by level | Matching sections |
| `#` | The open file's labels, with what they label | Matching labels |
| `:` | A hint with the file's line count | Jump to the line (`:42,5` for a column) |

**How it's built.** The stock palette with a few marked lines: the trigger chooses the mode, the body renders `palette/palette-row.tsx`, the result type gains an optional `sumitex` field (group, glyph, location), and SumiTeX sources add sections, labels, recent files and the line hint. Every `sumitex-*` command joins the list without being named in `use-command-registry-source.tsx`. Blocks under `@` (for example `@fig pipe`) come with the Outline (feature 11).

**Dialogs (done with Phase 2).** The stock `themed-modals` flag is on, so most dialogs follow the theme, and every themed dialog shares one SumiTeX surface and scrollbar (`shell/_dialogs.scss`). Settings uses the sheet's look: an index on the left, small-capital headings, rows on hairlines.

### The Settings dialog, by task (decided 17 Nov 2026)

The dialog's tabs follow what you're doing, not where a setting came from (`settings/settings-tabs.tsx`, through a `settingsModalTabs` slot):

| Tab | Holds |
|---|---|
| Editor | **Typing:** auto-complete, auto-close brackets, floating menu. **Display:** editor tabs, preview tabs, breadcrumbs, equation preview, non-blinking cursor, Code-mode toolbar, PDF viewer |
| Snippets & shortcuts | **Snippets & shortcuts:** the snippet library (Open), your snippets (Edit…), the math auto-expansion switch, your math shortcuts (Edit…); the buttons open the library on the right pane. **Keys:** keybindings (Vim, Emacs) and the shortcut sheet |
| Checks | **While you type:** code check, missing packages, project checks (the last two need the code check, and switching them re-checks at once) |
| Spelling, Compiler, References, Appearance, Notifications | As in Overleaf |

- **Filter** (`settings/use-settings-filter.tsx`, `settingsModalFilter` slot): a box above the tabs, like the shortcut sheet's. Typing lists the matching settings from every tab under the tab's name (tab and section names count, so "checks" lists the Checks tab); Esc clears it, picking a tab leaves it.
- **Nothing lost:** an Editor setting the layout doesn't place (from another module or a later Overleaf) stays in Editor, in its own section.
- **Upstream edits, marked `// SumiTeX`:** the two slots in `ide-settings/context/settings-modal-context.tsx` and `ide-settings/components/settings-modal-body.tsx`.
- **Size (18 Nov 2026):** up to 1180 px wide and 760 px of content, so most tabs show whole.

### The snippet library (18 Nov 2026)

Snippets and math shortcuts moved out of Settings into a dialog of their own, as big as Settings (`completions/snippet-library.tsx`). It opens from Settings → Snippets & shortcuts, Help → Snippets & shortcuts (the rail's ? menu and the menu bar), and the palette ("Snippets: Open snippet library", "Snippets: Open your snippets").

- **Browse:** every snippet and shortcut (built-in by subject, this project's, yours), with a filter on trigger, label and body. A row opens to show what it inserts (with an example size, `\bmat3x3`), the size it takes and the packages it adds. Built-in shortcuts have a switch, which writes the trigger into your math shortcuts; switched-off and replaced ones are dimmed.
- **Yours:** Edit snippets (the snippet editor, full height, kept while you look elsewhere, Save), Edit math shortcuts (the rules box), Project file (opens `snippets.sxs`).

### Equation preview (18 Nov 2026)

The stock preview floated above the start of the equation, vanished when there was no room above or the math didn't parse, and was rebuilt on every keystroke. Now (`source-editor/extensions/math-preview.ts`, an upstream file):

- **A block under the math**, taking its own space instead of covering text: under the equation's end for display math, under the line for `$…$` in a paragraph. On the last line on screen, the editor scrolls just enough to show it.
- **Steady while typing:** one preview per editor, redrawn in place about 150 ms after a pause. While the math is incomplete or MathJax can't render it, the last good render stays, dimmed and marked "incomplete", where it was.
- **Long equations** scroll sideways.
- **Esc** hides it for the equation (moving into another shows it again); **Alt+P** shows or hides it.

## 5 · Project folders

There are two kinds of folders. The design doc's main feature is the first.

**Folders on the dashboard (new, P1, about 1 week).** Group LaTeX projects into nested folders on the project list.
- **Data model:** folders are nested per-user tags. AyakaLeaf keeps upstream's tags (`app/src/models/Tag.mjs` stores a name and a colour), shown in the dashboard sidebar (`features/project-list/components/sidebar/tags-list.tsx`). Add an optional `parentId` so a tag can sit inside another. No project data is migrated.
- **Behaviour:** a collapsible folder tree under All / Your projects / Shared / Archived / Trashed. Drag a project onto a folder to add it. Drag a folder onto the middle of another to nest it, onto its top or bottom edge to put it before or after, onto the Folders heading to make it first, or onto "Not in a folder" to make it last; the order is each user's own (saved by the sumitex module, `sumitexFolderOrder`). A project can sit in several folders, and each user keeps their own folders.
- **Rules:** reject cycles, cap the depth (proposed: 5), and when a folder is deleted, move its children up a level.
- **Rollback:** old tags have no parent, so they show as top-level folders, and stock Overleaf still reads the data.

**Folders inside a project (exists, polish only).** The file tree already supports folders inside folders, a "New folder" command, drag-and-drop and a breadcrumb path. Polish:
- "Reveal in file tree" when switching files.
- Collapse all / expand all buttons.
- `\includegraphics` path suggestions relative to the main file.

## 6 · Better linter and compile output

**What you see**
- **While typing:** a yellow underline on `\includegraphics` when graphicx isn't loaded, with a button **Add `\usepackage{graphicx}`**.
- **After compiling:** each error gets a plain-language explanation and a docs link. Where the fix is a missing package, the error has an **Add package** button.

**How it's built**
- **Live linter:** a linter that reuses the editor's `createLinter` helper, so the syntax-check setting turns it off too, and the existing command→package map (`HumanReadableLogsPackageSuggestions.ts`).
- **Explanations:** written as rules + hints in `frontend/js/ide/human-readable-logs/`.
- **Button on log entries:** plugged into the `pdfLogEntryHeaderActionComponents` slot, the same way the error-assistant's fix button is.
- **Compile output (design doc):** first error first, with a note that later errors often follow from it. Entries are grouped by file and duplicates collapsed, the raw log is one click away, and links go to the package page on CTAN or texdoc. Rules live in a data file, and unmatched errors are logged to choose the next rules. The existing AI error assistant handles only errors no rule matches.
- **More checks (design doc):** ChkTeX inside the compile sandbox with a curated rule set (a project can override it with `.chktexrc`), plus client-side checks: undefined or duplicate labels, undefined citations, duplicate `.bib` keys, unmatched `\begin`/`\end`, and missing files.
- **Hover:** a `\usepackage` line or a command shows a short description with CTAN and documentation links.

**Tricky cases**
- **Multi-file projects.** The preamble may be in `main.tex` while you edit `chapter1.tex`. Version 1 only checks files with their own `\documentclass`; version 2 uses project-wide data.
- **Wrong file open.** The fix button must insert into the main file, not whatever file is open.
- **Docs home.** Docs links need a home of your own; the current links go to Overleaf's Learn wiki.

## 7 · Snippets that bring their packages

**What you see.** Type `\fig` → "Figure with image (adds graphicx)". Enter inserts a full figure block with the cursor in the file name. Tab moves to the caption, then the label. If graphicx isn't loaded, `\usepackage{graphicx}` is added at the same moment.

**How it behaves**
- **Placeholders:** Tab / Shift+Tab move between them, and Esc leaves the snippet.
- **Package line:** goes after the last `\usepackage`, or before `\begin{document}` if there's none.
- **No duplicates:** nothing is added if the package is already loaded, including when it sits in a list such as `\usepackage{amsmath,graphicx}`.
- **Undo:** one Ctrl+Z should remove both the snippet and the package line. Test this.
- **Templates:** whole-file starters use the same preset data, through the palette's "New file from template".

**How it's built.** A completion source in the `sourceEditorCompletionSources` slot. Presets are kept in a data file. It shares the "add package" helper with feature 6.

**Built (Phase 4, 17 Nov 2026):** 19 presets from the catalogue below (`completions/presets.ts`): `\fig` `\subfig` `\herefig`, `\table` `\booktab` `\widetab`, `\ilist` `\elist` `\alist`, `\eq` `\align` `\cases` `\bmat`, `\thm` `\proof`, `\cref`, `\code` `\algo` `\tikzpic`. The menu says what a snippet will add ("Clean table with rules · adds booktabs"), and nothing that is already loaded. In a file with its own preamble, one Ctrl+Z takes back the snippet and its package lines. In a chapter, the packages go into the main file in one visit, then the snippet goes in; undo is then per file.

**Added (18 Nov 2026):** 31 more, for statistics, machine learning, linear algebra and reports. Linear algebra (in math): `\pmat` `\vmat` `\matn` `\colvec` `\idmat` `\sys`. Statistics: `\hyp` `\gauss` `\confint` `\ols` (in math), `\regtab`. Machine learning (in math): `\loss` `\softmax` `\gdstep`, and `\train` for a training loop in pseudocode. Diagrams and plots: `\flow` `\lineplot` `\scatter` `\barchart`. Theorems: `\lem` `\cor` `\prop` `\defn` `\rem`. Reports: `\numtab` `\eqs` `\sube` `\siqty` `\toc` `\appx` `\fn`. Every snippet compiles as soon as it goes in, and no trigger is a real command name.

**Rebuilt (18 Nov 2026): one format for every snippet and shortcut.** Built-in snippets, a project's `snippets.sxs` and personal snippets are all written the same way, and math shortcuts are snippets that expand as you type (`modules/sumitex/frontend/js/snippets/`).

```latex
\snippet[math,auto]{mat#{r:1-9}x#{c:1-9}}{Matrix #{r} × #{c}}[amsmath]
\begin{bmatrix}
\rows{r}{  \cols{c}{#{}}}
\end{bmatrix}#{}
\endsnippet

\shortcut{EE}{\mathbb{E}}
```

- **Options:** where (`text`, the default for `\snippet`; `math`, the default for `\shortcut`; `any`) and how (`menu`, the default for `\snippet`; `auto`, as you type, the default for `\shortcut`; `tab`, on Tab after the trigger).
- **Captures in triggers:** `#{name:1-20}` takes a number, `#{name:letter}` a letter. `\table3x4`, `\elist6`, `\bmat2x3`, and as you type in math `mat3x4`, `pmat2x2`, `vmat3x3`, `vec4`, `id3`. Auto triggers take numbers up to 9.
- **In the body:** `\rows{r}{…}` (joined by `\\` and a new line), `\cols{c}{…}` (by `&`), `\lines{n}{…}`, `\repeat{n}{…}`, with `@row`, `@col` and `@i` for the position, and `\ifsame{a}{b}{then}{else}` (the identity matrix). A capture's name in the body or label stands for what was typed. `\preamble{…}` at the top of a body adds a preamble line.
- **Order:** the project's snippets, then personal ones, then the one-per-line shortcuts in Settings, then the built-in ones; the first with a trigger wins. A trigger alone on a line in Settings switches a built-in shortcut off (`mat` switches off every `mat…`).
- **Checks:** the snippet-file linter reports a bad header, option, capture or range by line, a trigger used twice, and a snippet that replaces a built-in one.

**Adding a built-in snippet or shortcut:** add a `\snippet` or `\shortcut` to the file for its subject in `snippets/builtin/` (`statistics.ts`, `linear-algebra.ts`…; each holds plain snippet text), or add a file and list it in `builtin/index.ts`. The tests in `modules/sumitex/test/frontend/snippets/` read every built-in file and fail on a problem, a trigger used twice, or a body that doesn't render cleanly. Snippets must compile as they go in: images name mwe's `example-image`, math never starts with an empty placeholder line, and a trigger is never a real command's name.

### Project snippets (decided 17 Nov 2026)

A project can have snippets of its own in `.sxs` files (for example `snippets.sxs`). They are shared with collaborators, kept in history and synced like any file. They sit with the built-in ones in the menu, and replace a built-in one with the same trigger.

```latex
% snippets.sxs
\snippet{\mytab}{Results table}[booktabs,siunitx]
\begin{table}[htbp]
  #{Quantity} & #{Value} \\
\end{table}
\endsnippet

\snippet[math]{\nrm}{Norm}
\left\lVert #{} \right\rVert
\endsnippet
```

- **Header:** `\snippet[math]{\trigger}{Label}[packages]`. `[math]` offers it only inside math (the default, `[text]`, only outside); the packages are comma-separated.
- **Body:** inserted as written. `#{name}` is a placeholder and `#{}` an empty one; nothing else is special, so `\{`, `$` and `%` stay as they are.
- **Files:** `.sxs` is a text type (`textExtensions`) highlighted as LaTeX. The stock syntax check skips these files (they hold fragments), and labels in them don't count in the project checks.
- **Palette:** "Snippets: Open project snippets" opens `snippets.sxs`, creating it with a short guide, the list of built-in triggers and an example. "Snippets: New snippet from selection" adds the selected text to it as a new snippet, with the trigger, label and packages (guessed from the text) as placeholders to type over.
- **In the file:** typing `\snippet` inserts an empty snippet to fill in; other snippets go in as plain text and add no packages. Problems show as you type: a header SumiTeX can't read, a missing `\endsnippet`, a trigger used twice, and a note where a snippet replaces a built-in one.
- **In the menu:** project snippets carry a `project-snippet` tag.
- **Later:** preamble lines (`\newtheorem`) for project snippets.

### Personal snippets (decided 17 Nov 2026)

Your own snippets, in the same `\snippet … \endsnippet` text, offered in every project you open and kept with your account (`user.ace.sumitexSnippets`, saved through `/user/settings`), so they follow you to any device. A project's snippet with the same trigger wins over yours, and yours over a built-in one. In the menu they carry a `personal-snippet` tag.

- **Palette:** "Snippets: Open your snippets (every project)" opens a dialog with a small editor (LaTeX highlighting, `\snippet` for a new one, Tab between placeholders, problems underlined as you type). "Snippets: New personal snippet from selection" opens it with the selection added as a new snippet. The project commands are now "Open project snippets" and "New project snippet from selection".
- **Account settings** (`/user/settings`, no project needed): a "Snippets and math shortcuts" section with the same snippet editor and the math shortcuts box, through a new `settingsPageSections` module slot. The editor's Settings → SumiTeX has a "Your snippets" row linking there.
- **The snippet editor** (`completions/snippet-editor.tsx`, shared by the dialog and the account page): LaTeX in SumiTeX's colours, `#{…}` placeholders as pills, each `\snippet` header on a band, and the problems underlined.
- **Math shortcuts** moved to the account as well (`user.ace.sumitexMathRules`); rules kept in a browser before are moved over on the first visit. The on/off switch stays per browser.
- **Upstream edits, each marked `// SumiTeX`:** two fields in `User.mjs`, accepting them in `UserController.mjs` (64 KB and 16 KB at most), sending them to the editor (`UserSettingsHelper.mjs`) and to the account page (`UserPagesController.mjs`, `user/settings.pug`, `meta.ts`), and the `settingsPageSections` slot (`features/settings/components/root.tsx`, `settings.defaults.js`).

### Preset catalogue

**Document starters** (palette → New file from template)

| Template | What you get | Packages |
|---|---|---|
| Article | title, author, abstract, sections, bibliography | geometry, amsmath, graphicx, hyperref |
| Report / thesis | chapters, front matter, appendix | geometry, graphicx, amsmath, hyperref, cleveref |
| Book | parts, chapters, front/main/back matter | graphicx, hyperref |
| Homework / problem set | header, numbered problems, solution blocks | amsmath, amssymb, amsthm, enumitem, geometry |
| Lab report | aim, method, results table, figure, discussion | graphicx, booktabs, siunitx, float |
| Beamer talk | title, outline, section frames, "Questions" | (beamer class), graphicx |
| Letter | sender, recipient, opening, closing | (letter class) |
| Poster | three-column layout with blocks | tikzposter (class) |
| CV | education, experience, skills | enumitem, geometry, hyperref |

**Lists**

| Trigger | Inserts | Packages |
|---|---|---|
| `\ilist` | `itemize` with 3 items | — |
| `\elist` | `enumerate` with 3 items | — |
| `\dlist` | `description` with term/definition pairs | — |
| `\nlist` | nested list (2 levels) | — |
| `\clist` | compact list (`[noitemsep]`) | enumitem |
| `\alist` | lettered list a), b), c) | enumitem |
| `\rlist` | roman-numbered list i, ii, iii | enumitem |
| `\resume` | numbered list continuing the previous one | enumitem |
| `\checklist` | ☐ to-do list | enumitem, amssymb |
| `\inlist` | inline list (a) …, (b) … | enumitem (`inline`) |

**Tables**

| Trigger | Inserts | Packages |
|---|---|---|
| `\table` | basic `tabular` with `\hline` | — |
| `\booktab` | clean table with top/mid/bottom rules | booktabs |
| `\widetab` | full-width, stretchy `X` columns | tabularx, booktabs |
| `\longtab` | breaks across pages, header repeated | longtable, booktabs |
| `\numtab` | numbers aligned on the decimal point | siunitx, booktabs |
| `\mergetab` | merged cells example | multirow, booktabs |
| `\striptab` | alternating row colours | xcolor (`table`) |
| `\sidetab` | rotated table on its own page | rotating |
| `\heretab` | table pinned exactly here (`[H]`) | float |
| `\tabfig` | table and figure side by side | subcaption, graphicx |

**Figures and images**

| Trigger | Inserts | Packages |
|---|---|---|
| `\fig` | figure, image, caption, label | graphicx |
| `\subfig` | 2 subfigures side by side | graphicx, subcaption |
| `\grid` | 2×2 grid of subfigures | graphicx, subcaption |
| `\wrapfig` | image with text wrapping around it | graphicx, wrapfig |
| `\herefig` | figure pinned exactly here (`[H]`) | graphicx, float |
| `\svgfig` | figure from an SVG file | svg (needs Inkscape on the server) |
| `\widefig` | full-width figure in two-column layout | graphicx |

**Diagrams and plots**

| Trigger | Inserts | Packages |
|---|---|---|
| `\tikzpic` | empty `tikzpicture` (not `\tikz`, which draws inline pictures) | tikz |
| `\flow` | flowchart: 3 boxes and arrows | tikz (`positioning`, `arrows.meta`) |
| `\tree` | simple tree diagram | tikz |
| `\lineplot` | line plot of a function (not `\plot`, a TikZ path operation) | pgfplots |
| `\plotdata` | plot from a data file or table | pgfplots |
| `\barchart` | bar chart (not `\bar`, the math accent) | pgfplots |
| `\cd` | commutative diagram | tikz-cd |

**Math environments**

| Trigger | Inserts | Packages |
|---|---|---|
| `\eq` | numbered `equation` with a label | amsmath |
| `\eqs` | unnumbered display `\[ … \]` | — |
| `\align` | `align` with 2 aligned lines | amsmath |
| `\gather` | centred equations, not aligned | amsmath |
| `\split` | one long equation over several lines | amsmath |
| `\cases` | piecewise function | amsmath |
| `\dcases` | piecewise function, display style | mathtools |
| `\pmat` `\bmat` `\vmat` | 2×2 matrix with ( ), [ ] or \| \| | amsmath |
| `\sys` | system of equations with a brace | amsmath |
| `\sube` | numbered sub-equations (1a), (1b) | amsmath |

**Theorems and proofs**

| Trigger | Inserts | Packages |
|---|---|---|
| `\thm` | theorem + its `\newtheorem` line | amsthm |
| `\lem` `\cor` `\prop` | lemma / corollary / proposition | amsthm |
| `\defn` | definition (upright style) | amsthm |
| `\rem` `\ex` | remark / example | amsthm |
| `\proof` | `proof` ending with □ | amsthm |
| `\thmset` | the whole theorem setup (preamble) | amsthm, amssymb |

**Citations and cross-references**

| Trigger | Inserts | Packages |
|---|---|---|
| `\bib` | biblatex: `\addbibresource` + `\printbibliography` | biblatex |
| `\bibtex` | classic BibTeX: style + bibliography | natbib |
| `\cref` | smart reference ("Figure 3") | hyperref, cleveref |
| `\lab` | `\label{}` with the right prefix (`fig:`, `tab:`, `eq:`, `sec:`) | — |
| `\quote` | quotation with proper quote marks | csquotes |
| `\fn` | footnote | — |
| `\url` | clickable link | hyperref |

**Code and algorithms**

| Trigger | Inserts | Packages |
|---|---|---|
| `\code` | code listing with language, caption, line numbers | listings |
| `\mint` | syntax-coloured code | minted (needs `-shell-escape`) |
| `\verb` | verbatim block | — |
| `\algo` | pseudocode: a procedure with steps and a return | algorithm, algpseudocode |

**Text, boxes and layout**

| Trigger | Inserts | Packages |
|---|---|---|
| `\box` | coloured callout box with a title | tcolorbox |
| `\note` `\warn` | note / warning box | tcolorbox |
| `\todo` | margin to-do note | todonotes |
| `\cols` | two text columns | multicol |
| `\color` | coloured text | xcolor |
| `\hl` | highlighted text | soul, xcolor |
| `\unit` | number with unit, e.g. 9.81 m/s² | siunitx |
| `\chem` | chemical formula or reaction | mhchem |
| `\margins` | page margins (preamble) | geometry |
| `\header` | custom header and footer (preamble) | fancyhdr |
| `\landscape` | one landscape page | pdflscape |

**Beamer** (offered only in beamer documents)

| Trigger | Inserts | Packages |
|---|---|---|
| `\frame` | frame with a title | — |
| `\bcols` | two columns inside a frame | — |
| `\block` | block / alertblock / exampleblock | — |
| `\step` | bullets that appear one by one | — |
| `\bfig` | frame with one centred image | graphicx |

### What each preset records

| Field | Purpose | Example |
|---|---|---|
| `trigger`, `label` | What you type and what the menu shows | `\booktab`, "Clean table (adds booktabs)" |
| `category` | Grouping in menus and docs | `table` |
| `context` | Where it's offered: text, math, preamble, beamer | `\frame` only in beamer |
| `template` | The text, with `#{name}` placeholders | — |
| `packages` | Packages with options and load order | `xcolor` with `[table]`; hyperref/cleveref load last |
| `preamble` | Extra preamble lines | `\newtheorem{theorem}{Theorem}`, `\usetikzlibrary{…}` |
| `conflicts` | Packages it clashes with | biblatex ↔ natbib, subcaption ↔ subfig |
| `warning` | One-time notice for server needs | minted needs `-shell-escape` |

**Rules for the "add package" helper**
- **Option clashes:** merge new options into an existing `\usepackage` line, because loading the same package twice with different options gives an "option clash" error.
- **Load order:** keep hyperref near the end of the preamble, and cleveref after it.
- **Conflicts:** ask before adding a package that conflicts with one already loaded.
- **Server needs:** check whether the AyakaLeaf TeX Live image has Inkscape (for `\svgfig`) and allows `-shell-escape` (for `\mint`) before shipping those two.

## 8 · Math auto-expansion

**What you see.** Inside math only (`$…$`, `\[…\]`, `equation`, `align`…), short triggers expand as you type. Outside math nothing happens, so URLs and comments are safe.

| Type | Becomes |
|---|---|
| `//` | `\frac{▮}{}` |
| `sq` | `\sqrt{▮}` |
| `^^` / `__` | `^{▮}` / `_{▮}` |
| `@a @b @g @d @e @l @p @s` | `\alpha \beta \gamma \delta \epsilon \lambda \pi \sigma` |
| `@G @D @L @S` | `\Gamma \Delta \Lambda \Sigma` |
| `->` `=>` `<=>` | `\to` `\implies` `\iff` |
| `<=` `>=` `!=` | `\leq` `\geq` `\neq` |
| `ooo` | `\infty` |
| `sum` / `int` | `\sum_{▮}^{}` / `\int_{▮}^{}` |
| `RR` `NN` `ZZ` | `\mathbb{R}` `\mathbb{N}` `\mathbb{Z}` (adds amssymb) |

**How it behaves**
- **Undo:** Ctrl+Z right after an expansion gives back exactly what you typed.
- **Not in text:** it doesn't fire inside `\text{…}`, `\mathrm{…}` or `\label{…}`.
- **Off switch:** a setting turns it off.
- **Your own rules:** you can edit the trigger list in Settings.
- **Vim mode:** expansion happens in insert mode only.

**Tricky cases.** Letter triggers (`sq`, `sum`, `int`) can fire inside real words. Symbol triggers are the safe default.

**How it's built.** A CodeMirror input handler checks the syntax tree to see whether you're inside a `Math` node (the grammar already uses that name), then matches the last typed characters against the rules.

**Built (Phase 4, 17 Nov 2026)** in `editor/math-auto-expand.ts`, with the math check shared with the snippets (`editor/math-context.ts`):
- **Rules:** the table above, plus the whole Greek alphabet (`@z` `\zeta`, `@w`… see Settings), `<->` `\leftrightarrow`, and `QQ` `CC`. Placeholders work as in snippets: `//` gives `\frac{▮}{}`, and Tab moves to the denominator.
- **Typing on:** a letter straight after `\alpha` gets a space first (`\alpha b`), and `<=` followed by `>` becomes `\iff`.
- **Word triggers** (`sq`, `sum`, `int`, `RR`…) fire only at the start of a word, so `\sqrt`, `\sum` and `\int` typed in full stay as they are.
- **Packages:** `\mathbb` from `RR` adds `amssymb` in the same step (one Ctrl+Z removes both) when the open file holds the preamble; in a chapter, the missing-package linter offers the fix instead of switching files mid-formula.
- **Also math:** an empty `equation` or `align`. **Not math:** `\text{}`, `\mathrm{}`, `\operatorname{}`, `\label{}`, `\ref{}` and the like.
- **Settings → Editor → SumiTeX:** the switch, and "Your math shortcuts": one rule per line (`@w \omega`, `hat \hat{#{}}#{}`), a trigger on its own to switch a built-in one off, with the built-in list shown below. Saved with your account (see Personal snippets).
- **Explained (22 Nov 2026):** every shortcut reads as trigger, what it is ("Fraction", "alpha", "Transpose"), its subject tag ("Structure", "Greek", "Linear algebra") and its switch; the LaTeX it becomes shows when the row is opened ("Becomes `\sum_{▮}^{▮}▮`"). The text comes from the snippet files: a comment ending a `\shortcut` line is its description, the comment heading above it its subject (`snippets/format.ts`). Your own rules take one too: `@w \omega % omega`. The library and the account page's built-in list (under subject headings) share the row (`completions/snippet-entry.tsx`); the filter searches descriptions and tags.
- **Added (18 Nov 2026):** relations `+-` `xx` `~~` `~=` `:=` `<<` `>>` `...`, sets and logic `AA` `EX` `sse` `nin`, `lim` with its limit; accents and fonts `bar` `hat` `til` `cal` `bb` `bf` `bs`; statistics `EE` `PP` `Var` `Cov` `iid`; machine learning `amin` `amax` `nrm` `abs` `grad` `par` (∂/∂) `KL` `smax` `ell`; linear algebra `TT` (transpose) `inv` `Tr` `rank` `diag` `span` `det` `otimes` `oplus` `odot`. Word triggers are the command's name without its backslash, or uppercase pairs, so ordinary variables don't fire them.

## 9 · Draggable lists

**What you see**
- **Keyboard (step 1):** Alt+↑/↓ on any `\item` line moves the whole item, wrapped lines and sub-lists included. It's the VS Code "Move line" key made list-aware; Shift+Alt+↑/↓ stays "Copy line" (decided 14 Nov 2026).
- **Mouse (step 2, Visual mode only, decided 14 Nov 2026):** a ⋮⋮ grip next to each bullet. Source mode shows no grips and relies on Alt+↑/↓ and the list pop-up. Drag it, and a line shows where the item will land.

**How it behaves**
- **What an item is:** from its `\item` to the next `\item` at the same level, or to `\end{…}`.
- **Undo:** one move is one undo step.
- **List types:** works in `itemize`, `enumerate` and `description`. LaTeX renumbers `enumerate` by itself.
- **Indenting:** later, Tab / Shift+Tab nests or un-nests an item.

**Tricky cases**
- **Labels:** `\item[Label]` must move with its label.
- **Hidden `\item`:** an `\item` inside a comment or `verbatim` must be ignored, so the real version uses the syntax tree.
- **Collaborators:** needs testing with two browsers.

**How it's built.** A tested function finds the item's range. Keyboard commands swap neighbouring items in one edit. A drag grip is added to the Visual editor's list bullets (`visual/list-item-marker.ts`). The same logic powers the list pop-up opened from the Outline (feature 11).

**Built (Phase 6, 20 Nov 2026), step 1:** Alt+↑/↓ on a line inside an `\item` moves the whole item, its wrapped lines, sub-lists and `\item[label]` included, as one undo step (`editor/list-items.ts`). The syntax tree finds the items, so an `\item` in a comment, in verbatim or in a nested list is never taken for one; in a sub-list, the inner item moves. At the first or last item nothing happens, so an item never leaves its list. Outside a list, and in lists written with several `\item` on one line, Alt+↑/↓ stays the plain line move. It follows the VS Code keys (off with Vim or Emacs). The shortcut sheet says "Move line (in a list: the whole item)". Not yet: Tab/Shift+Tab nesting.

**Decided 20 Nov 2026: no drag grip for list items.** Alt+↑/↓ does the job in both modes; a grip was built and tried, then dropped as not needed.

## 10 · Draggable table columns

**What you see.** In Visual mode, a grip on each column header lets you drag the column left or right. A right-click menu offers Move left / Move right / Insert column / Delete column. In Source mode there are no grips (decided 14 Nov 2026): with the cursor in a cell, the palette's "Move column left/right" does the same, and the table pop-up from the Outline has draggable columns.

**How it behaves**
- **What moves:** every row moves the same cell, and the column spec moves with it: `{l c r}` → `{c l r}`.
- **Rules stay put:** `\hline` and the booktabs rules don't move.
- **Undo:** one move is one undo step.

**Tricky cases**
- **Merged cells:** a `\multicolumn` spans several columns. Version 1 refuses the move with a clear message.
- **Escaped `&`:** `\&` in text isn't a cell break.
- **Row endings:** extras such as `\\[2pt]` or `\\ \hline` stay with their row.
- **Other table types:** start with `tabular`, then add `tabularx`, `longtable` and `array`.

**How it's built.** It extends the Visual table generator (`visual/table-generator.ts`). Its cell-to-text mapping hasn't been read yet, and that mapping decides the size of this feature. The same column logic powers the table pop-up opened from the Outline (feature 11). Order of work:
1. Menu buttons.
2. Drag.
3. Merged cells.

**Built (Phase 6, 20 Nov 2026), step 1 for Source mode:** the palette's **Table: Move column left / right** moves the column the cursor is in, in every row, and its entry in the column spec (`editor/table-columns.ts`). It works in `tabular`, `tabular*`, `tabularx`, `tabulary`, `longtable` and `array`; keeps rules (`\hline`, booktabs, `\cline`…) and row endings (`\\[2pt]`, `\\*`) where they are; treats `\&`, braces and comments as text; keeps `>{…}`/`<{…}` with their column and `|`, `@{…}` in place; spells out `*{3}{l}` so one column can move; leaves non-data rows (a longtable caption, `\endhead`) alone; and keeps the cursor in the cell it moved. One undo step. When it can't (a `\multicolumn` in a row the move touches, a row with too few cells, the first or last column, the cursor outside a table) a short message at the cursor says why (`editor/flash-message.ts`). Not yet: merged cells, and a right-click menu (insert, delete).

**Built (20 Nov 2026), step 2:** in Visual mode, the grey bar above each column (the stock column selector) is the grip (`editor/table-grip.ts`): a click still selects the column, a sideways drag moves it, with a line showing where it lands, in one undo step and with the same checks and messages. In Code mode, **Alt+←/→** in a cell moves its column (Ctrl+Option+←/→ on a Mac, where Option+←/→ moves by word); outside a table cell the keys do what they did. The shortcut sheet lists it.

## 11 · Outline with blocks

**Decided 14 Nov 2026:** there's one panel, the **Outline**, not a separate Blocks panel. The existing section outline gains block rows (figures, tables, lists, equations…). A **Blocks toggle** turns those rows off, which gives back the plain section outline. It stays narrow and is used for navigation; search, editing and adding happen elsewhere, where there's more room.

**Where it lives.** Its own **Outline** icon in the left rail, right under Files, opening a full-height panel (decided 14 Nov 2026, so the Files panel stays clean). The Files panel then shows only the file tree. Today `features/file-tree/components/file-tree-outline-panel.tsx` splits the Files panel into `FileTree` on top and `OutlineContainer` below; SumiTeX drops the lower half there and shows the outline as a rail entry instead. The Blocks toggle and type filter sit in the panel's header.

**What you see**

```
Blocks on                          Blocks off (plain outline)
┌ Outline ──── [▦] [All ▾] ┐       ┌ Outline ──── [▦]         ┐
│ ▾ 1 Introduction         │       │ ▾ 1 Introduction         │
│     ∑ E = mc²          • │       │ ▾ 2 Method               │
│ ▾ 2 Method               │       │     2.1 Setup            │
│     ≡ enumerate (5)      │       │ ▸ 3 Results              │
│     ▣ Setup photo        │       │ ▾ 4 Discussion           │
│ ▸ 3 Results           2  │       └──────────────────────────┘
│ ▾ 4 Discussion           │
│     ▤ Error rates      • │
└──────────────────────────┘
```

- **[▦] Blocks toggle:** shows or hides block rows. It's off by default and remembered per project, and the palette has a matching command "Outline: Show/Hide blocks".
- **[All ▾] type filter:** shown only while blocks are on. It offers All · Figures · Tables · Graphs · Lists · Equations · Code · Theorems · Notes · **Problems only**. Sections always stay visible as headings, so filtering never loses your place.
- **Rows:** one line each, an icon plus a short title, cut off with "…" when too long. Collapsed sections show how many blocks they hold (`2`).
- **`•` problem dot:** no caption, no label, or a label that's never referenced. Hover the dot to see which.
- **Hover card:** label, line number, table size, and a preview (image thumbnail or rendered formula). Previews live here so the panel can stay narrow.
- **Current position:** the row at the cursor is highlighted, as the outline already does for sections.

**Block types**

| Icon | Type | LaTeX it recognises |
|---|---|---|
| ▣ | Figures | `figure`, `figure*`, `wrapfigure`, `subfigure` |
| ▤ | Tables | `table`, `tabular`, `tabularx`, `longtable` (a `tabular` inside a `table` counts once) |
| ◇ | Graphs | `tikzpicture`, `axis` (pgfplots), `tikzcd` |
| ≡ | Lists | `itemize`, `enumerate`, `description` |
| ∑ | Equations | `equation`, `align`, `gather`, `\[…\]` |
| ‹› | Code | `lstlisting`, `minted`, `algorithm` |
| ◆ | Theorems | `theorem`, `lemma`, `definition`, `proof`, … |
| ✎ | Notes | `\todo`, `tcolorbox` |

**Using a row**

```
At rest:  │     ▣ Setup photo        │
Hover:    │     ▣ Setup photo   ✎ ⋯ │   ✎ = edit pop-up
                                        ⋯ = copy \cref, duplicate, delete
Click:    jump to the block in the editor
Drag:     reorder (v3)
```

- **Sections:** right-click for rename, promote/demote (`\subsection` ↔ `\section`, whole subtree), and move up/down with all their content.
- **Editing happens in a pop-up beside the block in the editor**, never inside the narrow panel. The pop-up rewrites the LaTeX text, so the source stays the single source of truth and undo, history and collaboration keep working.

| Type | Edit pop-up |
|---|---|
| Section | Title, level, starred (unnumbered) on/off, label |
| Figure | Image picker, width, caption, label, placement |
| Equation | Source with live preview, numbered on/off, equation ↔ align |
| List | Items with drag handles (logic from feature 9), itemize ↔ enumerate |
| Table | Small grid: add, delete and move rows and columns (logic from feature 10) |
| Graph / Code | Source box; graph preview after compile |

**What moved out of the panel**

| Need | Where it goes |
|---|---|
| Search blocks | Command palette with `@`, for example `@fig growth`, the way VS Code jumps to symbols |
| Add a block | Presets (`\fig`, `\booktab`…) or palette "Insert figure…" |
| Unused image files | File tree, as a badge (later) |
| Whole-project view | Later version. Like today's outline, v1 shows the open file only. |

**How it's built**
- **Data:** reuse what the outline already has. `useOutlineContext()` (`ide-react/context/outline-context.tsx`) provides `jumpToLine`, `highlightedLine` and the expanded state, and `useNestedOutline()` provides the section tree. Add a block scanner that walks the open file's syntax tree and attaches blocks to their section by line number.
- **Type table:** one data file maps LaTeX names to block types, shared with the preset catalogue.
- **Component:** `SumitexOutline` lives in `modules/sumitex/`. When blocks are off, it looks exactly like today's `OutlineContainer`.
- **Placement:** a `railEntries` module shaped like `modules/workbench/frontend/js/assistant-rail-entry.tsx`, with the key `sumitex-outline`, rendering `SumitexOutline`.
- **Two upstream edits, each marked `// SumiTeX`:** add `'sumitex-outline'` to `RailTabKey` in `ide-react/context/rail-context.tsx`, and in `file-tree-outline-panel.tsx` render only `FileTree` (no `OutlineContainer` below it). Upstream's outline code itself stays untouched, so merges stay easy.

**Tricky cases**
- **Hints, not guarantees:** "never referenced" can miss labels used through macros or in other files. v1 checks the open file only, so the dot needs a softer wording there, or wait for whole-project scanning.
- **Section moves stay within one file.** Moving across files can't be a single undo step.
- **Starred sections:** `\section*` has no number, and the outline must show that.
- **Speed:** rescan shortly after typing stops, and only the open file.

**Versions**

| Version | What it adds | Rough size |
|---|---|---|
| v1 | Block rows under sections, Blocks toggle, type filter, problem dots, hover cards, click to jump (open file only, view-only) | Small–medium |
| v2 | `@` search in the palette; edit pop-ups for sections, figures and equations; section right-click actions | Medium |
| v3 | Drag to reorder; list and table pop-ups (with features 9 and 10); whole-project outline | Large |
| v4 | Graph and table previews in hover cards, cropped from the PDF using SyncTeX | Optional |

**Built (Phase 6, 20 Nov 2026), v1:** `outline/sumitex-outline.tsx` in the Outline rail entry. Blocks off (the default, per project) shows the stock section outline unchanged. Blocks on ([▦] in the header, or the palette's **Outline: Show/Hide blocks**, which also opens the Outline) adds rows under their sections, in file order, with a type filter that shows counts (All · Figures · Tables · Graphs · Lists · Equations · Code · Theorems · Notes · Problems only); sections always stay. The scanner (`outline/scan-blocks.ts`, environment names in `outline/block-types.ts`) reads the syntax tree about 0.6 s after typing stops (`outline/blocks-plugin.ts`): top-level blocks only (a tabular in a table, a subfigure or a picture in a figure, an equation in a proof count as the block around them), nothing in comments or verbatim. Row titles: the caption, else the label, else something useful (`enumerate (3)`, `2 × 3 table`, the image's file name, the formula, a theorem's `[name]`, a listing's caption or language, a `\todo` text). A dot marks a figure or table without a caption or label, or a label nothing in this file refers to (worded as a hint, since other files may). The hover card shows the caption, label, lines, a table's size, a list's items, the problems, and a preview: the image (from the project files) or the formula (MathJax). Click jumps to the block; double-click also shows it in the PDF. The row at the cursor is highlighted; a collapsed section shows how many blocks it holds. Upstream code untouched: the Files panel's lower outline was already hidden by CSS, and the rail entry existed. Not yet (v2+): `@` search in the palette, edit pop-ups, section right-click actions, drag to reorder, whole-project outline.

**Built (20 Nov 2026), v2 part 1, from the mockup (frames 4, 14, 15, 23):**
- **Edit pop-ups for tables and lists** (`outline/edit/`): ✎ on a table or list row of the Outline (shown on hover), or the palette's **Edit table or list** at the cursor, opens a small editor over the text. Every change is written straight into the LaTeX, so Ctrl+Z (in the pop-up too) takes it back and collaborators see it; Esc or a click outside closes it.
  - **Table:** cells as boxes; drag a column's ⠿ to move it, click its alignment icon for left, centre or right; drag a row's ⠿ to move it (rows on a line of their own; rules stay put); add or delete rows and columns; caption and label (a bare tabular is wrapped in a table float for them); **Cleaner rules (booktabs)** turns `\hline` into `\toprule`/`\midrule`/`\bottomrule`, drops vertical rules and adds the package.
  - **List:** Bullets, Numbered or Description; items as boxes (an item over several lines shows its first words and is edited in the editor); drag to reorder; + Item (Enter on the last one adds another); delete.
  - **Dragging previews the move:** the dragged row, column or item is drawn where it would land as a dashed silhouette, the others make room (numbers renumber), and letting go writes it; Esc or a drop outside puts it back.
  - **From the editor too:** while the cursor is in a table or list, a small **✎ Edit table / Edit list** button sits at the end of its `\begin` line, and **Ctrl+K E** opens the pop-up (F2 was taken: it folds).
  - **Size:** a table's pop-up grows with its columns, past the editor over the PDF up to 90% of the window, and up to 80% of its height; the corner handle resizes it, the size is kept per kind, and a double-click on the handle goes back to automatic.
- **One-time tip** in the Outline pointing at the Blocks toggle (Show blocks · Got it).
- **Settings › Editor › Outline shows blocks**: the default for projects that haven't chosen.

**Built (20 Nov 2026), v2 part 2: equation and section pop-ups (frames 16, 18).** Opened the same ways (✎ on the Outline row, now on section rows too; the editor's button, now also on an equation and on a section's line; Ctrl+K E; the palette).
- **Equation** (`outline/edit/equation-model.ts`): equation or align (gather, multline, flalign shown when used); Numbered adds or removes the `*`; the source without its label, with a live MathJax preview; the label, saying whether this file refers to it. `\[ \]` reads as an unnumbered equation; numbering it or giving it a label makes it an `equation`.
- **Section** (`outline/edit/section-model.ts`): title; level (chapter only in a document that has chapters), the sections inside moving with it, refused past `\subparagraph`; label (on the line after the command); Numbered (`\section*`); what it holds (equations, figures, tables).
- **Equations read as math** (`outline/math-text.ts`): an equation's row reads as the mockup draws it (`θ̂ = arg min_θ 1/n Σᵢ₌₁ⁿ ℓ(f_θ(xᵢ), yᵢ)`): Greek, operators, arrows, sub- and superscripts in Unicode, an align's lines joined with " ; ". Previews (hover card, pop-up) draw align, flalign and eqnarray as aligned and gather as gathered, as LaTeX lays them out, so an align no longer shows "Misplaced &"; a long formula shrinks to fit the card.
- **Symbols** (`editor/symbols/`): the equation pop-up has a toolbar of structures (fraction, root, super- and subscript, sum, integral, growing brackets, text; the cursor lands in the first box, a selection goes into it) and frequent symbols; **Ω More** opens the symbol picker in a column on the right: search by name, look or word ("lam", "λ", "real"), groups (Greek, Arrows, Operators, Relations, Misc, Recent), arrow keys and Enter. In the editor, **Ctrl+K M** (or the palette's **Insert symbol**) opens the same picker at the cursor; outside math the symbol goes in as inline math. A symbol from amssymb loads it: in the same change in a file with its own preamble, else in the main file (from the pop-up, when it closes). The mockup's Ctrl+Shift+Y is the Outline's key.
- Typing in the pop-ups keeps a space at the end of a box (the text is read back from the document without them).

**Built (20 Nov 2026), v2 part 3: pop-ups for every block kind.** Opened the same ways (✎ on the row, the editor's "✎ Edit" button, Ctrl+K E, the palette); the focus goes into the pop-up when it opens.
- **Figure** (`outline/edit/figure-model.ts`): each image with a thumbnail, **Replace…** (an image of the project, **Upload…**, or paste one in), width (¼ · ½ · ¾ · Full, or as written: `5cm`); placement in words (Best place `htbp`, Here `!ht`, Top, Bottom, Own page); Centred; caption (below the picture) and label. A sub-figure's images are listed too. A bare drawing (tikzpicture, axis) opens here and is put in a figure when it gets a caption or label.
- **Theorem** (`theorem-model.ts`): the type (Theorem, Lemma, Proposition, Corollary, Definition, Example, Remark, Proof), the optional name, the text, the label; a type the preamble doesn't define yet says so and offers its `\newtheorem` line (with amsthm).
- **Note** (`note-model.ts`): a `\todo`'s text and **✓ Done** (removes it, and its line if it had one to itself); a tcolorbox's title and text.
- **Code** (`code-model.ts`): lstlisting (language, line numbers, caption, label as options; a comma gets its braces), minted (its language argument, linenos; caption and label from a listing float), algorithm (caption, label); the code itself.
- A `\label` written inside a caption is left out of the caption box (it has its own).

**Quieter pop-ups (20 Nov 2026).** All pop-ups share one calm look, matching the side panels: a small uppercase title and ×, no footer (the × says Esc closes and Ctrl+Z undoes), field rows with a small label on the left whose box shows on hover and focus, problems as a small dot with a tooltip (a missing caption or label only for figures and tables; a label the text never refers to), and what fewer people change folded under **More**, remembered per kind: table — cleaner rules; equation — the type and numbering; section — numbering; figure — placement, centring and an exact width; code — line numbers. The equation pop-up leads with its preview; its toolbar keeps the structures and Ω (the frequent symbols live in the picker's Recent). A theorem's type is a list, with "Define it" when the preamble lacks it.

**Built (20 Nov 2026), v2 done: ⋯ actions and `@` search.**
- **⋯ on every Outline row** (next to ✎, on hover): for a block, **Insert a reference at the cursor** and **Copy a reference** (when it has a label; written so the document reads it: `\cref{…}` with cleveref, else `Figure~\ref{…}`, `Lemma~\ref{…}`; equations `\eqref{…}` with amsmath), **Duplicate** (its labels get `-2`), **Delete** ("Ctrl+Z brings it back"); for a section also **Move up / Move down** among its neighbours (what each holds goes along) and **Promote / Demote** (the sections inside follow). `outline/edit/actions-model.ts` (tested), `block-actions.ts`.
- **`!` in the palette** finds the blocks of every .tex file in the project (this file's first), with the Outline's icons: by title, kind or label; a first word naming a kind narrows to it (`!fig pipe`, `!eq`, `!thm`); picking one opens its file at the block (`palette/use-blocks-source.ts`, `palette/project-blocks.ts`, from the project snapshot, each file scanned again only when it changes). `@` stays the open file's sections.
Not built (later, if wanted): a whole-project Outline panel.

## 12 · Notion-like preview editing (deferred)

**Plan for later.** Build on the existing Visual editor (`source-editor/extensions/visual/`):
- a `/` slash menu at the start of empty lines that reuses the presets
- block handles to drag paragraphs, figures and environments, reusing the drag logic from feature 9

---

## Further features (from the design doc)

The design doc's priorities table holds more ideas than the twelve above. Each follows the quiet-by-default rule. None has been checked against the code yet. Effort figures are the doc's rough single-developer estimates.

| Tier | Feature | Rough effort |
|---|---|---|
| P0 | Persistent editor state ("Back where you left off") | 1–2 days |
| P0 | Install as an app (see feature 1) | 1–2 days |
| P1 | Inline math preview and hover (KaTeX decorations) | 3–5 days |
| P1 | Image paste and drag with an automatic `\includegraphics` | Built 20 Nov 2026 (below) |
| P2 | Project-wide search and replace, go to definition, rename | 1–2 weeks |
| P2 | DOI and arXiv paste to BibTeX; citation hover cards; bibliography health checks | 3–5 days each |
| P2 | Named snapshots and side-by-side diff (optional latexdiff PDF) | 1–2 weeks |
| P2 | Columns and side-by-side blocks (`multicols`, `minipage` with a draggable divider) | 1 week |
| P2 | Page and style panel (margins, font size, spacing, colours) | 1–2 weeks |
| P2 | New-project wizard, project templates, personal variables (name, affiliation, ORCID) | about 1 week + 2–3 days |
| P2 | Grammar check (self-hosted LanguageTool) and arXiv-ready export | 1–2 weeks |
| P2 | Theme picker; comment and mention webhooks | 3–5 days; 2–3 days |
| P2 | Insert-reference picker with context; selection wrappers (Ctrl+B / Ctrl+I); linked environment rename; smart paste | To estimate |
| P2 | Find what broke the build (history + compile); compile-finished notification | To estimate |
| P3 | PDF click-to-source with a quick-edit popover; overfull-box markers on the PDF (spike first) | 1 week; spike |
| P3 | Follow mode, beamer view, per-user dictionary, tablet support, image auto-optimize | To estimate |

### Image paste and drop (built 20 Nov 2026)

Paste an image (a screenshot) or drop image files into the editor, Code or Visual, and each becomes a figure with no dialog (decided 20 Nov 2026; Overleaf's own "Insert figure" dialog stays in the toolbar). The image uploads into `images/` (made when missing): a pasted one as `pasted-1.png`, `pasted-2.png`…, a dropped one under its own name made safe for LaTeX (`Kết quả.PNG` → `ket-qua.png`), never overwriting a file. WebP, GIF, SVG, BMP… go in as PNG. "Uploading image…" marks the place meanwhile. The figure goes on lines of its own with a blank line either side, written as the `\fig` snippet writes it, with a label of its own (`fig:pasted-1`) and the caption selected to type over. `graphicx` is loaded if missing: in the same change (one Ctrl+Z takes back both) in a file with its own preamble, else in the main file first. While the cursor is in a new figure, a bar above it sets the width (¼ · ½ · ¾ · Full). Text pasted along with an image (Word, a web page) stays a text paste; a failed upload says so at the cursor and changes nothing. Code: `editor/image-paste.ts`, `editor/image-paste-text.ts` (tested), `files/use-image-upload.ts`. Not yet: pasting an image from a web page together with its text, and a whole folder dropped at once.

### The SumiTeX guide (built 20 Nov 2026)

A Vietnamese handbook every user gets, and a playground each user practises in (`guide/`, set up as in the deploy guide's step 8). Off unless a server sets `SUMITEX_GUIDE_PROJECT_ID` and `SUMITEX_PLAYGROUND_PROJECT_ID` (or the `sumitexSettings` document).
- **Handbook** (`guide/so-tay`): a LaTeX project in plain Vietnamese with screenshots, numbered callouts, Mẹo / Chú ý / Thực hành boxes, keys drawn as keys, and answers in an appendix. Each version is a folder (`phien-ban/v0.7.0`, `phien-ban/v0.11.0`…); one line in `main.tex` picks it.
- **Shared automatically, read-only** (`app/src/GuideManager.mjs`): on each user's first sign-in after it is set up, they are added to the handbook once, read-only (site admins as editors). It appears under Shared with you; someone who leaves it isn't added again.
- **Playground** (`guide/san-tap`):
  - nine lessons, each task a `\todo`: an orange box in the PDF, a row in the Outline;
  - **Open my playground** copies the master for the user the first time, then reopens the same copy;
  - **Start over** keeps the old copy as "(cũ)" and makes a new one;
  - when the master's version line is newer, the bar offers **Get the new exercises**.
- **Where to find it:**
  - a bar over the editor in the handbook and in the playground;
  - a "New to SumiTeX?" strip at the top of the projects list;
  - Help → SumiTeX guide;
  - the palette's **Open the SumiTeX guide** and **Open my playground**.

## Suggested build order

This follows the roadmap whiteboard's phases. A phase starts when the gate before it passes.

1. **P0, foundation:** dev setup and backups; turn on the command palette and focus mode; create the `sumitex` module and rename the site; run one existing test; then features 1 (layout and run widget) → 3 → 4 → 2, persistent editor state, and the installable app. Progress 16 Nov 2026: 1, 2, 3, 4, persistent state and the app are done (Build Guide Phases 1 and 2); feature 6 (Phase 3) is next. *Gate 1: staging runs and a backup restore is tested.*
2. **P1, core:** the steps below up to math, plus dashboard project folders (feature 5), inline math preview, and image paste and drag. *Gate 2: the smoke suite passes after an upstream rebase.*
3. **Errors:** feature 6, whose "add package" helper feature 7 reuses.
4. **Presets and Outline:** feature 7 (start with the 10–15 most used presets), then Outline v1 (feature 11, block rows and toggle), then Outline v2 (`@` search and edit pop-ups).
5. **Math:** feature 8.
6. **Lists:** feature 9, keyboard part first, then drag, then the Outline list pop-up.
7. **Tables:** feature 10, then the Outline table pop-up (Outline v3).
8. **P2 and P3:** the structure editors and the further features above, then Outline v4 and feature 12. *Gate 3 (before P3): diagnostics and the Outline are stable in daily use.*

## Open questions

- [x] ~~Should SumiTeX snippets **replace** built-in ones with the same name, or sit alongside them?~~ Decided 14 Nov 2026: **alongside**, with SumiTeX's ranked first. Replacing them would quietly remove stock behaviour.
- [x] ~~Should a few text shortcuts (`...` → `\ldots`) also expand **outside** math?~~ Decided 14 Nov 2026: **no by default** (`...` is often literal in URLs, code and verbatim); an opt-in setting turns it on.
- [x] ~~Should the drag grips appear in Source mode too?~~ Decided 14 Nov 2026: **Visual mode only**, plus the handles inside the list and table pop-ups. Source mode uses Alt+↑/↓ for items and the palette's "Move column left/right" for columns. The mockup's frame 11 now shows this.
- [x] ~~Should **rows** also be draggable (simpler than columns, could ship first)?~~ Decided 14 Nov 2026: **yes, and rows ship before columns**: same grips, simpler, so they test the idea cheaply.
- [x] ~~Should the figure panel also list tables?~~ Decided: every block type, sections included, merged into the existing **Outline** with a Blocks toggle.
- [x] ~~Should the Blocks toggle be **on or off by default**?~~ Decided 14 Nov 2026: **off**, remembered per project, with a one-time hint pointing at the toggle. The mockup still shows it on and needs updating.
- [x] ~~Inline math preview and image paste: P1 or P2?~~ Decided 14 Nov 2026: **P1**, as in the design doc; the roadmap board now matches.
- [x] ~~Where does AyakaLeaf's **Python runner** go: the run widget's menu or its own panel?~~ Decided 14 Nov 2026: **the run widget's menu**, next to Recompile, with output in the logs pane. It gets its own panel only if it grows into an interactive console.
- [x] ~~Where do SumiTeX **docs** live (for error-hint links)?~~ Decided 14 Nov 2026: a **`docs/` folder of markdown in the repo**, served by the SumiTeX instance itself, so docs work offline, match the running version, and hints link to local pages.
- [x] ~~Does the AyakaLeaf TeX Live image include **Inkscape** and allow **`-shell-escape`**?~~ Checked 14 Nov 2026 on `ghcr.io/ayaka-notes/texlive-full:2026.1`: **both yes**. Inkscape 1.2.2 is installed (so `\usepackage{svg}` works) and `shell_escape = t` (full); `pygmentize` is there for `minted`. The compile service doesn't turn shell-escape off, and each compile runs in its own throwaway container as an unprivileged user (`SANDBOXED_COMPILES=true`), so keep that on. The 2025 image wasn't checked.

## Related documents

- [SumiTeX Build Guide](https://claude.ai/artifact/9o8ZBvLhzaC8w4LhEsQWkh): phases, code sketches, preset data shape
- [Software design document](https://claude.ai/artifact/PsxQCmzRWnZWmSBmRmRJNR): updated 16 Nov 2026 with Phase 1 progress
- [Roadmap whiteboard](https://claude.ai/artifact/DNmEjYxj6KhibYYM82Vs1j): updated 16 Nov 2026: done items in green, started in yellow
- [UI mockup](https://claude.ai/artifact/Kx8PqyQTSJpgtaSjGJixmW): every screen of the minimalist layout
- The old interactive demo (JynpJoQBtQSjfxL6dPhfV5) no longer opens from this account; the UI mockup replaces it.
