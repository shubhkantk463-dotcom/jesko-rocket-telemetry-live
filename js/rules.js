/*
 * JESKO Flight Dynamics - flight rules
 * -------------------------------
 * The operator writes his own limits as short sentences, for example:
 *
 *   tilt > 25                     -> WARNING
 *   battery < 20                  -> CRITICAL
 *   if packets 1.5 seconds stop   -> CRITICAL
 *
 * Every rule has a level (yellow = WARNING, red = CRITICAL) and can be
 * switched on or off. When a rule breaks, a banner appears and the event is
 * written to the mission log.
 *
 * Rules are advisory only. Nothing in this module ever sends a command to
 * the vehicle - it only reads the published flight state and reports.
 */

import { store, KEYS } from './shared.js';

export const LEVELS = { WARNING: 'yellow', CRITICAL: 'red' };
/* ready made rules - one click in the panel */
export const PRESET_RULES = [
  { text: 'tilt > 25', level: 'WARNING' },
  { text: 'battery < 20', level: 'CRITICAL' },
  { text: 'if packets 1.5 seconds stop then CRITICAL', level: 'CRITICAL' },
  { text: 'altitude > 5', level: 'WARNING' }
];

export const DEFAULT_LEVEL = 'WARNING';

/* the metrics a rule can talk about */
export const METRICS = [
  { id: 'tilt', label: 'Tilt', unit: 'deg', get: s => num(s.tilt) },
  { id: 'roll', label: 'Roll', unit: 'deg', get: s => num(s.bank) },
  { id: 'pitch', label: 'Pitch', unit: 'deg', get: s => num(s.elev === undefined ? 90 : 90 - s.elev) },
  { id: 'heading', label: 'Heading', unit: 'deg', get: s => num(s.hdg) },
  { id: 'altitude', label: 'Altitude', unit: 'm', get: s => num(s.alt) },
  { id: 'velocity', label: 'Velocity', unit: 'm/s', get: s => num(s.vel) },
  { id: 'vspeed', label: 'Vert speed', unit: 'm/s', get: s => num(s.vs) },
  { id: 'gload', label: 'G-load', unit: 'g', get: s => num(s.g) },
  { id: 'fuel', label: 'Propellant', unit: '%', get: s => num(s.fuelPct === undefined ? 1 : s.fuelPct) * 100 },
  { id: 'battery', label: 'Battery', unit: '%', get: s => s.battPct === undefined ? 100 : num(s.battPct) },
  { id: 'apogee', label: 'Apogee', unit: 'm', get: s => num(s.apogee) },
  { id: 'downrange', label: 'Downrange', unit: 'm', get: s => num(s.downrange) },
  { id: 'badpackets', label: 'Bad packets', unit: 'packets', get: s => num(s.fc && s.fc.bad) },
  { id: 'stall', label: 'Packet stall', unit: 's', get: s => stallSeconds(s) },
  { id: 'phase', label: 'Phase', text: true, get: s => String(s.phase || 'idle').toLowerCase() },
  { id: 'link', label: 'Link', text: true, get: s => String(s.link || 'local').toLowerCase() }
];

function num(v) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return isFinite(n) ? n : 0;
}

function stallSeconds(s) {
  const last = s && s.fc ? s.fc.lastAt : 0;
  if (!last) return 0;
  return Math.max(0, (Date.now() - last) / 1000);
}

const ALIASES = {
  tilt: ['tilt', 'tilt angle', 'lean'],
  roll: ['roll', 'bank', 'bank angle'],
  pitch: ['pitch', 'elevation'],
  heading: ['heading', 'hdg', 'yaw', 'azimuth'],
  altitude: ['altitude', 'alt', 'height'],
  velocity: ['velocity', 'speed', 'vel'],
  vspeed: ['vertical speed', 'vspeed', 'vert speed', 'climb rate'],
  gload: ['g-load', 'gload', 'g load', 'acceleration', 'g'],
  fuel: ['fuel', 'propellant', 'propellant level', 'propellant remaining'],
  battery: ['battery', 'battery level', 'batt', 'soc'],
  apogee: ['apogee', 'max altitude', 'maxalt'],
  downrange: ['downrange', 'range', 'distance'],
  badpackets: ['bad packets', 'badpackets', 'bad packet', 'packet errors', 'corrupt packets'],
  stall: ['packet stall', 'stall', 'packets stall', 'packet stop', 'data stall', 'serial stall'],
  phase: ['phase', 'flight phase', 'stage'],
  link: ['link', 'link state', 'sensor link', 'connection']
};

