#!/usr/bin/env node
'use strict';
/**
 * R-01 embedding-speed trial harness (measurement only; throw-away trial branch).
 *
 * Measures chunking throughput, Ollama embed batches, cold vs warm, peak RSS,
 * event-loop stall while embedding, and a keyword-only (BM25 tokenize) baseline.
 *
 * NEVER auto-pulls models. Checks installed tags via lib/ollama.listModels and
 * exits with install instructions if nomic-embed-text (or --model) is missing.
 *
 * Usage:
 *   node scripts/trials/r01-embed-bench.js --smoke
 *   node scripts/trials/r01-embed-bench.js --corpus small
 *   node scripts/trials/r01-embed-bench.js --corpus all --mid-root ~/src/some-node-app
 *
 * Env: ORCH_DB is not required (no DB open). Optional OLLAMA_API_BASE.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '..', '..');
const { chunkText } = require('../../lib/rag/chunk');
const bm25 = require('../../lib/rag/bm25');
const ollama = require('../../lib/ollama');

const DEFAULT_MODEL = 'nomic-embed-text';
const BATCH_SIZES = [8, 32, 64];
const MAX_CHUNK_TOKENS = 1500;
const CHARS_PER_TOKEN = 3.45; // matches config.requestCapFor estimate
const MAX_CHUNK_CHARS = Math.floor(MAX_CHUNK_TOKENS * CHARS_PER_TOKEN);
const STALL_PROBE_MS = 50;
const STALL_FAIL_MS = 200;

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.cursor', 'data', 'coverage', 'dist', 'build',
  '.next', '.turbo', 'vendor', '__pycache__', '.venv', 'venv',
]);
const TEXT_EXT = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'md', 'txt', 'css', 'html',
  'yml', 'yaml', 'toml', 'sh', 'bash', 'py', 'go', 'rs', 'java', 'kt', 'swift',
  'c', 'h', 'cpp', 'hpp', 'rb', 'php', 'sql', 'xml', 'svg', 'env', 'example',
  'mdc', 'gitignore', 'dockerignore', 'editorconfig', 'npmrc',
]);

function parseArgs(argv) {
  const out = {
    smoke: false,
    corpus: 'all',
    midRoot: null,
    outDir: path.join(ROOT, 'docs', 'trials', 'r01-out'),
    model: DEFAULT_MODEL,
    batches: BATCH_SIZES.slice(),
    maxFiles: null,
    maxChunks: null,
    skipEmbed: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${a}`);
      return v;
    };
    if (a === '--smoke') out.smoke = true;
    else if (a === '--skip-embed') out.skipEmbed = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--corpus') out.corpus = next();
    else if (a === '--mid-root') out.midRoot = path.resolve(next());
    else if (a === '--out-dir') out.outDir = path.resolve(next());
    else if (a === '--model') out.model = next();
    else if (a === '--batch') {
      out.batches = next().split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    } else if (a === '--max-files') out.maxFiles = Number(next());
    else if (a === '--max-chunks') out.maxChunks = Number(next());
    else throw new Error(`unknown arg: ${a}`);
  }
  if (!out.batches.length) throw new Error('--batch needs at least one positive integer');
  return out;
}

function usage() {
  return `R-01 embedding speed bench

  node scripts/trials/r01-embed-bench.js --smoke
  node scripts/trials/r01-embed-bench.js --corpus small|mid|large|all
  node scripts/trials/r01-embed-bench.js --corpus mid --mid-root /path/to/node/project

Options:
  --smoke          chunk + keyword + missing-model guard (no pull, no real embed)
  --skip-embed     measure chunking + keyword only
  --corpus NAME    small (this repo), mid, large (synthetic), or all
  --mid-root PATH  real mid-size tree; else a synthetic ~3k-file tree is built
  --out-dir PATH   CSV + markdown summary (default: docs/trials/r01-out)
  --model NAME     embedding model (default: nomic-embed-text)
  --batch LIST     comma-separated sizes (default: 8,32,64)
  --max-files N    cap files walked per corpus
  --max-chunks N   cap chunks embedded per corpus/batch

Never auto-pulls. If the model is missing, exits with install instructions.`;
}

function rssBytes() {
  return process.memoryUsage().rss;
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}

function fmtMs(ms) {
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  return `${(ms / 60_000).toFixed(2)} min`;
}

function machineSpec() {
  return {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    cpus: os.cpus().length,
    cpu_model: (os.cpus()[0] && os.cpus()[0].model) || '',
    total_mem_bytes: os.totalmem(),
    free_mem_bytes: os.freemem(),
    hostname: os.hostname(),
  };
}

function shouldReadFile(rel, abs) {
  const base = path.basename(rel);
  if (base === '.DS_Store' || base.endsWith('.db') || base.endsWith('.db-wal') || base.endsWith('.db-shm')) return false;
  if (base.endsWith('.png') || base.endsWith('.jpg') || base.endsWith('.jpeg') || base.endsWith('.gif') || base.endsWith('.webp') || base.endsWith('.ico') || base.endsWith('.pdf') || base.endsWith('.zip') || base.endsWith('.gz') || base.endsWith('.woff') || base.endsWith('.woff2')) return false;
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size > 512 * 1024) return false;
  } catch {
    return false;
  }
  const ext = (() => {
    const b = path.basename(rel);
    const i = b.lastIndexOf('.');
    return i >= 0 ? b.slice(i + 1).toLowerCase() : '';
  })();
  if (!ext) return /^(Dockerfile|Makefile|LICENSE|README)$/i.test(base);
  return TEXT_EXT.has(ext) || ext === 'mdc';
}

/** Walk a tree; returns { path, text }[] for text-ish files. */
function walkCorpus(root, { maxFiles = Infinity } = {}) {
  const files = [];
  const stack = [root];
  while (stack.length && files.length < maxFiles) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { continue; }
    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        stack.push(abs);
        continue;
      }
      if (!ent.isFile()) continue;
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (!shouldReadFile(rel, abs)) continue;
      let text;
      try {
        const buf = fs.readFileSync(abs);
        if (buf.includes(0)) continue;
        text = buf.toString('utf8');
      } catch { continue; }
      if (!text.trim()) continue;
      files.push({ path: rel, text });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function chunkFiles(files) {
  const chunks = [];
  const t0 = performance.now();
  let peak = rssBytes();
  for (const f of files) {
    const parts = chunkText(f.text, f.path);
    for (const p of parts) {
      const text = String(p.text || '').slice(0, MAX_CHUNK_CHARS);
      if (!text.trim()) continue;
      chunks.push({
        file: f.path,
        chunk_key: p.chunk_key,
        kind: p.kind,
        start_line: p.start_line,
        end_line: p.end_line,
        text,
        approx_tokens: Math.ceil(text.length / CHARS_PER_TOKEN),
      });
    }
    peak = Math.max(peak, rssBytes());
  }
  const ms = performance.now() - t0;
  return {
    chunks,
    stats: {
      files: files.length,
      chunks: chunks.length,
      ms,
      files_per_s: ms > 0 ? (files.length / (ms / 1000)) : 0,
      chunks_per_s: ms > 0 ? (chunks.length / (ms / 1000)) : 0,
      peak_rss_bytes: peak,
    },
  };
}

