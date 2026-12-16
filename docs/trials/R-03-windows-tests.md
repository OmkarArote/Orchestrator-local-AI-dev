# R-03: Run the test suite on Windows

**Trial:** Phase 0 / R-03  
**Branch:** `trial/r03-windows-tests` (PR only → `desktop-v2`; do not merge to `main`)  
**Goal:** Measure how many existing tests pass on native Windows (not WSL), and produce a classified fix list that sizes R-08 / T-02.  
**Status:** CI Windows job **cancelled** after the 6-hour GitHub Actions timeout; failures classified from the partial log. DevOm confirmation still required.

Windows CI is paused by owner decision on 16 Dec 2026 and will resume with P1-04/P1-05 after the Mac app works.

There is **no pass-rate target for this trial**. The trial sets the baseline and the proposed T-02 target for R-08.

---

## 1. How to run

### CI (required)

1. Open the trial PR targeting `desktop-v2`.
2. Confirm the workflow matrix includes `windows-latest` with Node 22 and runs `npm test` (see `.github/workflows/ci.yml`).
3. Open the **tests (windows-latest, node 22)** job log.
4. Record totals below from the Node test reporter summary (`# tests`, `# pass`, `# fail`, `# skipped`, `# cancelled` / incomplete).
5. Paste or link the Actions run URL in §3.

### DevOm laptop confirmation (required — still pending)

On Omkar’s Windows laptop (native Windows, not WSL):

```bat
git fetch origin trial/r03-windows-tests
git checkout trial/r03-windows-tests
node --version
npm test > r03-devom.log 2>&1
```

Expect Node **≥ 22.5**. Then:

1. Confirm whether the log shows `no authorized roots are configured` early (same as CI).
2. If the suite hangs, note wall-clock time and which `# Subtest:` was last printed; Ctrl+C and keep `r03-devom.log`.
3. Paste the final `# tests` / `# pass` / `# fail` / `# cancelled` / `# skipped` lines into §2 (or “incomplete / hung” if there is no summary).
4. Compare to the CI classification in §4; note any extra causes not seen in Actions.

---

## 2. Results summary

| Source | Date (UTC) | Node | Total | Pass | Fail | Skip | Cancelled / incomplete | Pass % |
|---|---|---|---|---|---|---|---|---|
| GitHub Actions `windows-latest` | 2026-12-13 | 22.23.5 | **incomplete** | ≥7 leaf ok (observed) | ≥5 leaf assertion/API failures (observed) | ≥1 suite skip | **job cancelled** after ~6h; ≥24 leaf `cancelledByParent`; no final Node summary | **n/a (did not finish)** |
| DevOm (native Windows) | _pending_ | — | — | — | — | — | — | — |
| Baseline ubuntu CI (same PR) | 2026-12-13 | 22 | 597 | 593 | 0 | 4 | 0 | ~99.3% |
| Baseline macos CI (same PR) | 2026-12-13 | 22 | 601 | 597 | 0 | 4 | 0 | ~99.3% |

**Windows job outcome:** `conclusion=cancelled` (default 6h Actions limit). `npm test` started 06:13:17Z, produced TAP for ~11 top-level suites within ~10s, then **no further log output until cancel at 12:13:05Z**.

**Observed TAP before hang (not a full suite count):**

| Top-level suite | Result |
|---|---|
| M0 basics: HTTP surface… | ok |
| M0 projects: inspect / add / create… | not ok (5 leaf fails) |
| M0 context export / import | not ok (hookFailed → cancelledByParent) |
| M0 context files, bundle, supervised | not ok (hookFailed → cancelledByParent) |
| M1 db.cursorStats | ok |
| M1 Cursor stays approval-only | not ok (hookFailed → cancelledByParent) |
| M0 engines: cursor / escalation… | not ok (hookFailed → cancelledByParent) |
| M0 fixture DB | ok # SKIP fixture backup not present |
| M0 router / memory proposals | not ok (hookFailed → cancelledByParent) |
| M0 memory proposals | not ok (hookFailed → cancelledByParent) |
| M0 sequences | not ok (hookFailed → cancelledByParent) |

Leaf counts in the published log: **7 ok**, **29 not ok** (of which **5** `testCodeFailure`, **24** `cancelledByParent`). Remaining files never reported (concurrency 4; runner hung).

**Trial pass criterion:** met for measurement purposes — the Windows run produced a classified failure list (suite did not complete cleanly; hang is itself a finding).

**Proposed T-02 target (after R-08):** ≥ 95% pass on Windows, every remaining failure listed and justified; 100% on Mac/Linux unchanged.

---

## 3. CI / local log references

| Item | Value |
|---|---|
| PR URL | https://github.com/OmkarArote/Orchestrator-local-AI-dev/pull/4 |
| Actions run | https://github.com/OmkarArote/Orchestrator-local-AI-dev/actions/runs/49075508420 |
| Windows job | https://github.com/OmkarArote/Orchestrator-local-AI-dev/actions/runs/49075508420/job/150958488728 |
| Windows conclusion | `cancelled` (6h timeout) — note: branch CI rollup may still look “green” if cancelled is not treated as failure |
| DevOm notes / path to local log | _fill after laptop run_ |

### Logging checklist (DevOm / re-run)

1. From the PR → Checks → **tests (windows-latest, node 22)** → full log (already used for §2–§4).
2. Prefer the Node summary lines when a run finishes; this CI run had **no** `# tests` footer.
3. Search for `not ok`, `no authorized roots`, `cancelledByParent`, `##[error]The operation was canceled`.
4. On DevOm: `npm test > r03-devom.log 2>&1` and update §2.

---

## 4. Failure classification

One row per root cause (from the Windows CI log).

