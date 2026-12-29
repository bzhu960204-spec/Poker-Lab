# Nutsight

Local, post-session poker study lab: hand-history import & replay, range charts, equity, push/fold Nash, ICM and HUD stats.

> Review tool only — not for real-time assistance during play.

Design doc (Chinese): [docs/design.md](docs/design.md) · Importing book charts with AI: [docs/import-formats](docs/import-formats/README.md)

## Commands

```bash
npm install
npm run dev        # web app (Vite) + local API server (SQLite), hot reload
npm start          # serve the production build + API (run `npm run build` first)
npm test           # unit tests (Vitest)
npm run bench      # hand evaluator benchmark
npm run gen:schemas # regenerate docs/import-formats JSON Schema
npm run gen:preflop # regenerate the 169x169 preflop equity matrix (~3-4 min)
npm run typecheck
npm run lint
npm run build
```

Requires Node.js 22.13+ (uses the built-in `node:sqlite`).

## Hand-history formats

| Format | Files | Notes |
| --- | --- | --- |
| PokerStars / GGPoker text | `.txt` | No-Limit Hold'em, cash and tournaments; client language must be English |
| Open Hand History | `.ohh`, `.json` | Also the export format |
| Poker Hand History (PHH) | `.phh` (one hand), `.phhs` (many) | Hold'em only (`NT`/`FT`); no hero. Free datasets: [uoftcprg/phh-dataset](https://github.com/uoftcprg/phh-dataset) |

Details (conversion rules, edge cases): [docs/design.md §6.1](docs/design.md).

## Studying

- **Matches** group hands by tournament, event or session; rename, merge, split and annotate them.
- **Player point of view**: Stats and Hands can show any player as the hero (e.g. Pluribus in a PHH dataset).
- **Train as a player** in the replayer: it stops before each of that player's decisions, you guess, then it shows what they did. Results and misses to retry are listed on the match page.
- **Range Trainer** (`/drill`): random spots and hands from your range charts, graded by chart frequency; missed hands come back more often.
- **Compare charts** on the Ranges page (difference heat map).

## Data

Hands, range charts, matches, training answers and import logs live in one SQLite file, **`~/Nutsight/nutsight.db`**
(`C:\Users\<you>\Nutsight\nutsight.db`), independent of the browser. Set `NUTSIGHT_DATA_DIR`
to use another folder. The server listens on 127.0.0.1 only and refuses requests from other
web pages; nothing leaves the machine.

- Snapshots (full copies of the database) are written to `~/Nutsight/backups/` once a day while
  the app runs (last 10 kept), before a "replace" restore or a schema upgrade, and before
  deleting a match, 20+ hands or all hands (last 20 of those kept).
- **Import → Database** shows the file location and offers a JSON backup download, restore
  (merge or replace) and "Snapshot now".
- Libraries from earlier versions, kept in the browser's IndexedDB, are moved into the
  database automatically the first time the app is opened on the same URL; the browser copy
  is kept until you delete it there.

## Windows launch scripts

Double-click or run from the repo root (they run `npm install` first if `node_modules` is missing):

| Script | What it does |
| --- | --- |
| `start-dev.cmd` | Vite dev server with hot reload on http://localhost:5199 (API on port 6199), opens the browser |
| `stop-dev.cmd` | Stops what `start-dev` started |
| `build-prod.cmd` | Type-check + production build into `apps/web/dist` |
| `start-prod.cmd` | Serves the build and the API from one Node process on http://localhost:5199 (builds first if missing) |
| `stop-prod.cmd` | Stops what `start-prod` started |

Options: `-Port <n>`, `-StopExisting`, `-NoBrowser`; `start-prod` also takes `-Rebuild`.
Dev and prod use the same database file. Both default to port 5199, so run one at a time.

## Layout

- `packages/core` — pure TypeScript engine (cards, evaluator, ranges, …)
- `apps/server` — local API server: SQLite library, backups/snapshots, serves the production build
- `apps/web` — React UI
