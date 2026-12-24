# hughbert.org

Source for **[hughbert.org](https://hughbert.org)** — a collection of lightweight, browser-based utilities. Every tool runs client-side in the browser with no backend and no tracking; the site is plain static HTML/CSS/JS deployed via GitHub Pages.

## Tools

| Tool | Page | Description |
| --- | --- | --- |
| **Directory** | [`index.html`](index.html) | Landing page linking to all tools. |
| **Numara Calculator** | [`numara.html`](numara.html) | Notepad-style calculator that evaluates expressions as you type, with units, currencies, symbolic algebra, and plotting. Embedded from [numara.io](https://numara.io) (MIT, by Timur Atalay). |
| **Diff & Merge** | [`diff-merge.html`](diff-merge.html) | Side-by-side comparison with semantic diff highlighting, synchronized scrolling, and one-click directional merging. |
| **Wordle Solver** | [`wordle/wordle.html`](wordle/wordle.html) | Computes Shannon information entropy across 4–11 letter word pools, filters candidates from tile feedback, and supports Hard Mode. Entropy calculations run in a Web Worker. |
| **Team Ranking** | [`team-ranking/team-ranking.html`](team-ranking/team-ranking.html) | Ranks teams from match results with path-score (decayed best-path sums) and Massey least-squares MOV ratings, plus an interactive graph view and CSV import/export. |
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
├── team-ranking/
│   ├── team-ranking.html   # Team ranking dashboard
│   ├── team-ranking.css    # Compiled Tailwind output for team-ranking.html
│   ├── tailwind.config.js  # Tailwind config (scans team-ranking.html)
│   ├── tailwind.input.css  # Tailwind input directives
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

Then open <http://localhost:8000>. A local server is recommended over opening files directly, since the Wordle solver loads its word list and Web Worker over HTTP.

## Styling

Most pages share `style.css` and `nav.js`. `team-ranking/team-ranking.html` additionally uses Tailwind utility classes compiled into `team-ranking/team-ranking.css` (config in `team-ranking/tailwind.config.js`, input in `team-ranking/tailwind.input.css`). If you change Tailwind classes in `team-ranking/team-ranking.html`, regenerate `team-ranking.css` from inside the `team-ranking/` folder with the Tailwind CLI:

```sh
cd team-ranking
npx tailwindcss -i tailwind.input.css -o team-ranking.css --minify
```

## External Dependencies

Loaded at runtime from CDNs or third parties:

- **Google Fonts** — Inter and JetBrains Mono (all pages)
- **CodeMirror 5.65.12** (cdnjs) and **diff-match-patch 1.0.5** (unpkg) — diff & merge tool
- **vis-network** (unpkg) — team ranking graph visualization
- **numara.io** — Numara Calculator iframe (MIT)

## Deployment

Pushed to the `main` branch of `ncarda/ncarda.github.io` and served by GitHub Pages at [hughbert.org](https://hughbert.org) (custom domain via `CNAME`).

## License

[GNU General Public License v3.0](LICENSE)
