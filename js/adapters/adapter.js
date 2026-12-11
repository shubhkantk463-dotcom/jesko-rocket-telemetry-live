/*
 * JESKO Flight Dynamics - Device Adapter System
 * The box that ties it together
 * ----------------------------------------------------
 *
 *   transport  ->  raw frame  ->  parser  ->  common model  ->  panels
 *
 * A transport is the way the data arrives (phone, simulator, serial
 * device, CSV replay). A parser is the language of one flight computer.
 * The common model is the single shape every panel reads.
 *
 * The ground station picks the source with the Data Source list. If the
 * chosen source has no data yet, the system falls back to another one and
 * says so - the rocket never stops flying because a cable was pulled.
 */
import { MODEL_FIELDS, makeSample } from './model.js';
import { getParser, detectParser, listParsers } from './parsers/registry.js';

/* the data sources, in the order they are shown in the list */
export const SOURCES = [
  { id: 'phone', label: 'Phone Sensor' },
  { id: 'simulator', label: 'Simulator' },
  { id: 'serial', label: 'Serial Device' },
  { id: 'csv', label: 'CSV Replay' }
];

/* when the chosen source is quiet, try these in this order */
const FALLBACK = {
  phone: ['phone', 'serial', 'csv', 'simulator'],
  serial: ['serial', 'phone', 'simulator'],
  csv: ['csv', 'simulator'],
  simulator: ['simulator']
};

/* these fields belong to the vehicle, not to the device */
const VEHICLE_FIELDS = ['t', 'state', 'pitch', 'roll', 'yaw'];

export class DeviceAdapterSystem {
  constructor(opts) {
    opts = opts || {};
    this.model = opts.model;
    this.physics = opts.physics || function () { return {}; };
    this.onStatus = opts.onStatus || function () {};
    this.onSample = opts.onSample || function () {};

    this.transports = new Map();
    this.order = [];
    this.samples = {};
    this.headers = {};
    this.headerParser = {};

    this.source = opts.source || 'phone';
    this.parser = opts.parser || 'auto';

    this.good = 0;
    this.bad = 0;
    this.lastError = '';
    this.parserUsed = '';
    this.activeId = 'simulator';
    this.fallback = false;
  }

  /* ---------------- setup ---------------- */

  /** add one transport - one line is enough */
  addSource(transport) {
    if (!transport || !transport.id) throw new Error('a transport needs an id');
    this.transports.set(transport.id, transport);
    if (this.order.indexOf(transport.id) === -1) this.order.push(transport.id);
    return transport;
  }

  /** the parser list for the Data Source list */
  parserList() {
    const list = [{ name: 'auto', label: 'Auto detect' }];
    listParsers().forEach(function (p) { list.push({ name: p.name, label: p.label || p.name }); });
    return list;
  }

  setSource(id) {
    if (id === this.source) return;
    this.source = id;
    this.status();
  }

  setParser(name) {
    this.parser = name || 'auto';
    this.status();
  }

  /* ---------------- the pipeline ---------------- */

  /**
   * The parser that would read this line.
   * With "auto" the line is matched against every registered parser.
   */
  parserFor(line, sourceId) {
    if (sourceId && this.headerParser[sourceId]) return this.headerParser[sourceId];
    if (this.parser !== 'auto') return getParser(this.parser);
    return detectParser(line);
  }

