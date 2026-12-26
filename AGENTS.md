# AGENTS.md

Static site for hughbert.org (GitHub Pages, `main` branch, custom domain via `CNAME`). Plain HTML/CSS/JS, no backend, no bundler, no runtime dependencies beyond CDN scripts. All tool logic runs client-side; never add tracking, cookies, or server calls.

## Commands

No install, build, lint, or test suite exists. Verify changes manually in a browser.

```sh
python -m http.server 8000    # serve from the repo root; open http://localhost:8000
```

Serve from the repo root, not a subfolder: `wordle/solver.js` fetches `/wordle/wordl.txt` (absolute path) and spawns a Web Worker, so `file://` and subfolder servers break the Wordle solver.

Only compiled artifact — after changing Tailwind classes in `team-ranking/team-ranking.html`:

```sh
cd team-ranking && npx tailwindcss@3 -i tailwind.input.css -o team-ranking.css --minify
```

(Tailwind v3 config style; `@3` avoids the v4 CLI. Commit the regenerated `team-ranking.css`.)

## Layout

- `index.html` — tool directory; `style.css` (shared theme, CSS vars, site header) and `nav.js` (dropdown nav) are shared by every page.
- Root tool pages: `loan.html`, `auto.html`, `diff-merge.html`, `numara.html` (iframe wrapper for numara.io). Each is a single self-contained file: markup + inline `<script>`, linking `style.css` and `nav.js` with relative paths.
- `wordle/` — `wordle.html` (UI), `solver.js` (`WordleSolver` IIFE, global), `wordle-worker.js` (entropy kernel in a Web Worker pool), `wordl.txt` (~154k-word dictionary; large, never edit casually). Uses `../style.css` and `../nav.js`.
- `team-ranking/` — `team-ranking.html` (self-contained, large inline scripts), Tailwind output `team-ranking.css`, `tailwind.config.js`/`tailwind.input.css`, Font Awesome font files.
- Metadata: `README.md` (tool table + structure), `llms.txt`, `llms-full.txt`, `sitemap.xml`, `robots.txt`, `CNAME`.

Adding a tool: new self-contained HTML page, copy the `.site-header` markup and `<link>`/`<script>` tags from a sibling page, then update `index.html` card, `README.md`, `llms.txt`, `llms-full.txt`, and `sitemap.xml`.

## Conventions

- Match the existing page template: dark theme using `style.css` CSS variables (`--bg`, `--surface`, `--text`, `--primary`, etc.), Inter/JetBrains Mono from Google Fonts, shared `.site-header` with `nav.js`. Do not add per-page `<style>` that redefines shared tokens.
- External libs come from CDNs pinned to exact versions (CodeMirror 5.65.12 on cdnjs, diff-match-patch 1.0.5 and vis-network on unpkg). Don't add new dependencies; prefer stdlib browser APIs.
- JS: modern syntax (`const`/`let`, `async`/`await`), per-page IIFE or module-scoped globals (top-level `const WordleSolver = (() => {...})()`), no framework, no build step. Escape user-supplied text before inserting HTML, and keep untrusted input out of `innerHTML` where text nodes work.
- No state persistence layer exists today; if you add `localStorage`, namespace keys per tool and tolerate malformed stored data.
- License: GPLv3 (`LICENSE`).
