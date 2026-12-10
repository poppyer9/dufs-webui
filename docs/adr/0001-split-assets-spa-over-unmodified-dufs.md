# Serve a split-asset SPA over unmodified dufs

`dufs-webui` targets unmodified upstream `dufs` (`>= 0.47`) via `--assets dist/`, shipping a minimal `index.html` shell that hydrates initial `__INDEX_DATA__` and loads separate `__ASSETS_PREFIX__` JS/CSS chunks while performing subsequent navigation as a client-side SPA over `?json` and WebDAV verbs. Because `dufs` caches `index.html` in memory at startup and serves HTML responses with `Cache-Control: no-cache`, whereas files under `__ASSETS_PREFIX__*` are served from disk with `Cache-Control: public, max-age=31536000, immutable` (without placeholder substitution inside `.js`/`.css`), splitting assets keeps HTML payloads tiny, caches the framework and lazy preview chunks permanently, and requires zero Rust patches.

## Considered Options

- **Single inlined HTML (`vite-plugin-singlefile`)**: Simpler one-file copy, rejected because every page refresh re-downloads the entire uncached bundle (`Cache-Control: no-cache`) and every rebuild requires restarting `dufs` to refresh its in-memory `index.html`.
- **Forked `dufs` binary with custom endpoints**: Rejected to preserve drop-in compatibility with stock `dufs` binaries and packages.

## Consequences

- Build post-processing must rewrite root asset references in `dist/index.html` to `__ASSETS_PREFIX__...`, and runtime chunk imports must stay relative so `--path-prefix` works without string substitution inside `.js` or `.css`.
- Client-side recursive directory copy must walk `?json` + `MKCOL` + file `COPY`, because upstream `dufs` WebDAV `COPY` rejects directories (`IsADirectory`).
