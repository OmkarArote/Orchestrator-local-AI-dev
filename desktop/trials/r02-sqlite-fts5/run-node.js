'use strict';

/**
 * Plain Node 22 comparison probe for R-02.
 */

const fs = require('node:fs');
const path = require('node:path');
const { probeSqlite, summarize } = require('./probe.js');

const OUT_PATH =
  process.env.R02_NODE_OUT || path.join(__dirname, 'results', 'node.json');

const startedAt = new Date().toISOString();
const result = probeSqlite('node');
const report = {
  trial: 'R-02',
  startedAt,
  finishedAt: new Date().toISOString(),
  electronVersion: null,
  nodeVersion: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  node: result,
  summary: summarize(result),
  pass: result.pass === true,
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n');

process.stdout.write(
  JSON.stringify(
    {
      pass: report.pass,
      nodeVersion: report.nodeVersion,
      sqliteVersion: result.sqliteVersion,
      summary: report.summary,
      out: OUT_PATH,
    },
    null,
    2
  ) + '\n'
);

process.exitCode = report.pass ? 0 : 2;