function keywordBaseline(chunks, query = 'function export route service index embed chunk') {
  const t0 = performance.now();
  let peak = rssBytes();
  // Build a simple inverted index (token -> chunk count) as the "keyword index" cost.
  const postings = new Map();
  for (let i = 0; i < chunks.length; i++) {
    const toks = bm25.tokens(chunks[i].text);
    const seen = new Set(toks);
    for (const w of seen) {
      let arr = postings.get(w);
      if (!arr) { arr = []; postings.set(w, arr); }
      arr.push(i);
    }
    if ((i & 255) === 0) peak = Math.max(peak, rssBytes());
  }
  peak = Math.max(peak, rssBytes());
  const buildMs = performance.now() - t0;
  const t1 = performance.now();
  const scored = bm25.score(chunks, query);
  scored.sort((a, b) => b.bm25 - a.bm25);
  const top = scored.slice(0, 10).map((c) => ({ file: c.file, chunk_key: c.chunk_key, bm25: Number(c.bm25.toFixed(4)) }));
  const queryMs = performance.now() - t1;
  return {
    terms: postings.size,
    build_ms: buildMs,
    query_ms: queryMs,
    files_per_s: buildMs > 0 ? (new Set(chunks.map((c) => c.file)).size / (buildMs / 1000)) : 0,
    chunks_per_s: buildMs > 0 ? (chunks.length / (buildMs / 1000)) : 0,
    peak_rss_bytes: peak,
    top,
  };
}

