# dufs-webui v1 Specification

**Status:** approved  
**Layout Architecture:** Variant C (`Dolphin / Finder` — see [`DESIGN.md`](./DESIGN.md) and archived prototype branch `prototype/layout-variants`)  
**Canonical Vocabulary:** [`GLOSSARY.md`](./GLOSSARY.md)  
**Architectural Decisions:** [`ADR-0001`](./docs/adr/0001-split-assets-spa-over-unmodified-dufs.md), [`ADR-0002`](./docs/adr/0002-single-pane-workbench-without-split-view.md), [`ADR-0003`](./docs/adr/0003-pre-mint-share-tokens-on-selection-for-os-drag-out.md)

---

## Problem Statement

Users running `dufs` (especially over SSH port-forwarding or LAN to manage remote servers, build artifacts, logs, datasets, and media) are limited by `dufs`'s built-in HTML/JS interface:

1. **Full-page reloads break workspace continuity**: Every folder click reloads the entire page, preventing a persistent folder tree, interrupting ongoing uploads if the user navigates elsewhere, and making directory traversal feel sluggish.
2. **Poor file-identification ("what is this file?") workflow**: Figuring out what dozens of remote files actually contain requires opening new tabs or downloading whole files. Inspecting a multi-gigabyte `.log`, `.jsonl`, or `.csv` over an SSH tunnel forces a massive transfer instead of reading a quick head/tail window, and there is no single-click docked preview or `Spacebar` rapid-stepping preview.
3. **Clunky file organization and drag-and-drop**: Stock `dufs` lacks multi-selection, **Marquee** box selection, **Clipboard** cut/copy/paste, recursive directory copy, batch conflict resolution, stem-aware inline rename, and unified drag-and-drop that supports both internal remote moves and browser-to-OS file-manager downloads (including under `dufs -a` authentication).
4. **Heavy or mismatched third-party themes**: Existing custom `dufs --assets` themes either inline bloated bundles into `index.html` (defeating browser caching because `dufs` serves HTML with `Cache-Control: no-cache`), adopt Material card layouts with low information density, or omit desktop keyboard and selection ergonomics.

## Solution

Build `dufs-webui`, a zero-config, high-density desktop-grade browser file manager and quick-inspection SPA served directly by unmodified upstream `dufs` (`>= 0.47`) via `dufs --assets`.

Per [`DESIGN.md`](./DESIGN.md), `dufs-webui` implements the **Variant C (`Dolphin / Finder`)** three-zone **Workbench** layout (`1px` structural hairlines, compact `tabular-nums` rows, zero-latency feedback, dark and light themes):

- **Two-tier desktop header**: Tier 1 (`40px`) houses `Up`/`Back` navigation, a recessed pill **Location Bar** (**Breadcrumb** chips, inline **Pin** button, and `Alt+L` editable path input), `/` local **Filter**, and **Recursive Search** (`Ctrl+K` / `Ctrl+Shift+F`). Tier 2 (`36px`) houses the **Sidebar** toggle, explicit action buttons (`New Folder`, `Upload`, `Cut`, `Copy`, `Paste`, `Delete`, `Download .zip`), `Details`/`Icons` view switcher, theme toggle, and **Inspector** toggle.
- **Sidebar** (`204px` left, collapsible): **Pinned Directories** (rounded pills) plus a lazily expanded folder tree that accepts drops for remote moves and OS uploads.
- **Directory Pane** (center): Virtualized **Details** table (`Name | Kind | Size | Modified`) and tactile **Icons** thumbnail grid with desktop selection physics (single-click / arrow keys select, **Marquee** drag-select, double-click / `Enter` opens, middle-click opens native browser tab), right-click context menu, **Clipboard** (`Ctrl+C` / `Ctrl+X` / `Ctrl+V` including recursive folder copy), and dual-intent drag-and-drop (internal move/copy plus OS drag-out with pre-minted share tokens when authenticated).
- **Inspector** (`320px` default, `280px–640px` resizable right rail) & **Quick Look** (`Spacebar` modal): Instant live preview without leaving the current **Directory**. All three **Inspector** states share a unified vertical flow (`Header` → `Stats` → responsive `Mini-Toolbar` → `flex: 1` `--bg-surface` content/preview): **Directory** stats and rendered `README.md` (with `Quick Look`, `Edit`, `Download`, `Formatted`/`Raw`) when idle; a key-value metadata table (`Kind`, `Size`, `Modified`, `Permissions`, `Dimensions`/`Target`, on-demand SHA-256 `?hash`), responsive mini-toolbar (`Quick Look`, `Edit`, `Download`, plus `Head`/`Tail` & `Format`/`Raw` — collapsing action labels to icons below `380px` and expanding when dragged wider), and full-height visual preview stage (**Preview Slices** via 64 KB HTTP `Range` head/tail/more, Markdown, JSON/JSONL/CSV/TSV formatting, syntax-highlighted code, images, streaming audio/video, PDF) on single selection; or batch summary/actions/list on multi-selection. **Quick Look** omits metadata stats entirely to maximize preview height, paired with a zero-dependency monospace **Editor** behind a pluggable `<EditorSurface />` boundary and a persistent bottom-right **Transfer Drawer** for resumable background uploads.

