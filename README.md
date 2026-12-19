<div align="center">

# dufs-webui

**Modern web UI and custom `--assets` theme for [`dufs`](https://github.com/sigoden/dufs) (`>= 0.47`)**  
Desktop-style self-hosted file manager and remote file previewer with dark/light mode, 64 KB `Range` log slicing, drag-and-drop, and zero page reloads.

<p>
  <a href="https://poppyer9.github.io/dufs-webui/">
    <img src="https://img.shields.io/badge/%E2%96%B6%20TRY%20LIVE%20DEMO-2563eb?style=for-the-badge" alt="Try Live Demo" />
  </a>
  <a href="https://www.npmjs.com/package/dufs-webui">
    <img src="https://img.shields.io/npm/v/dufs-webui?style=for-the-badge&logo=npm&logoColor=white&color=cb3837" alt="npm version" />
  </a>
</p>

[![dufs-webui dark-mode file manager UI for dufs showing folder tree, file list, and live JSON preview](docs/assets/workbench-demo.png)](https://poppyer9.github.io/dufs-webui/)

</div>

> [!TIP]
> **[Launch the interactive demo →](https://poppyer9.github.io/dufs-webui/)**  
> Runs in an isolated in-memory browser sandbox (no install needed, resets on reload). Try clicking `train-worker-0.log` for 64 KB `Range` head/tail slicing, `Space` for Quick Look, `E` to edit, `F2` to rename, or downloading folders as `.zip`.

## Quick Start (`dufs --assets`)

Requires [`dufs`](https://github.com/sigoden/dufs) `>= 0.47`:

```bash
# Run directly via npm (no build step)
npx dufs-webui /path/to/serve -A

# Or pass the prebuilt assets path to dufs yourself
dufs /path/to/serve -A --assets "$(npx dufs-webui --assets-dir)"
```

Or build from source with [Bun](https://bun.sh/):

```bash
bun install
bun run build
dufs /path/to/serve -A --assets ./dist
```

Works with unmodified `dufs` binaries—including subpath reverse proxies (`--path-prefix`) and authenticated instances (`-a user:pass@/:rw`).

## Stock dufs vs dufs-webui

| Capability | Stock `dufs` UI | `dufs-webui` |
| :--- | :--- | :--- |
| **Navigation** | Full page reload per folder | SPA navigation (`?json` + browser history), persistent folder tree |
| **Large logs & data** | Downloads full file to inspect | 64 KB HTTP `Range` head/tail previews (`.log`, `.jsonl`, `.csv`, text) |
| **Selection & batch ops** | Single-item links | Multi-select, Marquee box select, `Ctrl+C`/`X`/`V` clipboard & recursive copy |
| **Drag & drop** | Upload dropzone only | Internal move/copy + OS upload + OS drag-out (even with `-a` auth) |
| **Layout & theme** | Simple list table | Resizable 3-pane Workbench (`Sidebar`, `Details`/`Icons`, `Inspector`, `Quick Look`) in dark & light themes |

## Features

- **Persistent Sidebar & Location Bar**: Collapsible folder tree (`Ctrl+B`), locally pinned directories, clickable breadcrumbs, and `Alt+L` direct path entry.
- **Fast Virtualized Views**: High-density `Details` table (`Alt+1`) and lazy-thumbnail `Icons` grid (`Alt+2`) built for directories with thousands of entries.
- **Instant Inspector & Quick Look**: Single-click previews in the right rail (`Alt+I` / `Ctrl+I`) or press `Space` for full-height Quick Look (`↑`/`↓` steps through files).
- **Rich Format Renderers**: Sanitized Markdown (`README.md` auto-renders when idle), formatted/raw JSON, CSV/TSV & JSONL tables, syntax-highlighted code, images, streaming audio/video, PDF, and on-demand SHA-256 (`?hash`).
- **Inline Editing & Search**: Press `E` to edit text files in place (`Ctrl+S` saves via WebDAV `PUT`), `/` to filter the current folder, and `Ctrl+K` / `Ctrl+Shift+F` for recursive server search (`?q=`).
- **Transfer Drawer**: Concurrent, resumable background uploads with collision resolution (`Keep Both`, `Skip`, `Overwrite`).

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Open / close Quick Look preview |
| `Enter` / `Backspace` / `Alt+Up` | Open folder or file / go to parent folder |
| `Alt+L` | Edit path in Location Bar |
| `/` | Filter current directory |
| `Ctrl+K` / `Ctrl+Shift+F` | Recursive search (`--allow-search`) |
| `Ctrl+B` / `Alt+I` (`Ctrl+I`) | Toggle Sidebar / Inspector |
| `Alt+1` / `Alt+2` | Switch `Details` / `Icons` view |
| `E` / `F2` / `Delete` | Edit file / rename / delete |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `Ctrl+A` | Copy / cut / paste / select all |
| `Shift+N` | New folder |

## Documentation & Development

For the architecture diagram, repository layout, unit/E2E test commands, and screenshot script, see **[DEVELOPMENT.md](DEVELOPMENT.md)**.

Deep-dive specs and decisions: [SPEC.md](SPEC.md) · [DESIGN.md](DESIGN.md) · [GLOSSARY.md](GLOSSARY.md) · [docs/adr/](docs/adr/)

## License

[MIT](LICENSE)