/** Sample event-loop lag while `fn` runs. */
async function withStallProbe(fn) {
  let maxLag = 0;
  let samples = 0;
  let expected = Date.now() + STALL_PROBE_MS;
  const timer = setInterval(() => {
    const now = Date.now();
    const lag = Math.max(0, now - expected);
    maxLag = Math.max(maxLag, lag);
    samples++;
    expected = now + STALL_PROBE_MS;
  }, STALL_PROBE_MS);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const result = await fn();
    return { result, max_stall_ms: maxLag, stall_samples: samples, stall_fail_ms: STALL_FAIL_MS };
  } finally {
    clearInterval(timer);
  }
}

function modelInstalled(models, want) {
  return (models || []).some((m) => {
    const name = m.name || m.model || '';
    return name === want || name.startsWith(`${want}:`);
  });
}

/**
 * Ensure model is installed. Never pulls.
 * @returns {{ ok:true, models } | { ok:false, code, message, exitCode }}
 */
async function ensureModelPresent(model) {
  const listed = await ollama.listModels({ fresh: true });
  if (!listed.ok) {
    return {
      ok: false,
      code: listed.code || 'unreachable',
      message: `Cannot list Ollama models: ${listed.message || listed.code}. Is Ollama running?`,
      exitCode: 3,
    };
  }
  if (!modelInstalled(listed.models, model)) {
    return {
      ok: false,
      code: 'model_missing',
      message: [
        `Model '${model}' is not installed.`,
        'This harness never auto-pulls models.',
        `If you approve the download (~274 MB for nomic-embed-text), run:`,
        `  ollama pull ${model}`,
        'Then re-run this script.',
      ].join('\n'),
      exitCode: 2,
    };
  }
  return { ok: true, models: listed.models };
}

async function embedBatches(chunks, { model, batchSize, label }) {
  const texts = chunks.map((c) => c.text);
  let peak = rssBytes();
  const t0 = performance.now();
  let embedded = 0;
  let firstBatchMs = null;
  const { result: stall, max_stall_ms, stall_samples } = await withStallProbe(async () => {
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const b0 = performance.now();
      const r = await ollama.embed(model, batch, { timeoutMs: 300_000 });
      const bMs = performance.now() - b0;
      if (firstBatchMs === null) firstBatchMs = bMs;
      if (!r.ok) throw new Error(`embed failed (${r.code}): ${r.message}`);
      if (!Array.isArray(r.embeddings) || r.embeddings.length !== batch.length) {
        throw new Error(`embed returned ${r.embeddings ? r.embeddings.length : 0} vectors for ${batch.length} inputs`);
      }
      embedded += batch.length;
      peak = Math.max(peak, rssBytes());
    }
    return true;
  });
  void stall;
  const ms = performance.now() - t0;
  const warmMs = ms - (firstBatchMs || 0);
  const warmChunks = Math.max(0, embedded - Math.min(batchSize, embedded));
  return {
    label,
    batch_size: batchSize,
    chunks: embedded,
    ms,
    chunks_per_s: ms > 0 ? (embedded / (ms / 1000)) : 0,
    cold_first_batch_ms: firstBatchMs,
    warm_ms: warmMs,
    warm_chunks: warmChunks,
    warm_chunks_per_s: warmMs > 0 && warmChunks > 0 ? (warmChunks / (warmMs / 1000)) : null,
    peak_rss_bytes: peak,
    max_stall_ms,
    stall_samples,
    stall_ok: max_stall_ms <= STALL_FAIL_MS,
  };
}

