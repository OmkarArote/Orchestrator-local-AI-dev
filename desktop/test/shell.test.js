'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');

const DESKTOP = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(DESKTOP, rel), 'utf8');

describe('desktop shell', () => {
  it('refuses to open TCP listening sockets', () => {
    const { installNoTcpListenGuard } = require('../lib/no-tcp-listen.js');
    const restore = installNoTcpListenGuard();
    try {
      assert.throws(
        () => net.createServer(),
        (err) => err && err.code === 'DESKTOP_NO_LISTEN'
      );
    } finally {
      restore();
    }
  });

  it('main process enables sandbox, context isolation, and disables nodeIntegration', () => {
    const mainSrc = read('main.js');
    assert.match(mainSrc, /sandbox:\s*true/);
    assert.match(mainSrc, /contextIsolation:\s*true/);
    assert.match(mainSrc, /nodeIntegration:\s*false/);
    assert.match(mainSrc, /setWindowOpenHandler/);
    assert.match(mainSrc, /will-navigate/);
    assert.match(mainSrc, /installNoTcpListenGuard/);
  });

  it('placeholder page ships a strict Content-Security-Policy', () => {
    const html = read('renderer/index.html');
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /default-src\s+'none'/);
    assert.match(html, /frame-ancestors\s+'none'/);
  });
});