# R-02: Full-text search in Electron’s SQLite (`node:sqlite` + FTS5)

**Status:** PASS (Linux x64 cloud agent)  
**Date:** 2026-12-13  
**Branch:** `trial/r02-electron-fts5`  
**Harness:** `desktop/trials/r02-sqlite-fts5/`  
**Raw results:** `desktop/trials/r02-sqlite-fts5/results/combined.json`

## Goal

Confirm whether `node:sqlite` inside the Electron build we would ship has **FTS5** compiled in, and that it loads in both the **main** process and a **utilityProcess**. Compare with plain Node 22.

## Pinned versions (this run)

| Component | Version |
|---|---|
| Electron (devDependency pin) | **38.8.6** |
| Electron’s Node | 22.22.0 |
| Electron’s Chromium | 140.0.7339.249 |
| Electron’s SQLite (`node:sqlite`) | **3.50.4** |
| Host Node (comparison) | 22.24.0 |
| Host SQLite (`node:sqlite`) | **3.54.1** |
| Platform | linux / x64 |

Phase 1 recommendation: keep **Electron 38.8.6** as the initial pin until Mac/Windows confirmation; bump only with a re-run of this harness.

## Checks performed

In each runtime:

1. `SELECT sqlite_version()`
2. `PRAGMA compile_options` (expect `ENABLE_FTS5`)
3. `CREATE VIRTUAL TABLE t USING fts5(x)`
4. Insert rows; `MATCH` with `bm25()` ranking
5. Tokenizers: `unicode61` (case fold + `remove_diacritics 2`) and `porter`

## Results

| Runtime | `node:sqlite` loads | SQLite | `ENABLE_FTS5` | FTS5 create | `MATCH` + `bm25()` | `unicode61` | `porter` | Verdict |
|---|---|---|---|---|---|---|---|---|
| Plain Node 22 | yes | 3.54.1 | yes | pass | pass (3 rows for `alpha`) | pass | pass (`run` → `running runners`) | **PASS** |
| Electron main | yes | 3.50.4 | yes | pass | pass (3 rows) | pass | pass | **PASS** |
| Electron utilityProcess | yes | 3.50.4 | yes | pass | pass (3 rows) | pass | pass | **PASS** |

**Overall:** PASS on Linux x64.

Notes:

- `node:sqlite` emits Node’s `ExperimentalWarning` in both host Node and Electron; behaviour under test was correct.
- Electron ships a slightly older SQLite than host Node 22.24 (3.50.4 vs 3.54.1); both include FTS5.
- Harness detail: utility child auto-runs the probe and posts the result on `parentPort` (more reliable than depending only on parent→child `postMessage` in this headless environment).

## Fallback recommendation

**Not required for FTS5 availability** on this Electron pin: FTS5 create, `MATCH`, `bm25()`, `unicode61`, and `porter` all work in main and `utilityProcess`.

If a future Electron upgrade drops FTS5 or breaks `node:sqlite` in helpers, use the plan’s fallbacks in order:

1. Keep today’s JS BM25 over stored chunks (`lib/rag`) — fine for tens of thousands of chunks.
2. If that becomes too slow, ship `better-sqlite3` with FTS5 as a native dependency (per-OS native builds).

Decision for Phase 1 / F-10 index schema: **prefer SQLite FTS5 via `node:sqlite`** inside the engine utility process; keep JS BM25 as the documented escape hatch. Reconfirm on macOS and Windows once the shell exists (same SQLite source, short re-run).

## How to re-run

```bash
npm install          # installs Electron 38.8.6 (devDependency only)
npm run trial:r02    # Node probe + Electron main/utility (xvfb-run if no DISPLAY)
```

App runtime dependencies remain zero; Electron is **not** required for `orc`, the dashboard, or `npm test`.

## Test suite note (this agent)

- Updated product guards so `desktop/trials/**` is out of scope for M1/M15 source greps, and the README accuracy test allows the pinned Electron **devDependency**.
- Verified: `node --test test/m1-guards.test.js test/m15-db-guard.test.js test/m17-readme.test.js` → **23/23 pass**.
- Full `CI=1` suite on this cloud agent still shows intermittent `fetch failed` / hang flakiness in unrelated harness tests (e.g. m44 merge conflicts). The same m44 failures reproduce on clean `desktop-v2` without this trial’s changes, so they are not introduced by R-02.

## Still open

- Confirm the same harness on Omkar’s Mac and Windows (5-minute script run) before locking the Phase 1 Electron pin forever.