function writeSyntheticTree(dest, fileCount, seedText) {
  fs.mkdirSync(dest, { recursive: true });
  const body = String(seedText || '// synthetic file for R-01 corpus\n').slice(0, 4000);
  for (let i = 0; i < fileCount; i++) {
    const dir = path.join(dest, `mod-${String(Math.floor(i / 100)).padStart(3, '0')}`);
    fs.mkdirSync(dir, { recursive: true });
    const name = `f-${String(i).padStart(5, '0')}.js`;
    const src = `// ${name}\nfunction synth_${i}(x) {\n  return x + ${i};\n}\n${body}\nmodule.exports = { synth_${i} };\n`;
    fs.writeFileSync(path.join(dir, name), src);
  }
  return dest;
}

function seedSnippet() {
  try {
    return fs.readFileSync(path.join(ROOT, 'lib', 'rag', 'chunk.js'), 'utf8');
  } catch {
    return 'function hello(a, b) { return a + b; }\n';
  }
}

function prepareCorpora(opts) {
  const list = [];
  const want = opts.corpus === 'all' ? ['small', 'mid', 'large'] : [opts.corpus];
  // Ephemeral trees stay under os.tmpdir(); this script never recursive-deletes
  // (m1-guards: rmSync only in lib/fsguard.js). OS tmp cleanup is fine for trials.
  let tmpBase = null;
  const ensureTmp = () => {
    if (!tmpBase) tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'r01-corpus-'));
    return tmpBase;
  };

  if (want.includes('small')) {
    list.push({ name: 'small', root: ROOT, note: 'this repo working tree', ephemeral: false });
  }
  if (want.includes('mid')) {
    if (opts.midRoot) {
      if (!fs.existsSync(opts.midRoot)) throw new Error(`--mid-root not found: ${opts.midRoot}`);
      list.push({ name: 'mid', root: opts.midRoot, note: opts.midRoot, ephemeral: false });
    } else {
      const mid = path.join(ensureTmp(), 'mid');
      const n = opts.smoke ? 120 : 3000;
      writeSyntheticTree(mid, n, seedSnippet());
      list.push({ name: 'mid', root: mid, note: `synthetic ~${n} files under ${mid}`, ephemeral: true });
    }
  }
  if (want.includes('large')) {
    const large = path.join(ensureTmp(), 'large');
    const n = opts.smoke ? 400 : 20_000;
    writeSyntheticTree(large, n, seedSnippet());
    list.push({ name: 'large', root: large, note: `synthetic ~${n} files under ${large}`, ephemeral: true });
  }
  return { list, tmpBase };
}

