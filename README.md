# dufs-webui

A desktop-grade, single-page file manager and quick-inspection UI for unmodified [`dufs`](https://github.com/sigoden/dufs) (`>= 0.47`), served via `dufs --assets`.

![dufs-webui desktop workbench](docs/assets/workbench-demo.png)

## Why

Stock `dufs` reloads the full page on every directory click and downloads entire files just to see what is inside. `dufs-webui` replaces the frontend without patching `dufs`:

- **Zero page reloads**: Navigates via `?json` + browser history, keeping the folder tree, clipboard, and background uploads intact.
- **64 KB HTTP `Range` previews**: Inspect head or tail slices of multi-gigabyte `.log`, `.jsonl`, `.csv`, and text files over SSH tunnels without transferring the whole file.
- **Desktop Workbench ergonomics**: Two-tier toolbar, resizable Sidebar tree with Pinned Directories, virtualized Details table & Icons grid, Marquee box selection, Clipboard (`Ctrl+C`/`X`/`V` including recursive folder copy), and unified drag-and-drop (internal move/copy + OS upload/drag-out).
- **Split-asset caching**: `dufs` injects `__INDEX_DATA__` into a tiny `index.html` (`Cache-Control: no-cache`) while hashed JS/CSS chunks under `__ASSETS_PREFIX__` are served with 1-year `immutable` caching.

## Quick Start

Requires [`dufs`](https://github.com/sigoden/dufs) `>= 0.47` and [Bun](https://bun.sh/) to build from source:

```bash
bun install
bun run build
dufs /path/to/serve -A --assets ./dist
```

Subpath reverse proxies (`--path-prefix`) and access rules (`-a user:pass@/:rw`) work out of the box—all API, asset, and download URLs resolve against `uri_prefix`.

## Features & Shortcuts

- **Navigation**: Clickable breadcrumb **Location Bar** (`Alt+L` to edit path directly), `Backspace` / `Alt+Up` to go up, `Ctrl+B` sidebar toggle, `Alt+1` / `Alt+2` (`Details` / `Icons` view).
- **Filtering & Search**: `/` filters the current directory locally; `Ctrl+K` or `Ctrl+Shift+F` opens recursive server search (`?q=...`, when `--allow-search` is enabled).
- **Inspection & Editing**: Single-click selects into the right **Inspector** (`Alt+I` / `Ctrl+I` toggle); `Space` opens **Quick Look** (`↑`/`↓` steps through files); `E` opens the inline monospace editor (`Ctrl+S` saves via WebDAV `PUT`).
- **Structured & Media Previews**: Sanitized Markdown (`README.md` auto-renders when no entry is selected), formatted/raw JSON, JSONL/CSV/TSV tables, syntax-highlighted code, images, streaming audio/video, PDF, and on-demand SHA-256 (`?hash`).
- **File Operations & Transfers**: `Shift+N` new folder, `F2` inline rename, `Delete` delete, `Ctrl+C`/`X`/`V` clipboard with conflict resolution, and a bottom-right **Transfer Drawer** with concurrent/resumable uploads.

## Architecture

`dufs-webui` talks exclusively to stock `dufs` endpoints—no custom backend or fork is required:

```text
+-----------------------------------------------------------------------------+
| Browser (dufs-webui SPA)                                                    |
|                                                                             |
|  App.tsx & WorkbenchStore (src/state/workbenchStore.ts)                     |
|   ├── Sidebar + LocationBar     ──> ?json, ?tok, localStorage pins          |
|   ├── DirectoryPane (Details/Icons) ──> virtualized rows, marquee, DnD      |
|   ├── InspectorSlot & QuickLook ──> Range: bytes=0-65535 / -65536, ?hash    |
|   ├── EditorSurface             ──> WebDAV PUT                              |
|   └── TransferDrawer            ──> WebDAV PUT / MKCOL upload queue         |
|                          │                                                  |
|                    DufsClient (src/api/dufsClient.ts)                       |
+--------------------------│--------------------------------------------------+
                           │ HTTP / WebDAV (respects uri_prefix)
                           ▼
+-----------------------------------------------------------------------------+
| Unmodified dufs (>= 0.47) launched with --assets ./dist                     |
|                                                                             |
|  • HTML shell:   dist/index.html  (in-memory, Cache-Control: no-cache)      |
|                  injects <template id="index-data">__INDEX_DATA__</template>|
|                  rewrites assets to __ASSETS_PREFIX__assets/...             |
|  • Static assets: dist/assets/*   (1-year immutable cache)                  |
|  • Data & verbs: ?json, ?q=, ?zip, ?hash, ?tok, Range, PUT/MKCOL/MOVE/COPY  |
+-----------------------------------------------------------------------------+
```

### Repository Layout

| Path | Responsibility |
| :--- | :--- |
| [src/api/](src/api/) | HTTP/WebDAV client (`DufsClient`), `__INDEX_DATA__` hydration, `uri_prefix` path helpers |
| [src/state/](src/state/) | `WorkbenchStore` external store (navigation, tree, selection, sort/filter, clipboard, UI persistence) |
| [src/components/](src/components/) | Core Workbench layout (`Sidebar`, `LocationBar`, `DirectoryPane`, `InspectorSlot`, `EntryIcon`) |
| [src/preview/](src/preview/) | `PreviewEngine` (64 KB `Range` slices), `InspectorBody`, `QuickLookModal`, Markdown/CSV/JSONL/code renderers |
| [src/operations/](src/operations/) | File mutations (`MKCOL`, `MOVE`, `COPY`, `DELETE`), conflict resolver, context menu, zip/multi downloads |
| [src/dnd/](src/dnd/) | Unified internal move/copy + OS drag-in/drag-out with pre-minted `-a` auth share tokens |
| [src/transfers/](src/transfers/) | `TransferQueue` & `TransferDrawer` for resumable/concurrent uploads |
| [src/editor/](src/editor/) | Pluggable `<EditorSurface />` monospace editor (`?edit` / Quick Look edit mode) |
| [src/search/](src/search/) | Recursive `?q=` search modal |
| [src/auth/](src/auth/) | Auth controls and `?tok` signed link generation |
| [scripts/](scripts/) | Build post-processor ([`postbuild.ts`](scripts/postbuild.ts)), build epoch versioning ([`version.ts`](scripts/version.ts)), demo screenshot ([`demo_screen.sh`](scripts/demo_screen.sh)) |

Further design & decision records:
- [SPEC.md](SPEC.md) — Full product specification and user stories
- [DESIGN.md](DESIGN.md) — Visual tokens, zone geometry, and interaction rules
- [GLOSSARY.md](GLOSSARY.md) — Canonical domain terms
- [docs/adr/](docs/adr/) — Architecture Decision Records (`0001`–`0003`)

## Development & Testing

```bash
bun run dev          # Vite dev server
bun run typecheck    # tsc --noEmit
bun run test         # Unit tests (tests/unit)
bun run build        # Vite build + scripts/postbuild.ts -> dist/
bun run test:e2e     # Headless Chrome E2E suite against live dufs (requires dist/)
```

E2E tests ([tests/e2e/harness.ts](tests/e2e/harness.ts)) look up `dufs` and Chrome/Chromium on `PATH` by default; override with `DUFS_BIN` or `CHROME_BIN` if needed.

To regenerate the README screenshot with synthetic workspace data:

```bash
./scripts/demo_screen.sh
```

## License

[MIT](LICENSE)
