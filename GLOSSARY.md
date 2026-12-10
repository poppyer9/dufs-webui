# dufs-webui

A desktop-style browser file manager and quick-inspection UI served directly by `dufs --assets`.

## Workspace & Navigation

**Workbench**:
The three-zone single-directory workspace comprising the **Sidebar**, **Directory Pane**, and **Inspector**.
_Avoid_: Dashboard, dual-pane, split view, explorer shell

**Sidebar**:
The collapsible left navigation panel holding **Pinned Directories** and an expandable folder tree.
_Avoid_: Left pane, nav drawer

**Pinned Directory**:
A user-bookmarked **Directory** listed at the top of the **Sidebar** for one-click navigation and drop-to-move or upload.
_Avoid_: Favorite, shortcut, place

**Location Bar**:
The top path control displaying the current **Directory** as clickable **Breadcrumb** segments and switching on demand into a text path input.
_Avoid_: Address bar, URL box

**Breadcrumb**:
The sequence of ancestor **Directory** segments inside the **Location Bar**, each acting as both a navigation link and a drop target.
_Avoid_: Path trail

**Directory Pane**:
The primary center view listing the **Entries** of the current **Directory**.
_Avoid_: Active pane, file table, main canvas

**Directory**:
The remote folder currently open in the **Directory Pane** and represented by the browser URL path.
_Avoid_: Working folder, collection, current route

**Entry**:
A single item inside a **Directory** — a file, folder, or symbolic link — together with its metadata and effective permissions.
_Avoid_: Path item, node, resource, record

## Inspection & Editing

**Inspector**:
The docked right-hand read-only panel that shows **Directory** summary (and `README.md`) when idle, a live preview and metadata for a single selected **Entry**, or a batch summary when multiple **Entries** are selected.
_Avoid_: Info panel, details pane, preview tab

**Quick Look**:
The large modal overlay toggled on demand (e.g., via `Spacebar`) to inspect an **Entry** in detail while stepping through sibling **Entries** (or through the selected subset when multiple **Entries** are selected).
_Avoid_: Lightbox, preview dialog, peek window

**Editor**:
The mutable text view used to modify a text **Entry** and save changes back to the server, distinct from read-only **Inspector** and **Quick Look** views.
_Avoid_: Inline preview, text viewer

**Preview Slice**:
A bounded byte window of a large file (such as its head or tail) loaded for inspection in the **Inspector** or **Quick Look** without transferring the entire file.
_Avoid_: Chunk, partial download, snippet

## File Operations

**Marquee**:
The rectangular drag-selection box drawn from empty space in the **Directory Pane** to select multiple **Entries**.
_Avoid_: Lasso, rubber-band box

**Filter**:
An instant, local narrowing of the **Entries** already loaded in the current **Directory**.
_Avoid_: Local search

**Recursive Search**:
A server-side query across the current **Directory** and its descendant **Directories**, returning matching **Entries** with relative subpaths.
_Avoid_: Global filter, find

**Clipboard**:
The in-app set of **Entries** staged for remote-to-remote copy or cut-and-paste into another **Directory**.
_Avoid_: Buffer, staging list

**Transfer Drawer**:
The persistent, non-blocking overlay that tracks ongoing, paused, and failed file uploads across **Directory** navigation.
_Avoid_: Upload table, download manager
