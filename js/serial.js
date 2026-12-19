/*
 * JESKO Flight Dynamics - flight computer over Web Serial
 * ----------------------------------------------------
 * The flight computer streams one CSV line per reading:
 *
 *     t,alt,vel,pitch,roll,yaw,batt
 *
 *   t      mission elapsed time (s)
 *   alt    altitude above the pad (m)
 *   vel    speed (m/s)
 *   pitch  nose elevation above the horizon (deg)
 *   roll   bank angle (deg)
 *   yaw    heading (deg)
 *   batt   battery state of charge (%)
 *
 * Anything else on the wire - a short line, a missing field, a non numeric
 * value - is ignored and counted as a bad packet. Readings are published on
 * the shared bus so every screen (and the 3D vehicle) uses the same data.
 */
import { store, KEYS } from './shared.js';
import { parseSimpleCsvLine } from './adapters/parsers/simple-csv.js';

export const SERIAL_HEADER = 't,alt,vel,pitch,roll,yaw,batt';
export const SERIAL_EXAMPLE = '12.50,148.20,91.70,71.40,-2.60,183.50,97.20';

export const BAUD_RATES = [
  9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600
];

export const STALE_MS = 1500;

/** Web Serial is intentionally limited to supported desktop Chrome and Edge. */
export function supportsWebSerial(nav) {
  const n = nav || (typeof navigator !== 'undefined' ? navigator : null);
  if (!n || !n.serial) return false;
  const ua = String(n.userAgent || '');
  const edge = /Edg\/[\d.]+/.test(ua);
  const chrome = /Chrome\/[\d.]+/.test(ua) && !/(Edg|OPR|Vivaldi|Brave|Chromium)\//.test(ua) && !n.brave;
  const touchMac = n.platform === 'MacIntel' && Number(n.maxTouchPoints) > 1;
  const mobile = !!(n.userAgentData && n.userAgentData.mobile) ||
    /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua) || touchMac;
  return !mobile && (edge || chrome);
}

/**
 * Parse one CSV line into a reading.
 * Returns { ok: true, reading } or { ok: false, reason }.
 */
export function parseLine(line) {
  const result = parseSimpleCsvLine(line);
  if (!result.ok) return result;
  const nums = result.values;
  return {
    ok: true,
    reading: {
      t: nums[0], alt: nums[1], vel: nums[2],
      pitch: nums[3], roll: nums[4], yaw: nums[5], batt: nums[6],
      raw: result.raw, ts: Date.now()
    }
  };
}

export class SerialLink {
  constructor(opts) {
    opts = opts || {};
    this.onReading = opts.onReading || function () {};
    /* every raw line is handed over as well - the device adapter system
     * needs the line itself, not only the reading this class makes */
    this.onLine = opts.onLine || function () {};
    this.onStatus = opts.onStatus || function () {};
    this.supported = supportsWebSerial();
    this.state = this.supported ? 'idle' : 'unsupported';
    this.baud = opts.baud || 115200;
    this.port = null;
    this.reader = null;
    this.keepReading = false;
    this.connectedAt = 0;
    this.reconnectToken = 0;
    this.watchedPorts = new WeakSet();
    this.decoder = new TextDecoder();
    this.buffer = '';
    this.good = 0;
    this.bad = 0;
    this.lastReason = '';
    this.lastLine = '';
    this.lastReading = null;
    this.lastPacketAt = 0;
    this.lastStatusAt = 0;
    this.fake = false;
    this.fakeTimer = null;
    this.fakeT = 0;
    this.watchdog = null;
  }

  status(state, extra) {
    const s = {
      state: state, baud: this.baud, supported: this.supported,
      good: this.good, bad: this.bad, lastLine: this.lastLine,
      lastReason: this.lastReason, fake: this.fake,
      lastAt: this.lastPacketAt,
      port: this.port ? (this.portLabel || 'USB serial') : null
    };
    if (extra) Object.keys(extra).forEach(k => { s[k] = extra[k]; });
    this.state = state;
    store.set(KEYS.serialStatus, s, { persist: false });
    this.onStatus(s);
    return s;
  }

  /* ---------------- Web Serial ---------------- */
  async connect(baud) {
    if (!this.supported) {
      this.status('unsupported', { message: 'Use desktop Chrome or Edge on HTTPS or localhost for Web Serial' });
      return false;
    }
    if (baud) this.baud = baud;
    const token = ++this.reconnectToken;
    this.status('connecting');
    try {
      if (!this.port) {
        const port = await navigator.serial.requestPort();
        if (token !== this.reconnectToken) return false;
        this.port = port;
        this.portLabel = 'USB serial';
        this.watchPort(port);
      }
      if (token !== this.reconnectToken) return false;
      await this.openPort();
      return true;
    } catch (err) {
      if (token !== this.reconnectToken) return false;
      const msg = err && err.name === 'NotFoundError' ? 'No port selected' : (err && err.message) || 'Could not open the port';
      this.status('error', { message: msg });
      return false;
    }
  }

  watchPort(port) {
    if (!port || this.watchedPorts.has(port)) return;
    this.watchedPorts.add(port);
    port.addEventListener('disconnect', () => {
      if (this.state === 'idle') return;
      this.keepReading = false;
      this.status('reconnecting', { message: 'Device disconnected - reconnecting' });
      this.reconnect();
    });
  }