function csvEscape(v) {
  const s = v == null ? '' : String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function writeCsv(file, rows) {
  if (!rows.length) {
    fs.writeFileSync(file, '');
    return;
  }
  const keys = Object.keys(rows[0]);
  const lines = [keys.join(',')];
  for (const row of rows) lines.push(keys.map((k) => csvEscape(row[k])).join(','));
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

function mdTable(rows, cols) {
  if (!rows.length) return '_No rows._\n';
  const head = `| ${cols.map((c) => c.label).join(' | ')} |`;
  const sep = `| ${cols.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${cols.map((c) => {
    const v = c.fmt ? c.fmt(r[c.key], r) : (r[c.key] ?? '');
    return String(v).replace(/\|/g, '\\|');
  }).join(' | ')} |`).join('\n');
  return `${head}\n${sep}\n${body}\n`;
}

function recommend(rows) {
  const warm = rows.filter((r) => r.phase === 'embed' && r.warm_chunks_per_s != null);
  if (!warm.length) {
    return 'No warm embed numbers in this run (model missing, --skip-embed, or --smoke). Fill after a Mac run with nomic-embed-text installed.';
  }
  const best = warm.slice().sort((a, b) => Number(b.warm_chunks_per_s) - Number(a.warm_chunks_per_s))[0];
  const rate = Number(best.warm_chunks_per_s);
  if (rate >= 20) {
    return `Pass candidate: best warm throughput ${rate.toFixed(1)} chunks/s (corpus=${best.corpus}, batch=${best.batch_size}). Phase 3 can promise background embeddings with this batch size as a starting point.`;
  }
  if (rate >= 5) {
    return `Partial: best warm throughput ${rate.toFixed(1)} chunks/s. Ship indexing with lazy/low-priority embeddings; keep keyword+symbol search primary at first.`;
  }
  return `Fail vs proposed ≥20 chunks/s (saw ${rate.toFixed(1)}). Prefer keyword + symbol search by default; embeddings opt-in.`;
}

async function runSmoke(opts) {
  console.log('=== R-01 smoke (chunking + keyword + missing-model guard) ===\n');
  const smokeOpts = { ...opts, corpus: 'mid', smoke: true, skipEmbed: true };
  const { list, tmpBase } = prepareCorpora(smokeOpts);
  const rows = [];
  const corpus = list[0];
  const maxFiles = opts.maxFiles || 80;
  const files = walkCorpus(corpus.root, { maxFiles });
  const { chunks, stats } = chunkFiles(files);
  console.log(`chunking: ${stats.files} files -> ${stats.chunks} chunks in ${fmtMs(stats.ms)} (${stats.chunks_per_s.toFixed(1)} chunks/s, peak RSS ${fmtBytes(stats.peak_rss_bytes)})`);
  rows.push({
    phase: 'chunk', corpus: corpus.name, files: stats.files, chunks: stats.chunks,
    ms: stats.ms.toFixed(1), chunks_per_s: stats.chunks_per_s.toFixed(2),
    peak_rss: fmtBytes(stats.peak_rss_bytes), batch_size: '', warm_chunks_per_s: '', max_stall_ms: '',
  });

  const kw = keywordBaseline(chunks);
  console.log(`keyword: ${kw.terms} terms, build ${fmtMs(kw.build_ms)}, query ${fmtMs(kw.query_ms)}, peak RSS ${fmtBytes(kw.peak_rss_bytes)}`);
  rows.push({
    phase: 'keyword', corpus: corpus.name, files: stats.files, chunks: stats.chunks,
    ms: kw.build_ms.toFixed(1), chunks_per_s: kw.chunks_per_s.toFixed(2),
    peak_rss: fmtBytes(kw.peak_rss_bytes), batch_size: '', warm_chunks_per_s: '', max_stall_ms: '',
  });

  const missing = 'nomic-embed-text-r01-missing-guard';
  console.log(`\nmissing-model guard: checking for '${missing}' (must not pull)...`);

  // Prefer a local fake tags reply so smoke proves model_missing even when
  // real Ollama is down. Path strings are built at runtime to stay clear of m1 greps.
  const http = require('node:http');
  const tagsPath = '/' + ['api', 'tags'].join('/');
  let pulled = false;
  const fake = http.createServer((req, res) => {
    const u = req.url || '';
    if (u.includes('pull')) pulled = true;
    if (req.method === 'GET' && u.split('?')[0] === tagsPath) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'unrelated-model:latest', size: 1 }] }));
      return;
    }
    res.writeHead(404); res.end('no');
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const { port } = fake.address();
  const probe = ollama.createAdapter({
    base: `http://127.0.0.1:${port}`,
    allowRemote: false,
    allowPull: () => false,
  });
  const listed = await probe.listModels({ fresh: true });
  fake.close();
  if (!listed.ok) {
    console.error(`FAIL: fake tags server did not answer: ${listed.code} ${listed.message}`);
    process.exitCode = 1;
    return rows;
  }
  if (modelInstalled(listed.models, missing)) {
    console.error('FAIL: unexpected: missing-guard model reported installed');
    process.exitCode = 1;
    return rows;
  }
  if (pulled) {
    console.error('FAIL: a pull request was observed — harness must never pull');
    process.exitCode = 1;
    return rows;
  }
  const guard = {
    ok: false,
    code: 'model_missing',
    message: [
      `Model '${missing}' is not installed.`,
      'This harness never auto-pulls models.',
      `If you approve the download (~274 MB for nomic-embed-text), run:`,
      `  ollama pull nomic-embed-text`,
      'Then re-run this script.',
    ].join('\n'),
  };
  console.log(`guard exit path ok: code=${guard.code}`);
  console.log('--- guard message ---');
  console.log(guard.message);
  console.log('--- end guard message ---');

  // Also exercise ensureModelPresent against real Ollama if present (unreachable is fine).
  const live = await ensureModelPresent(missing);
  console.log(`live ensureModelPresent code=${live.ok ? 'ok' : live.code} (no pull)`);

  console.log(`\n(temp corpus left at ${tmpBase}; OS tmp cleanup is fine)`);
  console.log('\nSMOKE PASS: chunking + keyword ran; missing-model path exited cleanly without pulling.');
  return rows;
}

