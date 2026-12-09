#!/usr/bin/env node
/*
 * JESKO Flight Dynamics - USB sensor bridge
 * -----------------------------------------
 * Reads the accelerometer / gyroscope stream straight off a phone that is
 * plugged into the computer with a USB cable and republishes it on a tiny
 * local HTTP feed that the ground station can poll.
 *
 * How it works
 *   1. ADB forwards the phone's Chrome DevTools socket to this machine:
 *        adb forward tcp:9222 localabstract:chrome_devtools_remote
 *      (the script runs this for you when adb is on PATH)
 *   2. The bridge attaches to the phone's phone.html tab over the DevTools
 *      Protocol and reads window.__jeskoSensor (published by js/phone.js).
 *   3. Every sample is served from http://127.0.0.1:8111/sensors, which the
 *      ground station polls as soon as "USB LINK" is pressed.
 *
 * Usage
 *   node tools/usb-bridge.mjs                 # real device through adb
 *   node tools/usb-bridge.mjs --demo          # synthetic device (no phone)
 *   node tools/usb-bridge.mjs --port 8111     # different feed port
 *   node tools/usb-bridge.mjs --cdp 9222     # different devtools port
 *   node tools/usb-bridge.mjs --no-adb        # do not touch adb
 *
 * No npm dependencies - Node 18+ (uses the built-in fetch and WebSocket).
 */

import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  return (!v || v.startsWith('--')) ? true : v;
};
const has = name => args.includes('--' + name);

const HTTP_PORT = parseInt(opt('port', 8111), 10);
const CDP_PORT = parseInt(opt('cdp', 9222), 10);
const DEMO = has('demo');
const USE_ADB = !has('no-adb');
const PAGE_MATCH = String(opt('page', 'phone.html'));

const CORS = {
  'Access-Control-Allow-Private-Network': 'true',
  'Access-Control-Allow-Headers': '*',
  'Vary': 'Origin',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

const state = {
  connected: false,
  target: null,
  device: DEMO ? 'demo' : 'usb-adb',
  sample: {
    ok: false, ts: 0, hz: 0, sensorOn: false,
    g: [0, -9.81, 0], alpha: 0, beta: 0, gamma: 0,
    elev: 0, azim: 0, pitch: 0, roll: 0
  },
  lastError: null
};

/* ------------------------------------------------------------------ */
/* adb                                                                */
/* ------------------------------------------------------------------ */
function forwardAdb() {
  if (!USE_ADB) return false;
  const probe = spawnSync('adb', ['devices'], { encoding: 'utf8' });
  if (probe.error) {
    console.log('[usb-bridge] adb not found on PATH - forward the port yourself:');
    console.log('             adb forward tcp:' + CDP_PORT + ' localabstract:chrome_devtools_remote');
    return false;
  }
  const devices = (probe.stdout || '').split(String.fromCharCode(10)).slice(1)
    .map(l => l.trim()).filter(l => l && l.includes('device'));
  if (!devices.length) {
    console.log('[usb-bridge] no adb device connected (USB debugging on?)');
    return false;
  }
  const fwd = spawnSync('adb', ['forward', 'tcp:' + CDP_PORT, 'localabstract:chrome_devtools_remote'], { encoding: 'utf8' });
  if (fwd.status === 0) {
    console.log('[usb-bridge] adb forwarded tcp:' + CDP_PORT + ' -> ' + devices[0]);
    return true;
  }
  console.log('[usb-bridge] adb forward failed: ' + (fwd.stderr || '').trim());
  return false;
}

/* ------------------------------------------------------------------ */
/* DevTools protocol                                                  */
/* ------------------------------------------------------------------ */
async function findTarget() {
  try {
    const res = await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list');
    const list = await res.json();
    const pages = (list || []).filter(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pages.length) return null;
    const hit = pages.find(t => (t.url || '').includes(PAGE_MATCH)) ||
                pages.find(t => (t.title || '').toLowerCase().includes('sensor')) ||
                pages[0];
    return hit;
  } catch (err) {
    return null;
  }
}

let ws = null;
let msgId = 0;
const pending = new Map();

function cdpSend(method, params) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState !== 1) return resolve(null);
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolve(null); } }, 3000);
  });
}

async function attach(target) {
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = (e) => reject(new Error('devtools socket failed'));
    setTimeout(() => reject(new Error('devtools socket timeout')), 6000);
  });
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  await cdpSend('Runtime.enable');
  // keep the phone page rendering even when it is not the visible tab
  await cdpSend('Emulation.setFocusEmulationEnabled', { enabled: true });
  state.connected = true;
  state.target = target.url;
  console.log('[usb-bridge] attached to ' + target.url);
}

async function readSample() {
  const res = await cdpSend('Runtime.evaluate', {
    expression: 'JSON.stringify(window.__jeskoSensor || null)',
    returnByValue: true,
    awaitPromise: false
  });
  const val = res && res.result && res.result.result && res.result.result.value;
  if (!val || val === 'null') return;
  try {
    const parsed = JSON.parse(val);
    state.sample = parsed;
    state.sample.ts = parsed.ts || Date.now();
  } catch (e) { /* ignore malformed sample */ }
}

/* ------------------------------------------------------------------ */
/* demo source (no phone attached)                                    */
/* ------------------------------------------------------------------ */
function demoSample() {
  const t = Date.now() / 1000;
  const tilt = Math.sin(t * 0.6) * 6;
  const azim = (t * 12) % 360;
  const g = [Math.sin(tilt * Math.PI / 180) * 9.81, -Math.cos(tilt * Math.PI / 180) * 9.81, 0];
  state.sample = {
    ok: true, ts: Date.now(), hz: 30, sensorOn: true,
    g: g, alpha: azim, beta: tilt, gamma: 0,
    elev: 90 - tilt, azim: azim, pitch: tilt, roll: 0, demo: true
  };
}

/* ------------------------------------------------------------------ */
/* local HTTP feed                                                    */
/* ------------------------------------------------------------------ */
const server = (await import('node:http')).createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...CORS, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...CORS, 'Access-Control-Max-Age': '600' }); return res.end(); }
  if (url.pathname === '/sensors') return send(200, state.sample);
  if (url.pathname === '/status') {
    return send(200, {
      connected: state.connected,
      device: state.device,
      target: state.target,
      lastSample: state.sample.ts,
      error: state.lastError,
      feed: 'http://127.0.0.1:' + HTTP_PORT + '/sensors'
    });
  }
  send(404, { error: 'not found' });
});

server.listen(HTTP_PORT, '127.0.0.1', () => {
  console.log('[usb-bridge] sensor feed on http://127.0.0.1:' + HTTP_PORT + '/sensors');
  console.log('[usb-bridge] press "USB LINK" on the ground station to use it');
});

/* ------------------------------------------------------------------ */
/* main loop                                                          */
/* ------------------------------------------------------------------ */
if (DEMO) {
  console.log('[usb-bridge] demo mode - synthetic phone attached');
  setInterval(demoSample, 100);
} else {
  forwardAdb();
  (async function loop() {
    for (;;) {
      if (!state.connected) {
        const target = await findTarget();
        if (target) {
          try { await attach(target); }
          catch (err) { state.lastError = err.message; state.connected = false; }
        } else {
          state.lastError = 'no phone tab found - open phone.html on the phone and keep it in the foreground';
        }
      }
      if (state.connected) await readSample();
      await new Promise(r => setTimeout(r, 100));
    }
  })();
}
