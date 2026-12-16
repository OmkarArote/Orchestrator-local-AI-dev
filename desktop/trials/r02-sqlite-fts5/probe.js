'use strict';

/**
 * Shared SQLite / FTS5 probe for R-02.
 * Runs under plain Node 22 and under Electron (main + utilityProcess).
 */

function step(name, fn) {
  try {
    const data = fn();
    return { ok: true, ...(data && typeof data === 'object' ? data : { data }) };
  } catch (err) {
    return {
      ok: false,
      error: { name: err?.name || 'Error', message: String(err?.message || err) },
    };
  }
}

function compileOptions(db) {
  return db
    .prepare('PRAGMA compile_options')
    .all()
    .map((row) => Object.values(row)[0])
    .filter((v) => typeof v === 'string')
    .sort();
}

/**
 * @param {string} runtimeLabel e.g. "node", "electron-main", "electron-utility"
 */
function probeSqlite(runtimeLabel) {
  const out = {
    runtime: runtimeLabel,
    processType: process.type || null,
    versions: {
      electron: process.versions.electron || null,
      node: process.versions.node,
      chrome: process.versions.chrome || null,
      v8: process.versions.v8 || null,
    },
    sqliteVersion: null,
    compileOptions: [],
    fts5EnabledOption: null,
    steps: {},
    pass: false,
  };

  let DatabaseSync;
  const load = step('require_node_sqlite', () => {
    ({ DatabaseSync } = require('node:sqlite'));
    return { loaded: typeof DatabaseSync === 'function' };
  });
  out.steps.require_node_sqlite = load;
  if (!load.ok) {
    out.pass = false;
    return out;
  }

  let db;
  out.steps.open_memory_db = step('open_memory_db', () => {
    db = new DatabaseSync(':memory:');
    return { path: ':memory:' };
  });
  if (!out.steps.open_memory_db.ok) {
    out.pass = false;
    return out;
  }

  out.steps.sqlite_version = step('sqlite_version', () => {
    const row = db.prepare('SELECT sqlite_version() AS v').get();
    out.sqliteVersion = row.v;
    return { sqlite_version: row.v };
  });

  out.steps.compile_options = step('compile_options', () => {
    const opts = compileOptions(db);
    out.compileOptions = opts;
    out.fts5EnabledOption = opts.includes('ENABLE_FTS5');
    return {
      count: opts.length,
      enable_fts5: out.fts5EnabledOption,
      fts_related: opts.filter((o) => /FTS/i.test(o)),
    };
  });

  out.steps.fts5_create = step('fts5_create', () => {
    db.exec('CREATE VIRTUAL TABLE t USING fts5(x)');
    return { sql: 'CREATE VIRTUAL TABLE t USING fts5(x)' };
  });

  out.steps.insert_match_bm25 = step('insert_match_bm25', () => {
    db.exec(`
      INSERT INTO t(x) VALUES
        ('alpha bravo cherry'),
        ('delta echo alpha'),
        ('foxtrot golf hotel'),
        ('alpha alpha alpha');
    `);
    const rows = db
      .prepare(
        `SELECT x AS text, bm25(t) AS rank
         FROM t
         WHERE t MATCH ?
         ORDER BY rank`
      )
      .all('alpha');
    if (!Array.isArray(rows) || rows.length < 2) {
      throw new Error(`expected >=2 MATCH rows for "alpha", got ${rows?.length ?? 0}`);
    }
    // bm25 ranks: lower (more negative / smaller) is better in SQLite FTS5
    const ranks = rows.map((r) => Number(r.rank));
    if (ranks.some((n) => Number.isNaN(n))) {
      throw new Error(`non-numeric bm25 ranks: ${JSON.stringify(ranks)}`);
    }
    return {
      query: 'alpha',
      rowCount: rows.length,
      rows: rows.map((r) => ({ text: r.text, rank: r.rank })),
    };
  });

  out.steps.tokenizer_unicode61 = step('tokenizer_unicode61', () => {
    db.exec(`CREATE VIRTUAL TABLE t_u USING fts5(x, tokenize = 'unicode61')`);
    db.exec(`INSERT INTO t_u(x) VALUES ('Café Latte'), ('plain coffee')`);
    // Default unicode61 folds case; diacritics may remain unless remove_diacritics is set.
    const caseFold = db.prepare(`SELECT x AS text FROM t_u WHERE t_u MATCH ?`).all('café');
    db.exec(
      `CREATE VIRTUAL TABLE t_u2 USING fts5(x, tokenize = "unicode61 remove_diacritics 2")`
    );
    db.exec(`INSERT INTO t_u2(x) VALUES ('Café Latte'), ('plain coffee')`);
    const diacritic = db.prepare(`SELECT x AS text FROM t_u2 WHERE t_u2 MATCH ?`).all('cafe');
    if (!caseFold.length) {
      throw new Error('unicode61 case-fold MATCH for "café" returned 0 rows');
    }
    if (!diacritic.length) {
      throw new Error('unicode61 remove_diacritics MATCH for "cafe" returned 0 rows');
    }
    return {
      caseFoldRows: caseFold.map((r) => r.text),
      diacriticRows: diacritic.map((r) => r.text),
    };
  });

  out.steps.tokenizer_porter = step('tokenizer_porter', () => {
    db.exec(`CREATE VIRTUAL TABLE t_p USING fts5(x, tokenize = 'porter')`);
    db.exec(`INSERT INTO t_p(x) VALUES ('running runners'), ('walked walking'), ('static text')`);
    const rows = db.prepare(`SELECT x AS text FROM t_p WHERE t_p MATCH ?`).all('run');
    if (!rows.length) {
      throw new Error('porter MATCH for stem "run" returned 0 rows (expected running/runners)');
    }
    return { query: 'run', rows: rows.map((r) => r.text) };
  });

  const required = [
    'require_node_sqlite',
    'open_memory_db',
    'sqlite_version',
    'compile_options',
    'fts5_create',
    'insert_match_bm25',
    'tokenizer_unicode61',
    'tokenizer_porter',
  ];
  out.pass = required.every((k) => out.steps[k]?.ok === true) && out.fts5EnabledOption === true;

  try {
    db.close();
  } catch {
    /* ignore */
  }

  return out;
}

function summarize(result) {
  const failed = Object.entries(result.steps || {})
    .filter(([, s]) => !s.ok)
    .map(([name, s]) => `${name}: ${s.error?.message || 'failed'}`);
  return {
    runtime: result.runtime,
    pass: result.pass,
    sqliteVersion: result.sqliteVersion,
    electron: result.versions?.electron || null,
    node: result.versions?.node || null,
    fts5EnabledOption: result.fts5EnabledOption,
    failed,
  };
}

module.exports = { probeSqlite, summarize };
