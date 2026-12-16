'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DESKTOP_ROOT = path.join(__dirname, '..');
const ELECTRON_CLI = path.join(DESKTOP_ROOT, 'node_modules', 'electron', 'cli.js');

function findExecutable(name) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      /* try next PATH entry */
    }
  }
  return '';
}

function main() {
  if (!fs.existsSync(ELECTRON_CLI)) {
    console.error(`Electron not installed — run npm install in ${DESKTOP_ROOT}`);
    process.exit(1);
  }

  const env = {
    ...process.env,
    DESKTOP_SMOKE: '1',
    ELECTRON_ENABLE_LOGGING: '1',
  };

  let command = process.execPath;
  let args = [ELECTRON_CLI, '.'];

  const xvfb = findExecutable('xvfb-run');
  if (process.platform === 'linux' && xvfb && !process.env.DISPLAY) {
    command = xvfb;
    args = ['-a', process.execPath, ELECTRON_CLI, '.'];
  }

  const child = spawn(command, args, {
    cwd: DESKTOP_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));

  child.on('error', (err) => {
    console.error(err.message || err);
    process.exit(1);
  });

  child.on('close', (code, signal) => {
    if (signal) {
      console.error(`electron smoke killed: ${signal}`);
      process.exit(1);
    }
    if (code !== 0) {
      process.exit(code ?? 1);
    }
    if (!stdout.includes('DESKTOP_SMOKE_OK')) {
      console.error('smoke finished but DESKTOP_SMOKE_OK was not printed');
      process.exit(1);
    }
  });
}

main();