---

## User Stories

### Boot, Packaging & Navigation
1. As a server operator, I want to point unmodified `dufs >= 0.47 --assets` at the built `dufs-webui` asset folder with zero extra configuration files, so that it works as a drop-in frontend upgrade on any machine where `dufs` is installed.
2. As a remote user, I want the initial page load to hydrate synchronously from `dufs`'s injected `__INDEX_DATA__` payload while caching JS/CSS assets via `immutable` asset URLs, so that the first paint requires no extra round-trip and subsequent visits load assets in 0 ms.
3. As a user running `dufs` behind a reverse proxy with `--path-prefix`, I want all asset URLs, API requests, browser history URLs, and download links to honor `uri_prefix`, so that nothing breaks when `dufs` is mounted at a subpath.
4. As a user clicking into folders, I want **Directory** transitions to fetch JSON over the network and update `location.pathname` via browser history without reloading the page, so that my **Sidebar** tree, **Clipboard**, and active uploads in the **Transfer Drawer** stay intact.
5. As a user pressing Browser Back/Forward, `Backspace`, or `Alt+Up`, I want to navigate cleanly through visited and ancestor **Directories**, so that traversal matches both web and desktop muscle memory.
6. As a user middle-clicking (or `Ctrl+Click`ing the open-in-new-tab modifier on an anchor) a folder or file link, I want it to open a valid `dufs` URL in a new browser tab, so that native browser tabs remain first-class.
7. As a user opening a direct stock `dufs` `?view` or `?edit` URL, I want `dufs-webui` to boot into the file's parent **Directory** with **Quick Look** or the **Editor** already open on that **Entry**, so that existing bookmarked or shared `dufs` links keep working.
8. As a user navigating to a non-existent folder URL when uploads are enabled (`dir_exists: false`), I want the **Directory Pane** to explain that the **Directory** will be created upon upload and accept file drops immediately, so that `dufs`'s upload-to-create workflow is preserved.

### Sidebar, Pinned Directories & Location Bar
9. As a user, I want a collapsible left **Sidebar** (`Ctrl+B`) containing **Pinned Directories** at the top and a lazy folder tree below, so that I can jump across deep directory hierarchies or reclaim horizontal space on narrow screens.
10. As a user, I want to pin or unpin any **Directory** to **Pinned Directories** (persisted locally in the browser), so that my frequently visited remote folders are always one click or drop away.
11. As a user clicking the expand chevron on a folder in the **Sidebar** tree, I want its child folders fetched lazily without navigating the **Directory Pane** away from my current **Directory**, so that I can scout or drag **Entries** into distant folders without losing my place.
12. As a user viewing the **Location Bar**, I want clickable **Breadcrumb** segments for every ancestor **Directory**, so that I can jump up multiple levels or drop **Entries** onto an ancestor segment to move them up.
13. As a keyboard user pressing `Alt+L` (or clicking empty space in the **Location Bar**), I want the **Breadcrumb** to switch into a focus-selected text path input where I can type or paste a relative/absolute path and press `Enter`, so that I can jump directly to a known path without fighting the browser's `Ctrl+L` address-bar shortcut.

