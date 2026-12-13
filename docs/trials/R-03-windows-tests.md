# R-03: Run the test suite on Windows

**Trial:** Phase 0 / R-03  
**Branch:** `trial/r03-windows-tests` (PR only → `desktop-v2`; do not merge to `main`)  
**Goal:** Measure how many existing tests pass on native Windows (not WSL), and produce a classified fix list that sizes R-08 / T-02.  
**Status:** Scaffold ready — waiting on GitHub Actions `windows-latest` results and Omkar’s DevOm confirmation.

There is **no pass-rate target for this trial**. The trial sets the baseline and the proposed T-02 target for R-08.

---

## 1. How to run

### CI (required)

1. Open the trial PR targeting `desktop-v2`.
2. Confirm the workflow matrix includes `windows-latest` with Node 22 and runs `npm test` (see `.github/workflows/ci.yml`).
3. Open the **tests (windows-latest, node 22)** job log.
4. Record totals below from the Node test reporter summary (`# tests`, `# pass`, `# fail`, `# skipped`, `# cancelled` / incomplete).
5. Paste or link the Actions run URL in §3.

### DevOm laptop confirmation (required after CI)

On Omkar’s Windows laptop (native Windows, not WSL):

```bat
git fetch origin trial/r03-windows-tests
git checkout trial/r03-windows-tests
node --version
npm test
```

Expect Node **≥ 22.5**. Record the same totals and note any delta vs CI.

---

## 2. Results summary

| Source | Date | Node | Total | Pass | Fail | Skip | Cancelled / incomplete | Pass % |
|---|---|---|---|---|---|---|---|---|
| GitHub Actions `windows-latest` | _pending_ | 22 | — | — | — | — | — | — |
| DevOm (native Windows) | _pending_ | — | — | — | — | — | — | — |
| Baseline (ubuntu/macos CI, unchanged) | — | 22 | _compare to same PR’s ubuntu/macos jobs_ | — | — | — | — | — |

**Trial pass criterion:** the Windows run completes and this document has a classified failure list (or clear instructions if logs were inaccessible).

**Proposed T-02 target (after R-08):** ≥ 95% pass on Windows, every remaining failure listed and justified; 100% on Mac/Linux unchanged.

---

## 3. CI / local log references

| Item | Value |
|---|---|
| PR URL | https://github.com/OmkarArote/Orchestrator-local-AI-dev/pull/4 |
| Actions run URL (windows job) | _fill after CI_ |
| DevOm notes / path to local log | _fill after laptop run_ |

### Logging checklist if automation cannot classify

1. From the PR → Checks → **tests (windows-latest, node 22)** → download or copy the full log.
2. From the log tail, copy the Node test summary lines (`ℹ tests`, `ℹ pass`, `ℹ fail`, `ℹ cancelled`, `ℹ skipped` or equivalent).
3. Search the log for `not ok` / `fail` / assertion stack frames; group by first stack frame under `lib/` or `test/`.
4. Paste counts into §2 and rows into §4; tag each cause using §5.
5. On DevOm, redirect `npm test` output to a file (e.g. `npm test > r03-devom.log 2>&1`) and attach or summarize the same fields.

---

## 4. Failure classification

_Populate after the Windows CI (and ideally DevOm) run. One row per root cause, not per flaky flake._

| Cause ID | Symptom (example test / error) | Root cause | Likely files | Fix size | Notes |
|---|---|---|---|---|---|
| _pending_ | — | — | — | small / medium / design change | — |

**Fix-size rubric**

| Tag | Meaning |
|---|---|
| **small fix** | Localized string/path/shell swap; low risk to Unix behaviour |
| **medium** | Cross-cutting helper change with several call sites or fixture updates |
| **design change** | Behaviour contract or API shape must change for Windows (needs explicit decision) |

---

## 5. Known cross-platform suspects (pre-run)

These were identified from reading the code before any Windows run. Use them as the first grouping keys when classifying CI failures. Map to R-08 tickets P1-04 / P1-05.

| Suspect | Where | Why it breaks on Windows | Likely fix size | R-08 ticket |
|---|---|---|---|---|
| `/bin/sh -c` for install/check | `lib/runner.js` | No `/bin/sh`; install/check commands cannot spawn | medium | P1-05 |
| `process.kill(-pid)` process-group kill | `lib/proc.js` | Negative PID / process groups are Unix; timeout/cancel leaves orphans | medium | P1-04 |
| `detached: true` spawn | `lib/proc.js` | Different session/group semantics on Windows | medium | P1-04 |
| PATH joined with `:` + hard-coded Unix dirs | `lib/proc.js` | Wrong delimiter; Homebrew/nvm paths useless; missing `os.homedir()` folders | small–medium | P1-04 |
| `process.env.HOME` | `lib/proc.js` (PATH prefixes) | Often unset on Windows; prefer `os.homedir()` | small | P1-04 |
| `ORCH_AUTHORIZED_ROOTS` split on `:` | `config.js` | Breaks `C:\…` drive letters | small | P1-05 |
| `/usr/bin/open`, `osascript` | `lib/open.js` | macOS-only launchers; terminal mode uses AppleScript | medium | P1-05 |
| Bash entry scripts | `start.sh`, `setup.sh`, `stop.sh`, `scripts/*.sh` | Not runnable as shell on native Windows without Git Bash/WSL | medium / later doctor | P1-05 / later |
| Fixture / test shell scripts | e.g. hooks and stubs written as `#!/bin/sh` in tests (`m1-safegit`, `m7-import`, `m25-av`, …) | `chmod` + shebang execution fails or differs | medium | P1-05 |
| Stub `aider` / `agent` binaries | `test/fixtures/stub-*.js` (Node shebang) | May need `node` invocation or `.cmd` shims when spawned as bare names | small–medium | P1-05 |
| `npm` / `git` executable names | spawns across engine (`npm`, `git` via `execFile`) | Often `npm.cmd` / PATHEXT; spawning `.cmd` without shell can fail on recent Node | medium | P1-04 / P1-05 |
| Symlinks in harness | `test/helpers/harness.js` (`fs.symlinkSync` for `.nvm`/`.local`) | Creating symlinks may need privilege or junctions | small (skip/junction) | P1-05 |
| Path separators / case | various `split('/')`, guards | Windows paths and case-insensitive FS | medium | P1-05 |
| Default paths under `~/work` | `config.js` | Fine if `os.homedir()` works; still Unix-shaped layout assumptions | small | P1-05 |

---

## 6. Estimate for R-08 (fill after classification)

| | |
|---|---|
| Windows pass rate (CI) | _pending_ |
| Distinct root causes | _pending_ |
| Suggested P1-04 scope | Process runner: PATH delimiter, `os.homedir()`, tree kill (`taskkill /T /F`), Windows CI kept green enough to iterate |
| Suggested P1-05 scope | Platform shell for install/check, roots delimiter, open helper, fixtures/skips |
| Proposed T-02 target | ≥ 95% after R-08; list leftovers |

---

## 7. Recommendation

_To be filled once §2–§4 are complete._ Until then: do not start P1-04/P1-05 product fixes from guesses alone—use the classified table above. Keep ubuntu/macos jobs green on every PR that touches the engine.
