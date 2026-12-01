# Nutsight

Local, post-session poker study lab: hand-history import & replay, range charts, equity, push/fold Nash, ICM and HUD stats.

> Review tool only — not for real-time assistance during play.

Design doc (Chinese): [docs/design.md](docs/design.md) · Importing book charts with AI: [docs/import-formats](docs/import-formats/README.md)

## Commands

```bash
npm install
npm run dev        # web app (Vite)
npm test           # unit tests (Vitest)
npm run bench      # hand evaluator benchmark
npm run gen:schemas # regenerate docs/import-formats JSON Schema
npm run gen:preflop # regenerate the 169x169 preflop equity matrix (~3-4 min)
npm run typecheck
npm run lint
npm run build
```

## Layout

- `packages/core` — pure TypeScript engine (cards, evaluator, ranges, …)
- `apps/web` — React UI
