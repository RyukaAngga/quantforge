/**
 * QuantForge Phase 6 — P6-R68 Air-Gap Offline Preload Guard.
 *
 * Loaded via `node --require tests/phase6/helpers/airgap-preload.cjs` inside an isolated
 * child process. Blocks ALL outbound network primitives while preserving local `node:fs`
 * and local `file://` ESM loading.
 */

'use strict';

const Module = require('node:module');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const tls = require('node:tls');
const dns = require('node:dns');
const dgram = require('node:dgram');

globalThis.__QUANTFORGE_AIRGAP_ATTEMPTS__ = 0;

function blockNetwork(apiName) {
  return function blockedNetworkCall() {
    globalThis.__QUANTFORGE_AIRGAP_ATTEMPTS__ += 1;
    throw new Error(
      `OFFLINE_ACCEPTANCE_VIOLATION: outbound network call "${apiName}" is strictly prohibited in offline mode`,
    );
  };
}

// Block global fetch & WebSocket
globalThis.fetch = blockNetwork('globalThis.fetch');
if (typeof globalThis.WebSocket !== 'undefined') {
  globalThis.WebSocket = blockNetwork('globalThis.WebSocket');
}

// Block Node built-in network modules
http.request = blockNetwork('http.request');
http.get = blockNetwork('http.get');
https.request = blockNetwork('https.request');
https.get = blockNetwork('https.get');
net.connect = blockNetwork('net.connect');
net.createConnection = blockNetwork('net.createConnection');
net.Socket.prototype.connect = blockNetwork('net.Socket.prototype.connect');
tls.connect = blockNetwork('tls.connect');
dns.lookup = blockNetwork('dns.lookup');
dns.resolve = blockNetwork('dns.resolve');
dns.resolve4 = blockNetwork('dns.resolve4');
dns.resolve6 = blockNetwork('dns.resolve6');
if (dns.promises) {
  dns.promises.lookup = blockNetwork('dns.promises.lookup');
  dns.promises.resolve = blockNetwork('dns.promises.resolve');
}
dgram.createSocket = blockNetwork('dgram.createSocket');

if (typeof Module.syncBuiltinESMExports === 'function') {
  Module.syncBuiltinESMExports();
}
