# R-01: Embedding speed benchmark (run guide)

**Trial:** Phase 0 · R-01  
**Where it counts:** Omkar’s 16 GB M4 Mac (laptop numbers only). A Linux cloud agent may prepare this harness; its embed timings do not count.  
**Harness:** `scripts/trials/r01-embed-bench.js`  
**Branch:** `trial/r01-embed-bench` (targets `desktop-v2`; do not merge to `main`)

## Goal

Measure local embedding speed so Phase 3 indexing (F-10 / R-13) can promise realistic times.

| Measure | How the harness does it |
|---|---|
| Chunking throughput | Today’s `lib/rag/chunk.js` over each corpus |
| Embed throughput | `lib/ollama.embed` → Ollama `/api/embed` with `nomic-embed-text`, batches **8 / 32 / 64**, chunks capped ~**1,500 tokens** (~3.45 chars/token) |
| Cold vs warm | First batch wall time vs remaining batches |
| Peak RSS | `process.memoryUsage().rss` sampled during work |
| UI-stall check | 50 ms event-loop probe; flag if lag **> 200 ms** while embedding |
| Keyword baseline | BM25 tokenize + inverted postings build (`lib/rag/bm25.js`) |
| Corpora | **small** = this repo; **mid** = `--mid-root` or synthetic ~3k files; **large** = synthetic ~20k files |

### Proposed thresholds (from the Phase 0 plan)

| Result | Criterion |
|---|---|
| **Pass** | Warm ≥ **20 chunks/s** on M4 16 GB; 5k-file project embeddings ≤ 30 min background; keyword index ≤ 60 s for 5k files; stalls ≤ 200 ms |
| **Partial** | 5–20 chunks/s → lazy/low-priority embeddings; keyword+symbol primary |
| **Fail** | < 5 chunks/s or machine unusable → keyword+symbol default; embeddings opt-in |

## Prerequisites (Mac)

1. Node **22+** (`node -v`).
2. Ollama running locally.
3. **`nomic-embed-text` already installed.** This harness **never** auto-pulls.

Check:

```bash
ollama list | grep nomic-embed-text
```

If missing, and you approve ~274 MB download:

```bash
ollama pull nomic-embed-text
```

Then re-run the bench. If the model is missing, the script prints these instructions and exits with code **2** (no pull).

## Commands

From the repo root on branch `trial/r01-embed-bench`:

```bash
# Smoke (no real embed): chunking + keyword + missing-model guard
node scripts/trials/r01-embed-bench.js --smoke

# Full Mac run (model required)
node scripts/trials/r01-embed-bench.js --corpus all --mid-root /path/to/mid-size-node-project

# This repo only
node scripts/trials/r01-embed-bench.js --corpus small

# Chunk + keyword only (no embed)
node scripts/trials/r01-embed-bench.js --corpus small --skip-embed
```

Optional flags: `--out-dir DIR` (default `docs/trials/r01-out`), `--batch 8,32,64`, `--model nomic-embed-text`, `--max-files N`, `--max-chunks N`.

Outputs (gitignored under `r01-out/`):

- `r01-results-<timestamp>.csv`
- `r01-summary-<timestamp>.md` (machine JSON + markdown table + auto recommendation)

Paste the summary table into the **Results** section below after the Mac run.

## Results (fill on Mac)

**Machine:** _(e.g. MacBook … M4, 16 GB, macOS …)_  
**Date:**  
**Ollama / model:** `nomic-embed-text` _(tag/digest if useful)_  
**CSV path:**  

| phase | corpus | batch | files | chunks | ms | chunks/s | warm chunks/s | cold batch ms | peak RSS | max stall ms |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | |

**Recommendation:** _(pass / partial / fail + batch size to prefer)_  

**Notes:** _(chat model loaded at the same time? fans/thermals? anything that made the laptop feel unusable?)_

## Safety / design notes

- Talks to Ollama **only** through `lib/ollama.js` (listModels + embed). No `pull` call path.
- No new runtime npm dependencies.
- Synthetic mid/large trees are written under the OS temp dir and left for inspection (script does not recursive-delete; m1 guards).
- Existing tests, `orc`, and the web dashboard are untouched.
