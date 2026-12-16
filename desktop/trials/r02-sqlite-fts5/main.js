'use strict';

/**
 * Electron main-process harness for R-02.
 * Probes node:sqlite / FTS5 in main, then again inside a utilityProcess.
 * Writes JSON results and exits (headless / xvfb friendly).
 */

const { app, utilityProcess } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { probeSqlite, summarize } = require('./probe.js');

const OUT_PATH =
  process.env.R02_ELECTRON_OUT ||
  path.join(__dirname, 'results', 'electron.json');

function writeAndQuit(payload, code) {
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n');
  setImmediate(() => app.exit(code));
}

function runUtilityProbe(timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    if (typeof utilityProcess?.fork !== 'function') {
      reject(new Error('utilityProcess.fork is not available in this Electron build'));
      return;
    }

    const script = path.join(__dirname, 'utility-probe.js');
    const child = utilityProcess.fork(script, [], {
      serviceName: 'r02-sqlite-fts5',
      stdio: 'pipe',
    });

    let settled = false;
    const timer = setTimeout(() => {
      finish(new Error(`utilityProcess probe timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      if (err) reject(err);
      else resolve(value);
    };

    child.on('error', (err) => finish(err));
    child.on('exit', (code) => {
      if (!settled) {
        finish(new Error(`utilityProcess exited early with code ${code}`));
      }
    });

    if (child.stdout) {
      child.stdout.on('data', (buf) => {
        process.stderr.write(`[utility stdout] ${buf}`);
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (buf) => {
        process.stderr.write(`[utility stderr] ${buf}`);
      });
    }

    // utility-probe.js auto-runs and posts { ok, result } (also responds to cmd:probe)
    child.on('message', (msg) => {
      if (!msg) return;
      if (msg.ok === true && msg.result) {
        finish(null, msg.result);
        return;
      }
      if (msg.ok === false) {
        finish(
          new Error(msg.error?.message || 'utilityProcess probe failed without message')
        );
      }
    });

    child.on('spawn', () => {
      try {
        child.postMessage({ cmd: 'probe' });
      } catch {
        // Auto-run in the child covers environments where parent→child IPC is flaky.
      }
    });
  });
}

app.whenReady().then(async () => {
  const startedAt = new Date().toISOString();
  const report = {
    trial: 'R-02',
    startedAt,
    finishedAt: null,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    chromeVersion: process.versions.chrome,
    platform: process.platform,
    arch: process.arch,
    main: null,
    utility: null,
    summaries: [],
    pass: false,
    error: null,
  };

  try {
    report.main = probeSqlite('electron-main');
    report.utility = await runUtilityProbe();
    report.summaries = [summarize(report.main), summarize(report.utility)];
    report.pass = report.main.pass === true && report.utility.pass === true;
    report.finishedAt = new Date().toISOString();
    writeAndQuit(report, report.pass ? 0 : 2);
  } catch (err) {
    report.error = { name: err?.name || 'Error', message: String(err?.message || err) };
    report.finishedAt = new Date().toISOString();
    if (report.main) report.summaries.push(summarize(report.main));
    writeAndQuit(report, 1);
  }
});

app.on('window-all-closed', (e) => e.preventDefault());