  async openPort() {
    if (!this.port) return false;
    await this.port.open({ baudRate: this.baud });
    this.keepReading = true;
    this.connectedAt = Date.now();
    this.lastPacketAt = 0;
    this.status('connected', { message: 'Connected at ' + this.baud + ' baud' });
    this.readLoop();
    this.startWatchdog();
    return true;
  }

  async readLoop() {
    this.reader = this.port.readable.getReader();
    this.decoder = new TextDecoder();
    try {
      while (this.keepReading) {
        const res = await this.reader.read();
        if (res.done) break;
        if (res.value) this.feed(this.decoder.decode(res.value, { stream: true }));
      }
    } catch (err) {
      if (this.keepReading) {
        this.status('reconnecting', { message: 'Read error - reconnecting' });
        this.reconnect();
      }
    }
  }

  async disconnect() {
    ++this.reconnectToken;
    this.keepReading = false;
    this.connectedAt = 0;
    this.stopWatchdog();
    try { if (this.reader) { await this.reader.cancel(); this.reader.releaseLock(); } } catch (e) { }
    try { if (this.port) await this.port.close(); } catch (e) { }
    this.reader = null;
    this.port = null;
    this.status('idle', { message: 'Disconnected' });
  }

  async reconnect() {
    if (!this.supported) return;
    const token = ++this.reconnectToken;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 1000));
      if (token !== this.reconnectToken || this.state === 'idle') return;
      if (this.keepReading) return;
      try {
        const ports = await navigator.serial.getPorts();
        if (token !== this.reconnectToken || this.state === 'idle') return;
        if (ports && ports.length) {
          this.port = ports[0];
          this.watchPort(this.port);
          await this.openPort();
          return;
        }
      } catch (e) { /* keep trying */ }
    }
    if (token === this.reconnectToken) this.status('error', { message: 'Could not reconnect the device' });
  }

  /* ---------------- fake device ---------------- */
  startFake() {
    this.stopFake();
    this.fake = true;
    this.fakeT = 0;
    this.connectedAt = Date.now();
    this.lastPacketAt = 0;
    this.status('connected', { message: 'Fake flight computer - ' + this.baud + ' baud' });
    this.fakeTimer = setInterval(() => {
      this.fakeT += 0.05;
      const t = this.fakeT;
      const alt = Math.max(0, 900 * Math.sin(t * 0.35) * (t / (t + 6)));
      const vel = 30 + 70 * Math.cos(t * 0.35);
      const pitch = 90 - 22 * Math.sin(t * 0.4);
      const roll = 4 * Math.sin(t * 0.8);
      const yaw = (t * 18) % 360;
      const batt = Math.max(5, 99 - t * 0.35);
      const line = [t.toFixed(2), alt.toFixed(2), Math.max(0, vel).toFixed(2), pitch.toFixed(2), roll.toFixed(2), yaw.toFixed(2), batt.toFixed(2)].join(',');
      this.feed(line + '\n');
    }, 50);
    this.startWatchdog();
  }

  stopFake() {
    if (this.fakeTimer) clearInterval(this.fakeTimer);
    this.fakeTimer = null;
    this.fake = false;
    // the port stays open - the watchdog reports Reconnecting when no
    // data arrives for more than 1.5 s
  }

  /* ---------------- parsing ---------------- */
  feed(text) {
    this.buffer += text;
    let idx;
    while ((idx = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      this.handleLine(line);
    }
    if (this.buffer.length > 4096) this.buffer = '';
  }

  handleLine(line) {
    this.onLine(line);
    const res = parseLine(line);
    if (!res.ok) {
      if (!res.silent) {
        this.bad++;
        this.lastReason = res.reason;
      }
      this.status(this.state === 'connected' ? 'connected' : this.state);
      return;
    }
    this.good++;
    this.lastReason = '';
    this.lastLine = res.reading.raw;
    this.lastReading = res.reading;
    this.lastPacketAt = Date.now();
    store.set(KEYS.serial, res.reading, { persist: false });
    this.onReading(res.reading);
    // A valid packet is proof the stream recovered after the stale timeout.
    const recovered = this.state === 'reconnecting' && (this.keepReading || this.fake);
    const now = Date.now();
    if (recovered || now - this.lastStatusAt > 250) {
      this.lastStatusAt = now;
      this.status((this.keepReading || this.fake) ? 'connected' : this.state);
    }
  }

  injectBad() {
    this.bad++;
    this.lastReason = 'injected bad line';
    this.status(this.state === 'connected' ? 'connected' : this.state);
  }

  /* ---------------- watchdog ---------------- */
  checkWatchdog(now) {
    const lastSeen = this.lastPacketAt || this.connectedAt;
    const currentTime = now === undefined ? Date.now() : now;
    if (lastSeen && currentTime - lastSeen > STALE_MS && this.state === 'connected') {
      this.status('reconnecting', { message: 'No data for ' + (STALE_MS / 1000) + ' s - reconnecting' });
    }
  }

  startWatchdog() {
    this.stopWatchdog();
    this.watchdog = setInterval(() => this.checkWatchdog(), 400);
  }

  stopWatchdog() {
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
  }
}

export default SerialLink;