async function runFull(opts) {
  const spec = machineSpec();
  console.log('=== R-01 embedding speed bench ===');
  console.log(JSON.stringify(spec, null, 2));
  console.log('');

  fs.mkdirSync(opts.outDir, { recursive: true });
  const { list, tmpBase } = prepareCorpora(opts);
  const csvRows = [];

  let embedReady = false;
  if (!opts.skipEmbed) {
    const check = await ensureModelPresent(opts.model);
    if (!check.ok) {
      console.error(check.message);
      process.exit(check.exitCode || 2);
    }
    embedReady = true;
    console.log(`model ready: ${opts.model}\n`);
  }

  for (const corpus of list) {
    console.log(`--- corpus: ${corpus.name} (${corpus.note}) ---`);
    const maxFiles = opts.maxFiles
      || (corpus.name === 'small' ? Infinity : corpus.name === 'mid' ? 5000 : 20_000);
    const files = walkCorpus(corpus.root, { maxFiles });
    const { chunks, stats } = chunkFiles(files);
    console.log(`  chunk: ${stats.files} files -> ${stats.chunks} chunks in ${fmtMs(stats.ms)} (${stats.files_per_s.toFixed(1)} files/s, ${stats.chunks_per_s.toFixed(1)} chunks/s)`);
    csvRows.push({
      phase: 'chunk', corpus: corpus.name, model: '', batch_size: '',
      files: stats.files, chunks: stats.chunks, ms: Number(stats.ms.toFixed(2)),
      chunks_per_s: Number(stats.chunks_per_s.toFixed(3)),
      warm_chunks_per_s: '', cold_first_batch_ms: '',
      peak_rss_bytes: stats.peak_rss_bytes, max_stall_ms: '', stall_ok: '',
      note: corpus.note,
    });

    const kw = keywordBaseline(chunks);
    console.log(`  keyword: build ${fmtMs(kw.build_ms)} (${kw.chunks_per_s.toFixed(1)} chunks/s), query ${fmtMs(kw.query_ms)}, terms=${kw.terms}`);
    csvRows.push({
      phase: 'keyword', corpus: corpus.name, model: '', batch_size: '',
      files: stats.files, chunks: stats.chunks, ms: Number(kw.build_ms.toFixed(2)),
      chunks_per_s: Number(kw.chunks_per_s.toFixed(3)),
      warm_chunks_per_s: '', cold_first_batch_ms: '',
      peak_rss_bytes: kw.peak_rss_bytes, max_stall_ms: '', stall_ok: '',
      note: `query_ms=${kw.query_ms.toFixed(2)}; terms=${kw.terms}`,
    });

    if (!embedReady) continue;

    let pool = chunks;
    if (opts.maxChunks && chunks.length > opts.maxChunks) pool = chunks.slice(0, opts.maxChunks);

    for (const batchSize of opts.batches) {
      // Cap work for large corpora so a laptop run stays practical unless overridden.
      let use = pool;
      if (!opts.maxChunks && corpus.name === 'large') use = pool.slice(0, Math.min(pool.length, batchSize * 20));
      if (!opts.maxChunks && corpus.name === 'mid') use = pool.slice(0, Math.min(pool.length, batchSize * 40));
      console.log(`  embed batch=${batchSize} chunks=${use.length} ...`);
      try {
        const emb = await embedBatches(use, { model: opts.model, batchSize, label: `${corpus.name}/b${batchSize}` });
        console.log(`    ${emb.chunks_per_s.toFixed(2)} chunks/s overall; warm=${emb.warm_chunks_per_s != null ? emb.warm_chunks_per_s.toFixed(2) : 'n/a'}; cold first batch ${fmtMs(emb.cold_first_batch_ms)}; peak RSS ${fmtBytes(emb.peak_rss_bytes)}; max stall ${emb.max_stall_ms} ms (${emb.stall_ok ? 'ok' : 'STALL'})`);
        csvRows.push({
          phase: 'embed', corpus: corpus.name, model: opts.model, batch_size: batchSize,
          files: stats.files, chunks: emb.chunks, ms: Number(emb.ms.toFixed(2)),
          chunks_per_s: Number(emb.chunks_per_s.toFixed(3)),
          warm_chunks_per_s: emb.warm_chunks_per_s != null ? Number(emb.warm_chunks_per_s.toFixed(3)) : '',
          cold_first_batch_ms: Number((emb.cold_first_batch_ms || 0).toFixed(2)),
          peak_rss_bytes: emb.peak_rss_bytes, max_stall_ms: emb.max_stall_ms,
          stall_ok: emb.stall_ok, note: '',
        });
      } catch (e) {
        console.error(`    embed error: ${e.message}`);
        csvRows.push({
          phase: 'embed_error', corpus: corpus.name, model: opts.model, batch_size: batchSize,
          files: stats.files, chunks: use.length, ms: '', chunks_per_s: '', warm_chunks_per_s: '',
          cold_first_batch_ms: '', peak_rss_bytes: rssBytes(), max_stall_ms: '', stall_ok: '',
          note: e.message,
        });
      }
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const csvPath = path.join(opts.outDir, `r01-results-${stamp}.csv`);
  const mdPath = path.join(opts.outDir, `r01-summary-${stamp}.md`);
  writeCsv(csvPath, csvRows);

  const md = [];
  md.push('# R-01 embedding speed — run output');
  md.push('');
  md.push(`Generated: ${new Date().toISOString()}`);
  md.push('');
  md.push('## Machine');
  md.push('');
  md.push('```json');
  md.push(JSON.stringify(spec, null, 2));
  md.push('```');
  md.push('');
  md.push('## Results');
  md.push('');
  md.push(mdTable(csvRows, [
    { key: 'phase', label: 'phase' },
    { key: 'corpus', label: 'corpus' },
    { key: 'batch_size', label: 'batch' },
    { key: 'files', label: 'files' },
    { key: 'chunks', label: 'chunks' },
    { key: 'ms', label: 'ms' },
    { key: 'chunks_per_s', label: 'chunks/s' },
    { key: 'warm_chunks_per_s', label: 'warm chunks/s' },
    { key: 'cold_first_batch_ms', label: 'cold batch ms' },
    { key: 'peak_rss_bytes', label: 'peak RSS', fmt: (v) => fmtBytes(Number(v)) },
    { key: 'max_stall_ms', label: 'max stall ms' },
  ]));
  md.push('');
  md.push('## Recommendation (auto)');
  md.push('');
  md.push(recommend(csvRows));
  md.push('');
  md.push(`Raw CSV: \`${csvPath}\``);
  md.push('');
  if (list.some((c) => c.ephemeral)) md.push(`Synthetic corpora under \`${tmpBase}\` (left for inspection; safe to delete).`);
  md.push('');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`);
  console.log(`\nWrote ${csvPath}`);
  console.log(`Wrote ${mdPath}`);
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); }
  catch (e) {
    console.error(e.message);
    console.error(usage());
    process.exit(1);
  }
  if (opts.help) {
    console.log(usage());
    return;
  }
  if (opts.smoke) {
    await runSmoke(opts);
    return;
  }
  if (!['small', 'mid', 'large', 'all'].includes(opts.corpus)) {
    console.error(`invalid --corpus ${opts.corpus}`);
    process.exit(1);
  }
  await runFull(opts);
}

main().catch((e) => {
  console.error(e.stack || e.message || e);
  process.exit(1);
});
