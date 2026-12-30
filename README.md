# hughbert.org

Source for **[hughbert.org](https://hughbert.org)** — a collection of lightweight, browser-based utilities. Every tool runs client-side in the browser with no backend and no tracking; the site is plain static HTML/CSS/JS deployed via GitHub Pages.

## Tools

| Tool | Page | Description |
| --- | --- | --- |
| **Directory** | [`index.html`](index.html) | Landing page linking to all tools. |
| **Numara Calculator** | [`numara.html`](numara.html) | Notepad-style calculator that evaluates expressions as you type, with units, currencies, symbolic algebra, and plotting. Embedded from [numara.io](https://numara.io) (MIT, by Timur Atalay). |
| **Diff & Merge** | [`diff-merge.html`](diff-merge.html) | Side-by-side comparison with semantic diff highlighting, synchronized scrolling, and one-click directional merging. |
| **Wordle Solver** | [`wordle/wordle.html`](wordle/wordle.html) | Computes Shannon information entropy across 4–11 letter word pools, filters candidates from tile feedback, and supports Hard Mode. Entropy calculations run in a Web Worker. |
| **Team Ranking** | [`team-ranking/team-ranking.html`](team-ranking/team-ranking.html) | Ranks teams from match results with path-score (decayed best-path sums) and Massey least-squares MOV ratings, plus an interactive graph view, a cumulative ranking-history bump chart (weekly/daily snapshots computed in a Web Worker), and CSV import/export. |
| **Population History Map** | [`pop-history/index.html`](pop-history/index.html) | Interactive 1790–2020 U.S. census map with wheel/pinch zoom and drag pan: historical state and territory borders, population/density choropleth, major cities, Census mean center trail, tooltips with sparklines, and a draggable East/West split explorer. |
| **Loan Calculator** | [`loan.html`](loan.html) | Loan amortization calculator: principal, rate, term, and payment with a monthly schedule, extra-payment savings, and import support. |
| **Car Loan Calculator** | [`auto.html`](auto.html) | Auto loan solver accounting for total due, cash down, trade-in value, rate, and term, with a full amortization breakdown. |

## Project Structure

```
.
├── index.html              # Tool directory / landing page
├── loan.html               # Loan amortization calculator
├── auto.html               # Car loan calculator
├── diff-merge.html         # Diff & merge tool
├── numara.html             # Numara embed wrapper
├── pop-history/
│   ├── index.html          # Historical population map UI
│   ├── pop-history.css     # Map, controls, tooltip and timeline styles
│   ├── pop-history.js      # Map rendering, zoom/pan, and interactions
│   ├── DATA_GUIDE.md       # Data schemas, sources and replacement guide
│   ├── data/               # Local static data (TopoJSON + JSON, 1790–2020)
│   └── vendor/             # Locally vendored d3-array, d3-geo, topojson-client
├── team-ranking/
│   ├── team-ranking.html   # Team ranking dashboard
│   ├── ranking.js          # Pure rating / CSV / decay engine (DOM-free)
│   ├── rank-history-worker.js # Cumulative rank-history snapshots (Web Worker)
│   ├── team-ranking.js     # UI controller and SVG matchup graph
│   ├── team-ranking.css    # Page styles built on shared tokens
│   ├── fa-solid.css        # Font Awesome solid font-face
│   ├── fa-solid-900.woff2  # Font Awesome solid webfont
│   └── favicon.ico
├── wordle/
│   ├── wordle.html         # Wordle solver UI
│   ├── solver.js           # Solver logic
│   ├── wordle-worker.js    # Entropy / pattern compute kernel (Web Worker)
│   └── wordl.txt           # Word list (~154k words)
├── style.css               # Shared site styling
├── nav.js                  # Shared navigation dropdown behavior
├── favicon.ico, icons8-loan-48.png
├── CNAME                   # Custom domain: hughbert.org
├── sitemap.xml             # Sitemap for search engines
├── robots.txt              # Crawler rules + sitemap reference
├── llms.txt                # Concise AI-oriented site summary
└── llms-full.txt           # Extended AI-oriented site reference
```

## Running Locally

No build step is required. Serve the repo root with any static file server:

```sh
python -m http.server 8000
```

Then open <http://localhost:8000>. A local server is recommended over opening files directly, since the Wordle solver loads its word list and Web Worker over HTTP and the Population History Map fetches its local JSON/TopoJSON data.

## Styling

All pages share `style.css` and `nav.js`. Team Ranking adds its page-specific styles in `team-ranking/team-ranking.css`, built on the same CSS custom properties; the Population History Map uses `pop-history/pop-history.css`. `style.css` also defines optional light-theme token overrides under `html[data-theme="light"]`. There is no CSS build step.

## External Dependencies

Loaded at runtime from CDNs or third parties:

- **Google Fonts** — Inter and JetBrains Mono (all pages)
- **CodeMirror 5.65.12** (cdnjs) and **diff-match-patch 1.0.5** (unpkg) — diff & merge tool
- **numara.io** — Numara Calculator iframe (MIT)
- **d3-array 3.2.4**, **d3-geo 3.1.1**, **topojson-client 3.1.0** — vendored locally in `pop-history/vendor/` (no runtime CDN request)

## Deployment

Pushed to the `main` branch of `ncarda/ncarda.github.io` and served by GitHub Pages at [hughbert.org](https://hughbert.org) (custom domain via `CNAME`).

## License

[GNU General Public License v3.0](LICENSE). Bundled population-map data has separate provenance and terms documented in [`pop-history/DATA_GUIDE.md`](pop-history/DATA_GUIDE.md).