### Directory Pane Views, Sorting & Selection Physics
14. As a user browsing a **Directory** with thousands of files, I want the default **Details** view (`Alt+1`) to render a virtualized, high-density table with `Name`, `Kind`, `Size` (or item count for folders), and `Modified` columns aligned with `tabular-nums`, so that scrolling 10,000+ **Entries** stays smooth at 60 fps.
15. As a user triaging build outputs or logs, I want to click column headers in **Details** view to sort ascending/descending by `Name` (alphanumeric, case-insensitive), `Size`, or `Modified` while keeping folders grouped on top, so that I can immediately spot the largest or newest file.
16. As a user browsing screenshots or plots, I want to switch the **Directory Pane** to an **Icons** grid (`Alt+2`) that lazily loads image thumbnails only for visible images `<= 2 MB` (and shows crisp file-type icons for larger or non-image files), so that I can scan visual assets without saturating an SSH tunnel.
17. As a user clicking an **Entry** once (or moving focus with `↑`, `↓`, `Home`, `End`, `PageUp`, `PageDown`), I want it to select/focus the **Entry** and immediately update the **Inspector** without navigating away, so that inspecting files never hijacks my folder context.
18. As a user managing batches of files, I want `Ctrl+Click` toggle selection, `Shift+Click` and `Shift+Arrow` range selection, `Ctrl+A` select-all, and empty-space **Marquee** drag-box selection, so that selecting arbitrary subsets feels identical to a native OS file manager.
19. As a user double-clicking or pressing `Enter` on an **Entry**, I want folders to open in the **Directory Pane** and files to open in **Quick Look**, so that opening and selecting are cleanly separated.
20. As a user inspecting symbolic links (`SymlinkDir` and `SymlinkFile`), I want distinct symlink badges on their icons and clear symlink target indicators in the **Inspector**, so that I never confuse a symlink with its target when moving or deleting.

### Inspector, Quick Look & Range-Powered Preview Slices
21. As a user entering a **Directory** before selecting any **Entry** (or after clicking empty space to clear selection), I want the docked **Inspector** (`Ctrl+I` / `Alt+I` collapsible) to show **Directory** summary stats (folder/file counts, total file bytes, effective permissions, `.zip` archive download button) and automatically render `README.md` if present, so that folder documentation is visible immediately without scrolling past hundreds of rows.
22. As a user selecting a huge text, code, config, or `.log` file (`> 64 KB`, up to multi-gigabyte files), I want the **Inspector** and **Quick Look** to fetch only a 64 KB **Preview Slice** via HTTP `Range` by default — with one-click controls to switch between **Head (first 64 KB)**, **Tail (last 64 KB)**, and **Load More** — so that I can identify or tail a 5 GB remote log file in milliseconds without downloading it.
23. As a user previewing source code or configuration files, I want lazy-loaded syntax highlighting with line numbers in the **Inspector** and **Quick Look**, so that code is readable without bloating initial page load.
24. As a user previewing `.md`, `.json`, `.jsonl`, `.csv`, or `.tsv` files, I want formatted previews (sanitized rendered Markdown, pretty-printed JSON/JSONL records, and aligned CSV/TSV preview tables over the fetched **Preview Slice**) with a 1-click toggle to Raw text, so that structured files are human-readable at a glance.
25. As a user previewing media and documents, I want images `<= 10 MB` rendered immediately (with an explicit *Load Preview* button showing file size for images `> 10 MB`), `<video>` and `<audio>` streamed natively via HTTP `Range`, and `.pdf` rendered inline, so that rich media can be verified in place safely.
26. As a user inspecting a binary or archive file, I want to see its structured `Metadata` table (`Kind`, `Size`, `Modified`, `Permissions`), download action, and an on-demand *Compute SHA-256* button (`?hash` when enabled on `dufs`), so that I can verify artifact integrity before or after transferring.
27. As a user tapping `Spacebar` on any focused **Entry**, I want **Quick Look** to open as a large modal overlay where `↑`/`↓`/`←`/`→` steps live across sibling **Entries** in the **Directory Pane** (and `Spacebar` or `Esc` closes it), so that I can rapidly flip through dozens of mystery files without touching the mouse.
28. As a user who selected 5 candidate files and pressed `Spacebar`, I want **Quick Look** arrow keys to cycle specifically across those 5 selected **Entries** while the **Inspector** behind it displays a multi-selection summary (count, total bytes, batch actions), so that I can compare a hand-picked subset side-by-side in sequence.

