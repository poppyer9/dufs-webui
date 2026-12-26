# dufs-webui Visual & Interaction Design Specification

**Chosen Architecture:** Variant C (`Dolphin / Finder` — Dual-Toolbar Desktop **Workbench**)  
**Primary-Source Prototype:** Variant C was selected over rejected alternatives (`VariantAWorkbench` and `VariantBPrimer`) after evaluating `?variant=A|B|C` live at `1440×900`.  
**Canonical Vocabulary:** Strictly aligned with [`GLOSSARY.md`](./GLOSSARY.md) and [`docs/adr/0001..0003.md`](./docs/adr/).

---

## 1. Aesthetic Direction & Principles

`dufs-webui` follows a **dense, utilitarian desktop Workbench** aesthetic modeled on KDE Dolphin / Breeze, macOS Finder, and GitHub Primer:

- **1px structural hairline borders** instead of puffy drop-shadow cards (`--border-hairline` between zones, `--border-subtle` between rows).
- **Zero-latency mechanical feedback**: instantaneous selection, keyboard stepping, and toggle transitions (`0 ms` / subtle `<= 80 ms` hover states; respect `prefers-reduced-motion`).
- **Low-saturation neutral chrome with semantic-only color**: blue (`--accent-blue`) for active selection and primary actions, folder blue (`--accent-folder`) for directories, green (`--accent-green`) for completion/plots, amber (`--accent-amber`) for read-only/protected indicators and warnings, purple (`--accent-purple`) for symlinks.
- **Explicit desktop discoverability**: two-tier desktop toolbar surfaces navigation + **Location Bar** on Tier 1 and file actions + `Details`/`Icons` view switching on Tier 2, paired with a metadata-first **Inspector** rail on the right.

---

## 2. Workbench Geometry & Zone Dimensions

```text
+---------------------------------------------------------------------------------------------------+
| Tier 1 (40px): [Up][Back][Forward] ( Pill Location Bar: Breadcrumb segments / Alt+L input + Pin ) [Filter] [Search ⌘K] |
+---------------------------------------------------------------------------------------------------+
| Tier 2 (36px): [Sidebar] | [New Folder][Upload][Cut][Copy][Download .zip]  [Details|Icons][Theme][Inspector] |
+--------------------+-------------------------------------------------------+----------------------+
| Sidebar (204px)    | Directory Pane (flex: 1; min-width: 0)                | Inspector (320px)    |
|                    |                                                       |                      |
| Pinned Directories |  Name ↑                 Kind       Size     Modified  | Header               |
|  - Root (/)        |  ---------------------------------------------------  | -------------------- |
|  - 2026-12-09-...  |  [dir] checkpoints      Folder  4 items  2026-12-09  | Metadata Table       |
|                    |  [log] train-worker-0   log      4.8 GB  2026-12-09  | (Kind/Size/Modified/ |
| Folders            |  ...                                                  |  Permissions/Hash)   |
|  > /               |                                                       | -------------------- |
|    > runs          |  (or Tactile Icons Grid: minmax(164px, 1fr) tiles)    | [QL][Edit][↓] [Modes]|
|      > 2026-12-09  |                                                       | -------------------- |
|                    |                                                       | Preview Stage (flex) |
+--------------------+-------------------------------------------------------+----------------------+
| Status Strip (26px): 9 items · 1 selected · auth: user [Logout]        [Uploading 1/3 · 68.4 MB/s] |
+---------------------------------------------------------------------------------------------------+
```

### Exact Zone Measurements & Resizing Rules

