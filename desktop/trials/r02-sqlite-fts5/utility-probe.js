'use strict';

/**
 * Electron utilityProcess entry for R-02.
 * Posts probe result as soon as parentPort is available (also responds to {cmd:'probe'}).
 */

function send(msg) {
  if (process.parentPort) {
    process.parentPort.postMessage(msg);
  } else {
    process.stderr.write(JSON.stringify(msg) + '\n');
  }
}

function runProbe() {
  const verbose = process.env.R02_VERBOSE === '1';
  try {
    if (verbose) process.stderr.write('[utility-probe] loading probe.js\n');
    const { probeSqlite } = require('./probe.js');
    if (verbose) process.stderr.write('[utility-probe] running probe\n');
    const result = probeSqlite('electron-utility');
    if (verbose) process.stderr.write('[utility-probe] done pass=' + result.pass + '\n');
    send({ ok: true, result });
  } catch (err) {
    process.stderr.write('[utility-probe] error ' + String(err && err.stack || err) + '\n');
    send({
      ok: false,
      error: {
        name: err?.name || 'Error',
        message: String(err?.message || err),
        stack: String(err?.stack || ''),
      },
    });
  }
}

if (process.parentPort) {
  process.parentPort.on('message', (msg) => {
    if (msg && msg.cmd === 'probe') runProbe();
  });
  // Auto-run so main does not depend on postMessage timing
  runProbe();
} else {
  runProbe();
}
