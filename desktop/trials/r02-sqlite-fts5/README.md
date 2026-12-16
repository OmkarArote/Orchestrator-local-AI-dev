# R-02: Electron `node:sqlite` + FTS5 trial harness

Measurement-only harness for Phase 0 trial R-02. Not product code.

## What it checks

In each runtime (plain Node 22, Electron **main**, Electron **utilityProcess**):

1. `SELECT sqlite_version()`
2. `PRAGMA compile_options` (look for `ENABLE_FTS5`)
3. `CREATE VIRTUAL TABLE t USING fts5(x)`
4. Insert rows, `MATCH` with `bm25()` ranking
5. `unicode61` and `porter` tokenizers

## Run

```bash
npm run trial:r02
```

On headless Linux this uses `xvfb-run` when `DISPLAY` is unset. Results land in `results/`:

- `node.json`
- `electron.json`
- `combined.json`

Report: `docs/trials/R-02-electron-sqlite-fts5.md`