| Zone | Default Size | Bounds / Resizing | Collapse Behavior | Persistence (`localStorage`) |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 Toolbar** | `40px` fixed height | Full viewport width, `padding: 0 12px`, `gap: 10px` | Always visible | — |
| **Tier 2 Action Bar** | `36px` fixed height | Full viewport width, `padding: 0 12px`, `gap: 8px` | Always visible | — |
| **Sidebar** | `204px` width | User-resizable `160px–340px` (`4px` drag handle) | `Ctrl+B` or Tier 2 `Sidebar` button | `dufs_sidebar_open`, `dufs_sidebar_width`, `dufs_expanded_tree` |
| **Directory Pane** | `flex: 1` (`min-width: 0`) | Absorbs remaining viewport width; **Details** columns resizable via header dividers (double-click resets) | Never collapsed | `dufs_view_mode`, `dufs_sort`, `dufs_details_cols` |
| **Inspector** | `320px` width | User-resizable `280px–640px` (`4px` drag handle) | `Alt+I` / `Ctrl+I` or Tier 2 `Inspector` button | `dufs_inspector_open`, `dufs_inspector_width` |
| **Status Strip** | `26px` fixed height | Full viewport width, `padding: 0 12px` | Always visible | — |
| **Responsive (< 960px)** | Stacked/overlay rails | **Sidebar** and **Inspector** collapse by default below `960px` and open as slide-over drawers so **Directory Pane** retains full width | Auto-collapse below `960px` | — |

---

## 3. Color Tokens (Dark & Light Themes)

Themes follow OS `prefers-color-scheme` on first visit and persist explicit overrides via `data-theme="dark" | "light"` on `<html>`. Both themes **must** set CSS `color-scheme` so native scrollbars and form controls match the active surface.

| Token | Dark (`color-scheme: dark`) | Light (`color-scheme: light`) | Role |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#0f1216` | `#f4f6f8` | **Directory Pane** primary background |
| `--bg-surface` | `#15191f` | `#ffffff` | **Sidebar**, **Inspector**, Tier 2 bar, modal surface |
| `--bg-elevated` | `#1c2129` | `#f8f9fb` | Tier 1 bar, table headers, buttons, status strip |
| `--bg-sunken` | `#0b0d10` | `#eef1f4` | Recessed pill **Location Bar**, **Filter** input, code/slice wells |
| `--bg-hover` | `rgba(255, 255, 255, 0.045)` | `rgba(31, 35, 40, 0.045)` | Row and button hover state |
| `--bg-selected` | `rgba(47, 129, 247, 0.16)` | `rgba(9, 105, 218, 0.10)` | Selected **Entry** rows, active **Sidebar** pills, active toggles |
| `--bg-selected-strong` | `rgba(47, 129, 247, 0.24)` | `rgba(9, 105, 218, 0.16)` | **Marquee** selection overlap & drop target fill |
| `--border-hairline` | `#272d37` | `#d0d7de` | Structural 1px zone dividers, pill outlines, button borders |
| `--border-subtle` | `#1f242d` | `#e4e8ec` | Table row separators, metadata key-value dividers |
| `--border-focus` | `#388bfd` | `#0969da` | Keyboard focus ring, active pill border, drop highlight |
| `--ink-primary` | `#e6edf3` | `#1f2328` | Primary filenames, headings, active controls |
| `--ink-secondary` | `#9198a1` | `#59636e` | Sizes, timestamps, secondary buttons, metadata values |
| `--ink-muted` | `#656d76` | `#818b98` | Separators, keyboard shortcut hints, empty hints |
| `--accent-blue` | `#4493f8` | `#0969da` | Active selection text, primary CTA border/tint |
| `--accent-folder` | `#58a6ff` | `#0969da` | `Dir` and `SymlinkDir` icons |
| `--accent-green` | `#3fb950` | `#1a7f37` | Upload completion bar, image/plot icons |
| `--accent-amber` | `#d29922` | `#9a6700` | Read-only / `readonly_descendant` badges, structured data icons |
| `--accent-purple` | `#a371f7` | `#8250df` | `SymlinkFile` icons and symlink target indicator |
| `--accent-danger` | `#f85149` | `#cf222e` | Delete confirmation, failed transfers, API error banners |
| `--shadow-modal` | `0 20px 48px rgba(0, 0, 0, 0.60)` | `0 18px 42px rgba(31, 35, 40, 0.22)` | **Quick Look**, **Transfer Drawer**, context menus, modals |

---

## 4. Typography Scale & Linux FreeType Guardrails

> [!IMPORTANT]
> **Linux Font-Rendering Rule (verified on CachyOS / FreeType):**
> - **NEVER** set `font-weight: 440` (or any fractional weight in `(400, 500)`) on body text: CSS Fonts Level 4 §5.2 snaps weights in `[400, 500]` up to `500` (Medium) on `Noto Sans` and `Noto Sans CJK SC`, making UI and CJK labels look semi-bold.
> - **NEVER** apply `-webkit-font-smoothing: antialiased` or Tailwind `antialiased` on `<body>`: on Linux FreeType it is a no-op rather than macOS subpixel thinning.
> - Keep regular body text strictly `font-weight: 400`.