### Pluggable Super-Light Editor
29. As a user pressing `E` (or clicking *Edit*) on an editable text **Entry** (`<= 4 MB` where `allow_upload` and `allow_delete` permit writing), I want to transition into the **Editor** inside the modal container with a monospace buffer, synced line numbers, `Tab`/`Shift+Tab` indentation, `Ctrl+S` save (`PUT`), and an unsaved-changes confirmation guard on close/navigation, so that I can make quick remote config tweaks and return directly to my exact scroll and selection state.

### Drag-and-Drop, Clipboard, File Operations & Transfers
30. As a user dragging one or more selected **Entries** onto a subfolder row, a **Breadcrumb** segment, or a folder in the **Sidebar**, I want `dufs-webui` to `MOVE` them (or `COPY` them when `Ctrl`/`Alt` copy-modifier is held) into that target folder without triggering the browser upload dropzone, so that in-app reorganization is effortless.
31. As a user dragging a file (or folder when `allow_archive` is enabled) out of the browser onto my OS desktop or file manager (Windows/macOS Chromium via `DownloadURL`, or Linux KDE Dolphin via `text/uri-list`), I want it to download directly — including when logged in under `dufs -a` via background pre-minted `?token=` URLs — so that remote-to-local drag-out just works.
32. As a user dragging local files or nested local directories from my OS file manager onto the **Directory Pane** (or onto a specific folder node in the **Sidebar** / subfolder row), I want the entire directory structure queued and uploaded into that target remote folder, so that local-to-remote transfers preserve folder hierarchies.
33. As a user uploading large or numerous files, I want uploads managed in a non-blocking bottom-right **Transfer Drawer** that persists across **Directory** navigation, displays smoothed transfer speed and ETA, warns before closing the browser tab while active, and supports pause/cancel/retry using `HEAD` + `PATCH` (`X-Update-Range: append`), so that flaky SSH tunnels never force restarting a multi-gigabyte upload from zero.
34. As a user reorganizing remote files across distant folders, I want `Ctrl+C` (Copy), `Ctrl+X` (Cut), and `Ctrl+V` (Paste) via the **Clipboard** — including client-side recursive copy for folders — so that moving or duplicating directory trees requires no split-pane UI.
35. As a user pasting, moving, or uploading **Entries** when same-named items already exist in the destination **Directory**, I want a clear conflict dialog offering **Overwrite** (disabled with explanation if `allow_delete` is false), **Skip**, and **Keep Both (`name (1).ext`)** with an *Apply to all remaining conflicts* toggle, so that batch operations never silently clobber data or abort halfway on the first collision.
36. As a user pressing `F2` on a focused **Entry**, I want inline rename directly on the row with the filename stem pre-selected (excluding the file extension on files) and `Enter`/`Esc` to commit or cancel via `MOVE`, so that renaming matches native desktop behavior.
37. As a user right-clicking an **Entry** (or empty space in the **Directory Pane**), I want a **Workbench** context menu exposing relevant actions (Open, Quick Look, Edit, Download / Download `.zip`, Copy URL / Copy Signed Link, Copy SHA-256, Pin to **Sidebar**, Rename, Cut, Copy, Paste, New Folder `Shift+N`, New File, Delete `Delete`) with unavailable actions disabled and annotated with the exact permission reason (e.g., read-only entry or `readonly_descendant`), so that every capability and permission rule is discoverable.
38. As a user downloading multiple selected **Entries** at once, I want native browser downloads triggered for the selected files (and `?zip` for selected folders when `allow_archive` is enabled), prompting for confirmation when `> 10` items are selected, so that batch downloads stream natively with zero RAM buffering.