function metricByName(name) {
  const n = String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  for (const m of METRICS) {
    const list = ALIASES[m.id] || [m.id];
    if (list.indexOf(n) !== -1) return m;
  }
  return null;
}

let ruleSeq = 0;
function nextId() {
  ruleSeq++;
  return 'rule-' + Date.now().toString(36) + '-' + ruleSeq.toString(36);
}

/**
 * Parse one rule written by the operator.
 * Returns { ok: true, rule } or { ok: false, error }.
 */
export function parseRule(text, level) {
  let src = String(text == null ? '' : text).trim();
  if (!src) return { ok: false, error: 'Rule is empty' };

  // optional level at the end: "-> CRITICAL" or "then CRITICAL"
  let lvl = level || DEFAULT_LEVEL;
  const m = src.match(/^(.*?)\s*(?:->|=>|:|then)\s*(WARNING|CRITICAL|YELLOW|RED)\s*$/i);
  if (m) {
    src = m[1].trim();
    const w = m[2].toUpperCase();
    lvl = (w === 'CRITICAL' || w === 'RED') ? 'CRITICAL' : 'WARNING';
  }
  if (!lvl) lvl = DEFAULT_LEVEL;
  lvl = String(lvl).toUpperCase() === 'CRITICAL' ? 'CRITICAL' : 'WARNING';

  // strip a leading "if"
  src = src.replace(/^if\s+/i, '').trim();

  // "packets 1.5 seconds stop" / "data stops for 2 s"
  const stall = src.match(/^(?:packets?|data|serial|link)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\s+(?:stop|stops|stall|stalls)$/i);
  if (stall) {
    return {
      ok: true,
      rule: {
        id: nextId(), text: text.trim(), metric: 'stall', op: '>',
        value: parseFloat(stall[1]), level: lvl, enabled: true
      }
    };
  }

  const cmp = src.match(/^(.*?)\s*(>=|<=|==|!=|>|<)\s*(.+)$/);
  if (!cmp) {
    return { ok: false, error: 'Use "metric operator value", for example "tilt > 25"' };
  }
  const metric = metricByName(cmp[1]);
  if (!metric) {
    return { ok: false, error: 'Unknown metric "' + cmp[1].trim() + '"' };
  }
  const op = cmp[2];
  const rawValue = cmp[3].trim();

  if (metric.text) {
    const v = rawValue.replace(/^["']|["']$/g, '').toLowerCase();
    if (!v) return { ok: false, error: 'Give a value to compare with' };
    if (op === '==' || op === '!=') {
      return {
        ok: true,
        rule: { id: nextId(), text: text.trim(), metric: metric.id, op: op, value: v, level: lvl, enabled: true }
      };
    }
    return { ok: false, error: 'Use "==" or "!=" for ' + metric.label };
  }

  const v = parseFloat(rawValue);
  if (!isFinite(v)) {
    return { ok: false, error: '"' + rawValue + '" is not a number' };
  }
  return {
    ok: true,
    rule: { id: nextId(), text: text.trim(), metric: metric.id, op: op, value: v, level: lvl, enabled: true }
  };
}

export function metricById(id) {
  for (const m of METRICS) if (m.id === id) return m;
  return null;
}

/** evaluate one rule against the current flight state */
export function evaluateRule(rule, state) {
  const m = metricById(rule.metric);
  if (!m) return { triggered: false, value: 0 };
  const value = m.get(state || {});
  let triggered = false;
  if (typeof value === 'string') {
    if (rule.op === '==') triggered = value === rule.value;
    else if (rule.op === '!=') triggered = value !== rule.value;
  } else {
    if (rule.op === '>') triggered = value > rule.value;
    else if (rule.op === '>=') triggered = value >= rule.value;
    else if (rule.op === '<') triggered = value < rule.value;
    else if (rule.op === '<=') triggered = value <= rule.value;
    else if (rule.op === '==') triggered = Math.abs(value - rule.value) < 1e-6;
    else if (rule.op === '!=') triggered = Math.abs(value - rule.value) >= 1e-6;
  }
  return { triggered: triggered, value: value };
}

/** a short human sentence for the rule, used in the banner and the log */
export function describeRule(rule) {
  const m = metricById(rule.metric);
  const label = m ? m.label : rule.metric;
  const unit = m && m.unit ? ' ' + m.unit : '';
  const v = typeof rule.value === 'number' ? rule.value : rule.value;
  return label + ' ' + rule.op + ' ' + v + unit;
}

export function ruleLabel(rule) {
  const m = metricById(rule.metric);
  const unit = m && m.unit ? ' ' + m.unit : '';
  const val = typeof rule.value === 'number' ? rule.value : rule.value;
  return m ? m.label + ' ' + rule.op + ' ' + val + unit : rule.text;
}

/**
 * The engine holds the rule list, watches the flight state and reports the
 * rules that are broken. It never sends commands to the vehicle.
 */
export class RulesEngine {
  constructor(opts) {
    opts = opts || {};
    this.rules = [];
    this.active = new Map();
    this.onBreak = opts.onBreak || function () {};
    this.onClear = opts.onClear || function () {};
    this.onChange = opts.onChange || function () {};
  }

  setRules(rules) {
    this.rules = (rules || []).map(normalizeRule).filter(Boolean);
    this.onChange(this.listRules());
  }

  listRules() { return this.rules.slice(); }

  update(state) {
    for (const rule of this.rules) {
      if (!rule.enabled) {
        if (this.active.has(rule.id)) {
          const v = this.active.get(rule.id);
          this.active.delete(rule.id);
          this.onClear(v);
        }
        continue;
      }
      const res = evaluateRule(rule, state);
      const was = this.active.get(rule.id);
      if (res.triggered && !was) {
        const v = {
          id: rule.id, rule: rule, level: rule.level, color: LEVELS[rule.level] || 'yellow',
          value: res.value, text: describeRule(rule), at: Date.now()
        };
        this.active.set(rule.id, v);
        this.onBreak(v);
      } else if (res.triggered && was) {
        was.value = res.value;
      } else if (!res.triggered && was) {
        this.active.delete(rule.id);
        this.onClear(was);
      }
    }
  }

  list() { return Array.from(this.active.values()); }
  worst() {
    const l = this.list();
    for (const v of l) if (v.level === 'CRITICAL') return v;
    return l[0] || null;
  }
}

/** keep a stored rule usable even if it was written by hand */
export function normalizeRule(r) {
  if (!r) return null;
  if (typeof r === 'string') {
    const p = parseRule(r);
    return p.ok ? p.rule : null;
  }
  const m = metricById(r.metric);
  if (!m) return null;
  const op = ['>', '>=', '<', '<=', '==', '!='].indexOf(r.op) !== -1 ? r.op : '>';
  let value = r.value;
  if (m.text) {
    value = String(value == null ? '' : value).toLowerCase();
    if (!value) return null;
  } else {
    value = num(value);
  }
  return {
    id: r.id || nextId(),
    text: String(r.text || '').trim() || (m.label + ' ' + op + ' ' + value),
    metric: r.metric, op: op, value: value,
    level: String(r.level || DEFAULT_LEVEL).toUpperCase() === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
    enabled: r.enabled === undefined ? true : !!r.enabled
  };
}

/* ---------------- storage ---------------- */
export function loadRules() {
  const raw = store.get(KEYS.rules, null);
  if (!raw) return [];
  return (Array.isArray(raw) ? raw : []).map(normalizeRule).filter(Boolean);
}

export function saveRules(rules) {
  const clean = (rules || []).map(normalizeRule).filter(Boolean);
  store.set(KEYS.rules, clean);
  return clean;
}