- **UI Sans Stack:** `"Open Sans", "IBM Plex Sans", "Noto Sans", "Noto Sans CJK SC", system-ui, -apple-system, sans-serif`
- **Monospace Stack:** `"JetBrains Mono", "IBM Plex Mono", "Fira Code", ui-monospace, monospace`
- **Numeric Columns:** Always apply `font-variant-numeric: tabular-nums` (`.tabular`) to `Size`, `Modified`, **Transfer Drawer** counters, and status strip counts.

| Role | Size | Weight | Line Height | Font Stack |
| :--- | :--- | :--- | :--- | :--- |
| Body / Row **Entry** Name | `13px` (`12.5px` in **Sidebar** / **Icons** title) | `400` (`500` active **Pinned Directory**) | `1.45` | UI Sans |
| Column Headers / Metadata / Status Strip | `11.5px` | `500` (`600` section headings) | `1.35` | UI Sans (`tabular-nums` for values) |
| Size & Timestamp Columns / Hash / Path Input | `11.5px` | `400` | `1.35` | Monospace + `tabular-nums` |
| Code / **Preview Slice** / **Editor** | `12px` (`11.5px` in **Inspector**) | `400` | `1.55` | Monospace + `tabular-nums` |
| **Quick Look** Modal Title & Markdown `h1` | `14px–15px` | `600` | `1.35` | UI Sans |

---

## 5. Component & Chrome Anatomy

### 5.1 Two-Tier Toolbar

- **Tier 1 (`40px`, `--bg-elevated`, `border-bottom: 1px solid var(--border-subtle)`):**
  - Left: `Up` (`Backspace` / `Alt+Up`), `Back` (`Alt+Left`), and `Forward` (`Alt+Right`) `26px`-high buttons (`Back`/`Forward` disable at in-app history bounds).
  - Center (`flex: 1`): Recessed pill **Location Bar** (`height: 28px`, `border-radius: 999px`, `--bg-sunken`, `1px solid var(--border-hairline)`). Renders clickable **Breadcrumb** chips separated by `/` (`wb-crumb-sep`), with the current **Directory** chip highlighted (`--bg-elevated`, `font-weight: 600`), a `ChevronDown` (`11px`) sibling-switcher dropdown on each non-root chip, and a right-aligned `Pin` toggle button. Clicking blank space inside the pill or pressing `Alt+L` switches to a focus-selected monospace `<input>` (`Enter` navigates, `Esc` cancels).
  - Right: Instant local **Filter** pill input (`/` shortcut, `width: 175px`, `height: 28px`, `border-radius: 999px`, clears on `Esc` or clear button) and `Search ⌘K` button (`Ctrl+K` / `Ctrl+Shift+F` when `allow_search` is true).
- **Tier 2 (`36px`, `--bg-surface`, `border-bottom: 1px solid var(--border-hairline)`):**
  - Left: `Sidebar` toggle (`Ctrl+B`), vertical `16px` hairline divider, and explicit icon+label action buttons: `New Folder` (`Shift+N`), `Upload`, `Cut` (`Ctrl+X`), `Copy` (`Ctrl+C`), `Paste` (`Ctrl+V` shown/enabled when **Clipboard** non-empty), `Delete` (`Delete`), and `Download .zip` (when `allow_archive` is enabled). Actions disallowed by directory/entry permissions or empty selection render disabled with an explanatory `title` tooltip.
  - Right: Segmented `Details` (`Alt+1`) / `Icons` (`Alt+2`) switcher, Dark/Light theme button, and `Inspector` toggle (`Alt+I` / `Ctrl+I`, `data-active` when open).

### 5.2 Sidebar (`204px`)

- **Pinned Directories** section: rounded pill rows (`border-radius: 6px`, `padding: 5px 9px`), `Pin` icon + folder basename; active **Directory** highlighted with `--bg-selected` and `--accent-blue`. Accepts drag-drop (`MOVE`/`COPY` for internal drags, OS upload into target folder for external drops) and supports unpinning via hover/context menu.
- **Folders** section: lazy-loaded expandable tree (`26px` row height, `border-radius: 6px`, `12px` per depth level). Clicking chevron expands/collapses children via `?json` without changing the active **Directory**; clicking the row navigates; **Reveal in Tree** (from breadcrumb/pin/folder context menus) opens the **Sidebar** if collapsed and expands ancestor branches to show the target folder.