### Filter, Recursive Search, Auth & Theme
39. As a user typing `/` in a large **Directory**, I want an instant zero-network **Filter** bar that narrows visible **Entries** as I type (and clears on `Esc`), so that I can isolate matching filenames immediately.
40. As a user pressing `Ctrl+K` or `Ctrl+Shift+F` (when `allow_search` is enabled), I want to run a server **Recursive Search** (`?q=`) under the current **Directory**, inspect matching **Entries** in the **Inspector** or **Quick Look**, and click *Reveal in Directory* to jump to a match's parent **Directory** with that **Entry** focused, so that Browser `Ctrl+F` remains free for searching inside previewed text while server search stays one shortcut away.
41. As a user connecting to an access-controlled `dufs` server (`auth: true`), I want Login (`CHECKAUTH?login`) and Logout (`LOGOUT`) controls, active username display, signed `?tokengen` download links, and per-**Entry** `allow_upload` / `allow_delete` / `readonly_descendant` enforcement across every UI control, so that mixed read-only and read-write trees behave predictably without unexpected `403` errors.
42. As a user working across day and night environments, I want crisp Dark and Light **Workbench** themes that follow OS `prefers-color-scheme` by default with a 1-click persisted toggle, so that the UI feels cohesive alongside KDE Breeze, VS Code, and GitHub.

---

## Implementation Decisions

