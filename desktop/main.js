'use strict';

const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { installNoTcpListenGuard } = require('./lib/no-tcp-listen.js');

installNoTcpListenGuard();

const INDEX_HTML = path.join(__dirname, 'renderer', 'index.html');
const INDEX_URL = pathToFileURL(INDEX_HTML).href;

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** @type {import('electron').BrowserWindow | null} */
let mainWindow = null;

function wireNavigationGuards(webContents) {
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  webContents.on('will-navigate', (event, url) => {
    if (url !== INDEX_URL) event.preventDefault();
  });
  webContents.on('will-redirect', (event, url) => {
    if (url !== INDEX_URL) event.preventDefault();
  });
}

function installSessionCsp() {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    headers['Content-Security-Policy'] = [CSP];
    callback({ responseHeaders: headers });
  });
}

function runSmokeChecks(webContents) {
  webContents
    .executeJavaScript('document.title', true)
    .then((title) => {
      if (title !== 'Orchestrator Desktop') {
        console.error('DESKTOP_SMOKE_FAIL unexpected title:', title);
        app.exit(2);
        return null;
      }
      return webContents.executeJavaScript(
        'typeof process === "undefined" && typeof require === "undefined"',
        true
      );
    })
    .then((noNode) => {
      if (noNode === null) return;
      if (noNode !== true) {
        console.error('DESKTOP_SMOKE_FAIL Node APIs exposed in renderer');
        app.exit(3);
        return;
      }
      console.log('DESKTOP_SMOKE_OK');
      app.exit(0);
    })
    .catch((err) => {
      console.error('DESKTOP_SMOKE_FAIL', err?.message || err);
      app.exit(1);
    });
}

function createWindow() {
  const smoke = process.env.DESKTOP_SMOKE === '1';
  mainWindow = new BrowserWindow({
    width: 900,
    height: 640,
    show: !smoke,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      enableRemoteModule: false,
      webviewTag: false,
    },
  });

  wireNavigationGuards(mainWindow.webContents);
  mainWindow.loadFile(INDEX_HTML);

  if (smoke) {
    mainWindow.webContents.once('did-finish-load', () => {
      runSmokeChecks(mainWindow.webContents);
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  installSessionCsp();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});