### 5.3 Directory Pane (`Details` & `Icons`)

- **Details View (`Alt+1`, default):**
  - Virtualized view with sticky `30px` header (`Name` flexible `minmax(220px, 1fr)`, `Kind` `96px`, `Size` `108px` right-aligned, `Modified` `146px` right-aligned by default). Header dividers support dragging to resize columns (persisted in `dufs_details_cols`) and double-click to reset. Clicking sortable headers toggles ascending/descending sort while keeping folders grouped above files.
  - `32px` row height, `1px solid var(--border-subtle)` bottom border.
  - **Entry** name cell renders `15px` semantic icon (with symlink badge for `SymlinkDir`/`SymlinkFile`) + `<a href={entryUrl}>` label (middle-click / `Ctrl+Click` opens native browser tab; left-click selects) + ellipsized `→ target` indicator for symlinks.
- **Icons View (`Alt+2`):**
  - Virtualized responsive grid (`grid-template-columns: repeat(auto-fill, minmax(164px, 1fr))`, `gap: 12px`, `padding: 16px`).
  - Each tile (`border-radius: 8px`, `padding: 10px`) contains an `82px` preview stage (`--bg-sunken`, `border: 1px solid var(--border-subtle)`, `border-radius: 5px`):
    - Images `<= 2 MB` load lazily via `IntersectionObserver`.
    - Files `> 2 MB` or non-image files render crisp `30px` semantic file/folder icons (plus symlink badge when applicable).
  - Below the stage: truncated filename (`12.5px`, `font-weight: 500`) and size (`11px`, `tabular-nums`).

### 5.4 Inspector (`320px` Default, `280px–640px` Resizable Right Rail)

All three **Inspector** states share one consistent vertical order (`Header` → `Stats` → `Mini-Toolbar` → `Content / Preview`) over the same `--bg-surface` canvas:

- **State 0 — Idle (`0` **Entries** selected):**
  - Header showing current **Directory** path and `Download .zip`.
  - Directory **Stats** table (`Folders`, `Files`, `Total size`, `Access`).
  - When `README.md` is present: slim `README.md` section title, the unified **Mini-Toolbar** (`Quick Look`, `Edit`, `Download`, `Formatted`/`Raw`), and the full-height (`flex: 1`) sanitized Markdown **Preview Stage** (`--bg-surface`). Otherwise a concise keyboard cue.
- **State 1 — Single **Entry** (`1` selected):**
  - Header (`--bg-elevated`): **Entry** icon and bold filename.
  - **Metadata Table**: 2-column key-value grid (`Kind`, `Size`, `Modified`, `Permissions`, plus `Dimensions` or `Link type` for symlinks, and on-demand `Compute SHA-256` `?hash` button + monospace digest box).
  - **Mini-Toolbar** (`--bg-elevated`): action buttons (`Quick Look`, `Edit`, `Download`, plus `Reveal in Directory` / `Copy Signed Link` when applicable) and conditional mode toggles (`Head` / `Tail` for sliceable text `> 64 KB`; `Format` / `Raw` for Markdown/JSON/JSONL/CSV/TSV). Uses CSS `@container inspector (max-width: 378px)` (accounting for the `1px` left border under `border-box`) so action buttons collapse to icon-only with tooltips at narrow widths (`280px–379px`) and reveal full text labels when dragged wider (`>= 380px`).
  - **Visual Preview Stage** (`flex: 1`, `--bg-surface`, scrollable): renders live preview (syntax-highlighted **Preview Slice**, Markdown, JSONL/CSV table, top-center aligned image `<= 10 MB` and `<video>`/`<audio>`, `<iframe>` PDF, or binary/dir hint).
- **State 2 — Multi-Selection (`> 1` selected):**
  - Header (`N selected`), `Total size` row, responsive **Mini-Toolbar** (`Quick Look (N)`, `Download (N)`), and scrollable list of selected **Entries**.