### Architectural & Packaging Decisions
- **Unmodified Upstream `dufs` Target (ADR-0001)**: `dufs-webui` targets unmodified `dufs >= 0.47` via `--assets`. Build output consists of a minimal `index.html` shell containing `<template id="index-data">__INDEX_DATA__</template>` plus `__ASSETS_PREFIX__`-prefixed hashed JS/CSS entrypoints and relative lazy chunks (syntax highlighting, Markdown sanitizer/renderer). A post-build step rewrites root-relative asset tags in `index.html` to `__ASSETS_PREFIX__...` and asserts both `__INDEX_DATA__` and `__ASSETS_PREFIX__` placeholders survive intact.
- **Single-Pane Three-Zone Workbench (ADR-0002)**: No dual-directory Split View and no in-app folder tabs. The **Workbench** renders `[Sidebar | Directory Pane | Inspector]` under the two-tier desktop toolbar, and `location.pathname` (prefixed by `uri_prefix`) always maps 1:1 to the open **Directory**. User layout preferences (theme, **Sidebar**/**Inspector** open state and pixel widths, view mode, sort column/direction, **Pinned Directories**) live strictly in `localStorage` with zero server-side config files.
- **Hybrid Hydration + JSON SPA Router**:
  - On initial boot, decode base64 `__INDEX_DATA__` using `Uint8Array` + `new TextDecoder("utf-8").decode(bytes)` (avoiding `atob` UTF-8 corruption on CJK/emoji names).
  - If `kind === "Index"`, hydrate the initial **Directory** state immediately with zero network fetch.
  - If `kind === "Edit"` or `kind === "View"`, resolve the parent **Directory** path, fetch `<parent>/?json` to populate the **Workbench** background, select the target file **Entry**, and open the **Editor** (`Edit` when editable and writable) or **Quick Look** (`View` or read-only).
  - Subsequent navigation fetches `GET <dirUrl>?json` (bypassing stale cache), updates state, and pushes history via `history.pushState`; `popstate` loads the target **Directory** JSON.
- **`dufs 0.47.0` Permission Normalization**: Because `dufs 0.47.0` omits per-item `allow_upload`, `allow_delete`, and `readonly_descendant` (added post-`0.47.0` in `#772`), `DufsClient` must normalize every decoded `Entry` against its parent directory payload:
  - `allow_upload: raw.allow_upload ?? dirPayload.allow_upload`
  - `allow_delete: raw.allow_delete ?? dirPayload.allow_delete`
  - `readonly_descendant: raw.readonly_descendant ?? false`

### Core Modules & Interfaces
1. **`DufsClient` (Protocol & Transport Layer)**:
   - Encapsulates all `uri_prefix`-aware URL construction, URI component encoding/decoding, UTF-8 base64 `__INDEX_DATA__` decoding, `dufs 0.47.0` permission normalization, and error normalization (mapping `x-dufs-error-code` response headers — `upload-disabled`, `delete-disabled`, `readonly-descendant`, `already-exists`, `destination-exists`, `is-a-directory`, `archive-disabled`, `hash-disabled`, `invalid-path`, `invalid-destination` — into typed domain errors).
   - Operations: `listDirectory(dirPath)`, `searchDirectory(dirPath, query)`, `statEntry(entryPath)` (`?json`), `fetchPreviewSlice(entryPath, { mode: 'head' | 'tail' | 'range', start, length, etag? })` (`Range: bytes=...`), `fetchFullText(entryPath)` (respecting `Content-Type` charset decoding via `TextDecoder`), `saveText(entryPath, content)` (`PUT`), `createDirectory(dirPath)` (`MKCOL`), `deleteEntry(entryPath)` (`DELETE`), `moveEntry(srcPath, destPath, overwrite)` (`MOVE` with `Destination` + `Overwrite: T|F`), `copyFile(srcPath, destPath, overwrite)` (`COPY` with `Destination` + `Overwrite: T|F`), `copyEntryRecursive(srcEntry, destPath, conflictPolicy)` (walks `<dir>/?json` breadth-first, issuing `MKCOL` + `copyFile` because `dufs` server `COPY` rejects directories), `computeSha256(entryPath)` (`?hash`), `mintShareToken(entryPath)` (`?tokengen`), `checkAuth(login?)` (`CHECKAUTH`), and `logout(user)` (`LOGOUT`).
2. **`SelectionModel` & Desktop Input Controller**:
   - Tracks `selectedNames: Set<string>`, `focusedName: string | null`, and `anchorName: string | null` over the currently visible (sorted + filtered) **Entries**.
   - Distinguishes row pointer events from empty-canvas **Marquee** pointer-drag events (computing intersection rects against virtualized row/card coordinates).
   - Keyboard dispatcher ignores global single-key shortcuts (`Spacebar`, `/`, `E`, `Backspace`) whenever focus is inside an `<input>`, `<textarea>`, or content-editable element.
3. **`TokenCache` & Dual-Intent Drag-and-Drop Coordinator (ADR-0003)**:
   - When `auth && user` is active, debounces selection changes (~100 ms) and pre-fetches `mintShareToken` for selected **Entries** (caching tokens briefly in memory keyed by path).
   - On `dragstart` from an **Entry** row:
     - Sets `application/x-dufs-entries` JSON payload listing the dragged source paths.
     - Sets `text/uri-list` with newline-joined download URLs (using `?zip` for folders when `allow_archive` is true, and appending `?token=<cached>` when available).
     - When dragging a single file (or single archivable folder), sets `DownloadURL` (`<mime>:<sanitizedFilename>:<url>`).
   - On `drop`: checks for `application/x-dufs-entries` *first*. If present, suppresses OS upload handling — dropping onto the same **Directory** is a safe no-op, while dropping onto a subfolder row, **Breadcrumb** segment, or **Sidebar** folder node executes remote `MOVE` (or `COPY` if `ctrlKey || altKey`). Only external drops containing `DataTransferItem` files/directories (`webkitGetAsEntry()` with `dataTransfer.files` fallback) enqueue into the **Transfer Drawer**.
4. **`PreviewEngine` (**Inspector** & **Quick Look**)**:
   - Default **Preview Slice** window size is `65536` bytes (`64 KiB`).
   - For files `<= 64 KiB`, a single `GET` (or `Range: bytes=0-65535`) retrieves the full content. For files `> 64 KiB` classified as text/code/log/structured-data (or unknown extension probed via UTF-8/binary byte inspection on the first slice), supports `Head 64 KB` (`bytes=0-65535`), `Tail 64 KB` (`bytes=<size-65536>-<size-1>`), and `Load Next 64 KB`.
   - Aborts in-flight `fetch` requests via `AbortController` immediately when selection changes during rapid `↑`/`↓` arrow stepping so stale responses never overwrite newer selections or clog SSH bandwidth.
   - Image previews auto-load when `size <= 10 MiB` (and grid thumbnails in **Icons** view auto-load via `IntersectionObserver` only when `size <= 2 MiB`); larger images render metadata plus an explicit *Load Image (`<size>`)* trigger.
   - **Quick Look** stepping domain: when `selectedNames.size > 1`, `←`/`→`/`↑`/`↓` cycles within the ordered `selectedNames` list; otherwise it cycles across all visible **Entries** in the **Directory Pane**.
5. **`EditorSurface` Seam**:
   - Clean props contract (`value`, `onChange`, `language`, `readOnly`, `dirty`, `onSave`, `onCancel`) mounted inside the **Quick Look** modal container.
   - v1 implementation uses a zero-dependency monospace `<textarea>` with a scroll-synced line-number gutter, `Tab` / `Shift+Tab` block/line 2-space indentation, `Ctrl+S` / `Cmd+S` save trigger, and `beforeunload` + modal-close dirty guard.
6. **`TransferQueue` & Conflict Resolver**:
   - Manages concurrent uploads (default concurrency `2`), recursive `FileSystemDirectoryEntry` traversal (`readEntries` loop until empty batch, since browsers return at most 100 entries per `readEntries` call), curl-style 6-sample / 5-second ring-buffer speed smoothing, `beforeunload` active-transfer warning, and resumable retry (`HEAD` to inspect remote `Content-Length`, then `PATCH` with `X-Update-Range: append` slicing `file.slice(offset)`).
   - Shared `ConflictResolver` modal handles destination collisions across Paste, Move, Drag-Move, and Upload with choices `Overwrite` (disabled if `!destDir.allow_delete`), `Skip`, and `Keep Both` (generating `stem (1).ext`, `stem (2).ext`, etc. checked against existing names), plus `applyToAll: boolean`.

### Key Domain Type Shapes

```ts
type PathType = "Dir" | "SymlinkDir" | "File" | "SymlinkFile";

interface Entry {
  path_type: PathType;
  name: string; // basename in normal listings; relative subpath (e.g. "sub/a.log") in ?q= search
  mtime: number; // unix epoch ms
  size: number; // byte length for files; visible child count (capped at 1000) for dirs
  etag: string | null;
  allow_upload: boolean;
  allow_delete: boolean;
  readonly_descendant: boolean;
}

type PreviewSliceMode = "full" | "head" | "tail";

interface ConflictResolution {
  action: "overwrite" | "skip" | "keep-both";
  applyToAll: boolean;
}
```

---

## Testing Decisions

### What Makes a Good Test
- **Test observable user and protocol behavior, never internal React state or component decomposition**: Tests interact through real DOM events / keyboard shortcuts / drag payloads and assert what appears on screen, what URLs the browser navigates to, and what HTTP/WebDAV mutations hit `dufs` on disk.
- **Zero mocking of `dufs` where real `dufs` can run**: Because `/usr/bin/dufs` is available locally, end-to-end flows run against an actual ephemeral `dufs` process on a random localhost port serving a temporary directory.

### Testing Seams (2 Seams Total)
1. **Primary Seam — Live `dufs` + Headless Chromium CDP End-to-End Suite**:
   - Spawns real `dufs --assets dist/` instances (covering read-write `-A`, read-only, `--path-prefix /sub`, and `-a` authenticated configurations) and drives `dufs-webui` in headless Chromium via CDP.
   - Verifies: initial `__INDEX_DATA__` hydration, SPA folder navigation & Back/Forward without page reload, **Sidebar** lazy tree & **Pinned Directories**, **Location Bar** **Breadcrumb** + `Alt+L` jump, **Details** sorting & **Icons** view toggle, single/multi/**Marquee** selection, idle **Inspector** `README.md` rendering, 64 KB `Range` **Preview Slice** (`206 Partial Content` verified for multi-MB fixture files without full download — both Head and Tail), `Spacebar` **Quick Look** arrow stepping (single & multi-select subset), `<EditorSurface />` edit + `Ctrl+S` `PUT` + `?edit`/`?view` deep links, `F2` rename, **Clipboard** cut/copy/paste including recursive folder copy and conflict resolution, **Filter** vs **Recursive Search** (`?q=`) + *Reveal in Directory*, internal drag-move vs OS `dragstart` (`DownloadURL` + `text/uri-list` + pre-minted `?token=`) vs OS nested-directory drop upload into the **Transfer Drawer**.
2. **Secondary Seam — Transport-Boundary Behavioral Tests (`bun test` + DOM)**:
   - Exercises `Workbench` / `TransferQueue` / `DufsClient` against an injected HTTP transport boundary for scenarios impractical or slow to force deterministically through Chromium + localhost `dufs`:
     - Mid-upload connection drop + `HEAD` + `PATCH` (`X-Update-Range: append`) resume recovery.
     - 10,000-entry virtualized **Directory** rendering and rapid keyboard/selection responsiveness.
     - `dufs 0.47.0` missing-permission normalization, exhaustive `x-dufs-error-code` permission rejection messages (`readonly-descendant`, `delete-disabled`, `upload-disabled`), and `FileSystemDirectoryReader.readEntries` multi-batch (>100 entries) pagination.

---

## Out of Scope

- **Dual-pane Split View (`F3`) and in-app multi-folder tabs**: Intentionally excluded ([ADR-0002](./docs/adr/0002-single-pane-workbench-without-split-view.md)); native browser tabs handle multi-directory viewing, and **Clipboard** + **Sidebar** drops handle remote-to-remote transfers.
- **Heavy code editor engines (CodeMirror 6 / Monaco) in v1**: Deferred behind the `<EditorSurface />` component seam; v1 ships the lightweight zero-dependency monospace `<textarea>` editor.
- **Client-side JS `.zip` assembly for arbitrary multi-file selections**: Batch downloads trigger native browser downloads (and server `?zip` for whole folders); no in-RAM JS zip library in v1.
- **External `config.json` theming/configuration files**: v1 is strictly zero-config; user UI preferences persist in browser `localStorage`.
- **Rust changes or custom server endpoints in `dufs`**: No server-side image thumbnail generation, no custom archive unpacking endpoints, and no client-side `.zip`/Office document unpacking in v1.

---

## Implementation Notes

- **`dufs` `index.html` Startup Caching**: `dufs` reads `index.html` into memory once at process startup (`Server::init`). Production builds use content-hashed filenames rewritten to `__ASSETS_PREFIX__...` for safe 1-year `immutable` browser caching.
- **Browser-Hijacked Shortcuts**: Standard browser tabs reserve `Ctrl+L`, `Ctrl+T`, `Ctrl+W`, and `Ctrl+N` for browser chrome; `dufs-webui` binds `Alt+L` (plus click) for the **Location Bar** and `Ctrl+K` / `Ctrl+Shift+F` for **Recursive Search** so native browser `Ctrl+F` remains usable when reading long text previews.
- **`WebKitDirectoryReader.readEntries` 100-item Batch Quirk**: Chromium's `dirReader.readEntries()` returns at most 100 entries per call and must be called repeatedly until it returns an empty array; the folder-drop uploader preserves this loop so dropped folders with >100 files never silently truncate.
