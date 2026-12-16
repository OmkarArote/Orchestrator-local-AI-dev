'use strict';

const net = require('node:net');

/** @returns {() => void} restore net.createServer */
function installNoTcpListenGuard() {
  const original = net.createServer;
  net.createServer = function desktopNoListen() {
    const err = new Error('desktop shell must not open TCP listening sockets');
    err.code = 'DESKTOP_NO_LISTEN';
    throw err;
  };
  return () => {
    net.createServer = original;
  };
}

module.exports = { installNoTcpListenGuard };