### 5.5 Quick Look Modal & Light Editor Seam

- **Quick Look (`Spacebar` or double-click file):**
  - Backdrop `rgba(0, 0, 0, 0.58)`; modal `width: min(980px, 92vw)`, `height: min(660px, 84vh)`, `border-radius: 8px`, `box-shadow: var(--shadow-modal)`.
  - `40px` modal header: **Entry** icon, filename, position badge (`(4 of 9)` or `(2 of 5 selected)`), keyboard cues (`↑ ↓ step · E edit · Space close`), a Maximize/Restore toggle (`100vw × 100vh` when maximized), and close `X` button.
  - Body renders `InspectorBody` with `inQuickLook={true}` (**no** metadata stats table and **no** duplicate `Quick Look` button inside the modal), preserving a slim top **Mini-Toolbar** (`Edit`, `Download`, `Head 64 KB` / `Tail 64 KB`, `Formatted` / `Raw`) and full-height (`flex: 1`, `--bg-surface`) **Visual Preview Stage**.
- **Editor (`<EditorSurface />`):**
  - Replaces **Quick Look** body when `E` or *Edit* is pressed (or via `?edit` deep link).
  - Top strip displays filename, dirty indicator (`• Modified`), `Save changes (Ctrl+S)`, and `Exit Edit`.
  - Scroll-synced monospace line-number gutter (`border-right: 1px solid var(--border-subtle)`) beside `<textarea class="proto-editor">` supporting `Tab`/`Shift+Tab` 2-space indent and dirty-close confirmation.

### 5.6 Transfer Drawer

- Collapsed state sits cleanly in the right side of the `26px` status strip (`Uploading 1/3 · 68.4 MB/s · 00:10`, or queued/paused/error summary).
- Expanded state docks at `position: fixed; right: 16px; bottom: 34px; width: 340px; max-height: 360px` above the status strip (`--bg-surface`, `1px solid var(--border-hairline)`, `border-radius: 6px`, `box-shadow: var(--shadow-modal)`), showing per-file progress bar (`3px` height, `--accent-blue` active / `--accent-green` done / `--accent-danger` failed), byte counters, smoothed speed, and pause/resume/retry/cancel controls.

---

## 6. Interactive, Focus, Drop & Empty/Error States

- **Selection & Focus Rings:**
  - Selected row/tile: `background: var(--bg-selected)` (and `border-color: var(--border-focus)` in **Icons** view).
  - Keyboard-focused **Entry**: `outline: 1px solid var(--border-focus); outline-offset: -1px`.
- **Marquee Selection Box:**
  - Dragging from empty space in the **Directory Pane** draws an overlay rectangle (`background: var(--bg-selected)`, `border: 1px solid var(--border-focus)`), intersecting rows/tiles live.
- **Drag-and-Drop Drop Targets:**
  - Internal drag-over on **Sidebar** folder rows, **Breadcrumb** chips, or subfolder rows highlights the target with `outline: 1px solid var(--border-focus); background: var(--bg-selected-strong)` and shows a floating badge (`Move to <dir>` or `Copy to <dir>` when `Ctrl`/`Alt` is held).
  - External OS file/folder drag-over highlights the **Directory Pane** (or hovered **Sidebar**/subfolder target) with a subtle `2px dashed var(--border-focus)` inset frame and target banner (`Drop files or folders to upload to <target>`).
- **Empty, `dir_exists: false`, Loading & Error States:**
  - **Empty Directory:** Centered quiet message (*"This directory is empty"*) with `Upload` / `New Folder` actions when `allow_upload` is true.
  - **`dir_exists: false` (upload-to-create):** Top info banner inside the **Directory Pane** explaining that this **Directory** does not exist on disk yet and will be created automatically on the first upload (`MKCOL` or dropped file).
  - **Loading / Rapid Stepping:** `AbortController` cancels stale preview fetches immediately; subtle inline `Loading slice…` indicator appears only after `150 ms` so fast local/LAN steps never flicker.
  - **Permission / Protocol Errors (`x-dufs-error-code`):** Non-blocking dismissible banner at the top of the **Directory Pane** (`--accent-danger` left accent border) stating the exact server refusal reason (e.g., `readonly-descendant`, `delete-disabled`, `upload-disabled`).
