'use strict';

/**
 * Orchestrates R-02: plain Node probe + Electron (main + utilityProcess) under xvfb when needed.
 * Writes combined results JSON under ./results/combined.json
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const RESULTS = path.join(ROOT, 'results');
const REPO = path.resolve(ROOT, '../../..');
const ELECTRON_BIN = path.join(REPO, 'desktop', 'node_modules', 'electron', 'cli.js');
const MAIN_JS = path.join(ROOT, 'main.js');
const NODE_JS = path.join(ROOT, 'run-node.js');
const NODE_OUT = path.join(RESULTS, 'node.json');
const ELECTRON_OUT = path.join(RESULTS, 'electron.json');
const COMBINED_OUT = path.join(RESULTS, 'combined.json');

function which(cmd) {
  const r = spawnSync('which', [cmd], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

function run(label, command, args, env = {}) {
  process.stderr.write(`\n==> ${label}\n$ ${command} ${args.join(' ')}\n`);
  const r = spawnSync(command, args, {
    cwd: REPO,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  return {
    label,
    status: r.status,
    signal: r.signal,
    error: r.error ? String(r.error.message || r.error) : null,
  };
}

fs.mkdirSync(RESULTS, { recursive: true });

const nodeRun = run('node-probe', process.execPath, [NODE_JS], {
  R02_NODE_OUT: NODE_OUT,
});

let electronRun;
const xvfb = which('xvfb-run');
const electronArgs = [ELECTRON_BIN, MAIN_JS];
if (!fs.existsSync(ELECTRON_BIN)) {
  electronRun = {
    label: 'electron-probe',
    status: 1,
    signal: null,
    error: `Electron CLI missing at ${ELECTRON_BIN}; run npm install`,
  };
  process.stderr.write(`\n!! ${electronRun.error}\n`);
} else if (process.platform === 'linux' && xvfb && !process.env.DISPLAY) {
  electronRun = run(
    'electron-probe (xvfb-run)',
    xvfb,
    ['-a', process.execPath, ...electronArgs],
    {
      R02_ELECTRON_OUT: ELECTRON_OUT,
      ELECTRON_ENABLE_LOGGING: '1',
    }
  );
} else {
  electronRun = run('electron-probe', process.execPath, electronArgs, {
    R02_ELECTRON_OUT: ELECTRON_OUT,
    ELECTRON_ENABLE_LOGGING: '1',
  });
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (err) {
    return { readError: String(err.message || err) };
  }
}

const nodeReport = readJson(NODE_OUT);
const electronReport = readJson(ELECTRON_OUT);

const combined = {
  trial: 'R-02',
  generatedAt: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  hostNode: process.versions.node,
  runs: { node: nodeRun, electron: electronRun },
  node: nodeReport,
  electron: electronReport,
  verdict: {
    nodePass: nodeReport.pass === true,
    electronMainPass: electronReport.main?.pass === true,
    electronUtilityPass: electronReport.utility?.pass === true,
    electronPass: electronReport.pass === true,
    overallPass:
      nodeReport.pass === true &&
      electronReport.pass === true &&
      electronReport.main?.pass === true &&
      electronReport.utility?.pass === true,
  },
};

fs.writeFileSync(COMBINED_OUT, JSON.stringify(combined, null, 2) + '\n');
process.stdout.write(`\nWrote ${COMBINED_OUT}\n`);
process.stdout.write(JSON.stringify(combined.verdict, null, 2) + '\n');

process.exitCode = combined.verdict.overallPass ? 0 : 2;