| Cause ID | Symptom (example test / error) | Root cause | Likely files | Fix size | Notes |
|---|---|---|---|---|---|
| **W-01** | `POST /projects/add|inspect|create -> 403 {"error":"no authorized roots are configured; add one first"}` (M0 projects + beforeEach hooks on many suites) | Default `AUTHORIZED_ROOTS` uses `path.join(HOME,'work').split(':')`. On Windows `D:\…\work` splits into `D` + `\…\work`, so no usable root is seeded | `config.js` | **small** | Confirmed by reproducing the split locally. Primary blocker for almost all project-using tests. P1-05. |
| **W-02** | `refuses unsafe paths…` expected HTTP 400, got 403 | Same empty-roots state: roots check fires before name/path validation | `config.js` (+ test expects once roots work) | **small** (falls out of W-01) | Not a separate product bug once roots parse correctly. |
| **W-03** | Suite hung after ~10s of TAP; GHA cancelled at 6h; no further output | Concurrent `npm test` (`--test-concurrency=4`) left processes stuck — likely Unix process-group kill / `detached` / SIGTERM semantics on Windows so children or servers never exit and `waitFor` never completes | `lib/proc.js`, `test/helpers/harness.js` (`child.kill`) | **medium** | Prevents a full pass/fail inventory. P1-04 first: `taskkill /T /F`, platform PATH/home; consider a Windows job `timeout-minutes` so a hang fails faster than 6h. |
| **W-04** | (not yet observed in log — suite never reached most files) `/bin/sh -c`, `osascript`/`open`, shell fixtures, `npm.cmd` | Still expected once W-01/W-03 are fixed | `lib/runner.js`, `lib/open.js`, fixtures | medium | Keep as backlog; re-measure after W-01 + W-03. |

**Fix-size rubric**

| Tag | Meaning |
|---|---|
| **small fix** | Localized string/path/shell swap; low risk to Unix behaviour |
| **medium** | Cross-cutting helper change with several call sites or fixture updates |
| **design change** | Behaviour contract or API shape must change for Windows (needs explicit decision) |

---

## 5. Known cross-platform suspects (pre-run)

These were identified from reading the code before any Windows run. **Bold** = confirmed or strongly implicated by CI.

| Suspect | Where | Why it breaks on Windows | Likely fix size | R-08 ticket | CI status |
|---|---|---|---|---|---|
| **`ORCH_AUTHORIZED_ROOTS` split on `:`** | `config.js` | Breaks `C:\…` / `D:\…` drive letters | small | P1-05 | **Confirmed (W-01)** |
| **`process.kill(-pid)` / `detached`** | `lib/proc.js` | Negative PID / process groups are Unix; timeout/cancel leaves orphans | medium | P1-04 | **Likely cause of 6h hang (W-03)** |
| PATH joined with `:` + hard-coded Unix dirs | `lib/proc.js` | Wrong delimiter; Homebrew/nvm paths useless | small–medium | P1-04 | Not isolated yet |
| `process.env.HOME` | `lib/proc.js` | Often unset on Windows; prefer `os.homedir()` | small | P1-04 | Harness sets `HOME`; still use `os.homedir()` in product |
| `/bin/sh -c` for install/check | `lib/runner.js` | No `/bin/sh` | medium | P1-05 | Not reached cleanly |
| `/usr/bin/open`, `osascript` | `lib/open.js` | macOS-only | medium | P1-05 | Not reached cleanly |
| Bash entry scripts | `start.sh`, `setup.sh`, … | Not native Windows | medium / later | P1-05 / later | N/A for `npm test` |
| Fixture / test shell scripts | hooks / `#!/bin/sh` in tests | Shebang + chmod differ | medium | P1-05 | Not reached cleanly |
| Stub `aider` / `agent` | `test/fixtures/stub-*.js` | May need `node` / `.cmd` | small–medium | P1-05 | Not isolated |
| `npm` / `git` as `.cmd` | spawns | PATHEXT / no-shell spawn | medium | P1-04/05 | Not isolated |
| Symlinks in harness | `test/helpers/harness.js` | Privilege / junctions | small | P1-05 | Symlink failures are ignored in harness; low priority |

---

## 6. Estimate for R-08

| | |
|---|---|
| Windows pass rate (CI) | **Unknown / incomplete** — job cancelled; early leaf pass rate among reported tests is low because roots are empty |
| Distinct root causes confirmed | **2 blockers** (W-01 roots delimiter, W-03 hang/process kill); more expected after unblock |
| Suggested P1-04 scope | Cross-platform process runner: PATH/`path.delimiter`, `os.homedir()`, tree kill (`taskkill /T /F`), harness stop reliability; optional Windows `timeout-minutes: 30` on the CI job |
| Suggested P1-05 scope | **`path.delimiter` (or equivalent) for `ORCH_AUTHORIZED_ROOTS` first**, then platform shell for install/check, open helper, fixtures/skips |
| Proposed T-02 target | ≥ 95% after R-08; list leftovers; Mac/Linux stay at 0 fail |

**Order suggestion:** fix W-01 (roots) → fix W-03 (kill/hang + shorter Windows CI timeout) → re-run Windows CI → classify remaining into P1-05.

---

## 7. Recommendation

1. Treat R-03 as **measured**: native Windows CI is not green; the suite does not complete; the first hard product bug is **colon-splitting authorized roots**.
2. Do **not** merge this trial PR into `main`; keep it on `desktop-v2` as the measurement branch until Omkar confirms DevOm.
3. Start R-08 with **P1-05 roots delimiter** and **P1-04 process tree kill** before broad fixture work.
4. Omkar: run §1 DevOm steps once and paste totals into §2 so CI vs laptop can be compared.
5. Optional CI hygiene on a follow-up: set `timeout-minutes` on the Windows matrix leg so a hang fails in tens of minutes, not six hours.
