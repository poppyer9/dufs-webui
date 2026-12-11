# Development & Architecture

Developer guide for [`dufs-webui`](README.md): high-level architecture, repository layout, build/test commands, and design references.

## Architecture

`dufs-webui` is a client-side React/TypeScript SPA served directly by unmodified [`dufs`](https://github.com/sigoden/dufs) (`>= 0.47`) via `--assets ./dist`. No custom backend or `dufs` fork is required:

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

### Key Invariants

- **Split-asset caching**: `dufs` keeps `index.html` in memory and serves HTML with `Cache-Control: no-cache`, while files under `__ASSETS_PREFIX__` are served from disk with `Cache-Control: public, max-age=31536000, immutable`. [scripts/postbuild.ts](scripts/postbuild.ts) rewrites Vite's `./assets/` references in `dist/index.html` to `__ASSETS_PREFIX__assets/` and checks that `__INDEX_DATA__` and `__APP_VERSION__` were handled cleanly.
- **Subpath (`--path-prefix`) safety**: Relative chunk imports + `uri_prefix` path resolution in [src/api/dufsClient.ts](src/api/dufsClient.ts) ensure assets, history navigation, API calls, and downloads work behind reverse-proxy subpaths without rewriting `.js`/`.css` files.
- **Build-epoch versioning**: [scripts/version.ts](scripts/version.ts) formats `0.1.<epoch>` into `__APP_VERSION__` (honoring `SOURCE_DATE_EPOCH` for reproducible builds) without dirtying `package.json`.

## Repository Layout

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
| [src/demo/](src/demo/) | In-memory `DemoDufsTransport` & seed workspace (bundled only in `build:demo` for GitHub Pages) |
| [tests/](tests/) | Unit tests (`tests/unit`) and live `dufs` + headless Chrome CDP E2E tests (`tests/e2e`) |

## Build & Test

Prerequisites: [Bun](https://bun.sh/), plus [`dufs`](https://github.com/sigoden/dufs) `>= 0.47` and Chrome/Chromium for E2E tests.

```bash
bun install
bun run dev          # Vite dev server
bun run typecheck    # tsc --noEmit
bun run test         # Unit tests (tests/unit)
bun run build        # Vite build + scripts/postbuild.ts -> dist/
bun run build:demo   # Standalone browser-sandbox build -> dist-demo/
bun run test:e2e     # Headless Chrome E2E suite against live dufs (requires dist/)
```

The E2E harness ([tests/e2e/harness.ts](tests/e2e/harness.ts)) discovers `dufs` and Chrome/Chromium via `PATH` by default; override with `DUFS_BIN` or `CHROME_BIN` if they are installed elsewhere.

To regenerate the README screenshot ([docs/assets/workbench-demo.png](docs/assets/workbench-demo.png)) using synthetic workspace data:

```bash
./scripts/demo_screen.sh
```

## Deeper Reference Docs

- [SPEC.md](SPEC.md) — Full product specification and user stories
- [DESIGN.md](DESIGN.md) — Visual tokens, zone geometry, and interaction rules
- [GLOSSARY.md](GLOSSARY.md) — Canonical domain vocabulary
- [docs/adr/](docs/adr/) — Architecture Decision Records (`0001`–`0003`)
- [docs/agents/](docs/agents/) — Agent workflow conventions for AI-assisted tasks