  /**
   * One raw line arrived from a transport.
   * It goes through the parser and lands in the common model.
   */
  feed(raw, sourceId) {
    const id = sourceId || this.activeId;
    const line = String(raw == null ? '' : raw).trim();
    if (!line) return null;

    let parser = null;
    if (this.parser !== 'auto') {
      parser = getParser(this.parser);
      if (!parser) {
        this.bad++;
        this.lastError = 'parser "' + this.parser + '" is not registered';
        this.status();
        return null;
      }
    } else if (this.headerParser[id]) {
      /* the file told us its format with its header row */
      parser = this.headerParser[id];
    } else {
      parser = detectParser(line);
      if (!parser) {
        this.bad++;
        this.lastError = 'no parser recognised this line';
        this.status();
        return null;
      }
    }


    /* a header row is remembered, not counted as a bad packet */
    if (parser.isHeader && parser.isHeader(line)) {
      this.headers[id] = line;
      this.headerParser[id] = parser;
      return null;
    }

    let res = null;
    try {
      res = parser.parse(line, this.headers[id] ? this.headers[id].split(',') : null);
    } catch (e) {
      this.bad++;
      this.lastError = 'the parser failed on this line';
      this.status();
      return null;
    }
    if (!res || !res.sample) {
      this.bad++;
      this.lastError = 'the parser could not read this line';
      this.status();
      return null;
    }

    this.good++;
    this.lastError = '';
    this.parserUsed = parser.name;
    this.samples[id] = res.sample;
    this.status();
    return res.sample;
  }

  /** which transport is live right now */
  resolve() {
    const chain = FALLBACK[this.source] || [this.source, 'simulator'];
    for (let i = 0; i < chain.length; i++) {
      const tr = this.transports.get(chain[i]);
      if (tr && tr.hasData()) {
        this.fallback = chain[i] !== this.source;
        return { id: chain[i], transport: tr };
      }
    }
    this.fallback = false;
    return null;
  }

  /**
   * Fill the common model. Called every frame.
   * The device values win, the vehicle values fill the gaps.
   */
  tick() {
    const active = this.resolve();
    this.activeId = active ? active.id : 'simulator';

    const device = this.samples[this.activeId] || null;
    const physics = this.physics() || {};
    const merged = {};

    MODEL_FIELDS.forEach(function (f) {
      const dv = device ? device[f] : null;
      const pv = physics[f];
      if (VEHICLE_FIELDS.indexOf(f) !== -1) {
        merged[f] = (pv !== undefined && pv !== null) ? pv : dv;
      } else {
        merged[f] = (dv !== null && dv !== undefined) ? dv : (pv !== undefined ? pv : null);
      }
    });

    const extra = Object.assign({}, physics.extra || {}, (device && device.extra) || {});
    if (device && device.state) extra.device_state = device.state;
    merged.extra = extra;

    this.model.set(merged, extra);
    this.onSample(merged);
    return merged;
  }

  /** the live sample of one source (used to steer the vehicle) */
  sampleOf(id) { return this.samples[id] || null; }

  /** the transport that is live */
  transport() {
    const t = this.transports.get(this.activeId);
    return t || null;
  }

  /** the sample a source has, with the fields the vehicle needs */
  readingOf(id) {
    const s = this.samples[id];
    if (!s) return null;
    if (s.t === null || s.alt_m === null || s.vel_ms === null || s.pitch === null) return null;
    return {
      t: s.t, alt: s.alt_m, vel: s.vel_ms,
      pitch: s.pitch,
      roll: (s.roll === null || s.roll === undefined) ? 0 : s.roll,
      yaw: (s.yaw === null || s.yaw === undefined) ? 0 : s.yaw,
      batt: (s.extra && s.extra.batt_pct !== undefined) ? s.extra.batt_pct : undefined
    };
  }

  /** one line for the status line of the ground station */
  status() {
    const active = this.resolve();
    const activeId = active ? active.id : 'simulator';
    const src = this.source;
    const label = (SOURCES.filter(function (s) { return s.id === src; })[0] || {}).label || src;
    const tr = this.transports.get(activeId);
    let text = label;
    if (active && active.id !== src && tr) text += ' - ' + tr.label + ' is carrying the flight';
    else if (tr) text += ' - ' + tr.status();
    if (this.parser === 'auto') text += ' - parser ' + (this.parserUsed || 'none yet');
    else text += ' - parser ' + this.parser;
    if (this.lastError) text += ' - ' + this.lastError;
    this.onStatus({ text: text, source: src, active: this.activeId, fallback: this.fallback, good: this.good, bad: this.bad });
    return text;
  }
}
