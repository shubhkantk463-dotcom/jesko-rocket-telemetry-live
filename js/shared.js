/*
 * Cross-page shared state.
 *
 * The flight dashboard, the mission control wall and the phone page all read
 * and write the same pieces of state through this module:
 *
 *   - vehicle configuration (name, masses, thrust, burn time, tilt limit)
 *   - live flight state published by the page that is running the simulation
 *   - commands sent from one page to another (launch, reset, apply config)
 *
 * Same browser, different windows -> BroadcastChannel (instant, frame rate)
 * Different browser / device      -> localStorage storage events
 * Phone <-> ground station        -> the WebRTC link (js/link.js)
 */

const CHANNEL = 'jesko-sync-v1';
const PREFIX = 'jesko.state.';

function key(name) { return PREFIX + name; }

class SharedStore {
  constructor() {
    this.listeners = new Map();
    this.bc = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.bc = new BroadcastChannel(CHANNEL);
        this.bc.onmessage = ev => this._receive(ev.data);
      }
    } catch (e) { this.bc = null; }
    try {
      window.addEventListener('storage', ev => {
        if (!ev.key || ev.key.indexOf(PREFIX) !== 0 || ev.newValue === null) return;
        let parsed = null;
        try { parsed = JSON.parse(ev.newValue); } catch (e) { return; }
        this._deliver(ev.key.slice(PREFIX.length), parsed, 'storage');
      });
    } catch (e) { /* not available */ }
  }

  get(name, fallback) {
    try {
      const raw = localStorage.getItem(key(name));
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  /**
   * Write a value and tell the other pages about it.
   * opts.persist = false keeps it out of localStorage (fast, high rate paths)
   */
  set(name, value, opts) {
    const o = opts || {};
    if (o.persist !== false) {
      try { localStorage.setItem(key(name), JSON.stringify(value)); } catch (e) { /* ignore */ }
    }
    if (o.broadcast !== false && this.bc) {
      try { this.bc.postMessage({ name: name, value: value }); } catch (e) { /* ignore */ }
    }
    this._deliver(name, value, 'local');
    return value;
  }

  remove(name) {
    try { localStorage.removeItem(key(name)); } catch (e) { /* ignore */ }
  }

  subscribe(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
    const self = this;
    return function () {
      const set = self.listeners.get(name);
      if (set) set.delete(fn);
    };
  }

  _receive(msg) {
    if (!msg || !msg.name) return;
    this._deliver(msg.name, msg.value, 'remote');
  }

  _deliver(name, value, origin) {
    const set = this.listeners.get(name);
    if (!set) return;
    for (const fn of Array.from(set)) {
      try { fn(value, origin); } catch (e) { /* keep other listeners alive */ }
    }
  }
}

export const store = new SharedStore();

export const KEYS = {
  config: 'vehicle.config',
  flight: 'flight.state',
  track: 'flight.track',
  path: 'flight.path',
  events: 'flight.events',
  serial: 'flight.serial',
  serialStatus: 'flight.serial.status',
  rules: 'flight.rules',
  violations: 'flight.violations',
  command: 'command',
  telemetry: 'flight.model',
  source: 'flight.source'
};

export default store;
