/*
 * Predicted flight analysis.
 *
 * Reads a simulation CSV (OpenRocket export, or a flight CSV recorded by this
 * ground station), works out on its own which column holds time, altitude,
 * velocity, thrust and mass, and then compares the predicted track with the
 * flight that was actually flown.
 *
 * Column matching is deliberately forgiving: headers may carry units
 * ("Altitude (m)"), underscores ("alt_m") or different word orders. When a
 * needed column cannot be found the panel says exactly what is missing and
 * what to do about it, in plain language.
 */

/* groups are checked in this order, so the specific ones win */
const ALIASES = [
  { key: 'time',       label: 'Time',             primary: ['time', 'sim time', 'mission elapsed time', 'elapsed time', 'met', 't s', 'time s'], extra: ['t'] },
  { key: 'altitude',   label: 'Altitude',         primary: ['altitude', 'alt', 'height', 'height above ground'], extra: ['alt m', 'altitude m', 'altitude ft', 'position z', 'vertical position', 'z'] },
  { key: 'vVertical',  label: 'Vertical velocity', primary: ['vertical velocity', 'velocity vertical', 'v vertical', 'vertical speed', 'velocity z', 'z velocity', 'vz', 'vel z', 'vs'], extra: ['vs ms', 'vertical velocity m s'] },
  { key: 'velocity',   label: 'Velocity',        primary: ['velocity', 'speed', 'total velocity', 'v', 'vel ms'], extra: ['velocity m s', 'speed m s', 'horizontal velocity', 'velocity horizontal', 'v horizontal', 'vx'] },
  { key: 'thrust',     label: 'Thrust',          primary: ['thrust', 'motor thrust', 'engine thrust'], extra: ['thrust n', 'thrust force', 'thrust n newton'] },
  { key: 'mass',       label: 'Mass',            primary: ['mass', 'total mass', 'vehicle mass', 'wet mass'], extra: ['mass kg', 'm'] },
  { key: 'accel',      label: 'Acceleration',    primary: ['acceleration', 'accel'], extra: ['acceleration m s 2', 'a'] },
  { key: 'angle',      label: 'Angle',           primary: ['angle', 'attitude', 'flight path angle'], extra: ['direction', 'tilt'] }
];

/* columns we cannot do without */
const REQUIRED = ['time', 'altitude'];

/* words that are only a unit, so they can be dropped from a header */
const UNITS = new Set(['m', 's', 'ms', 'sec', 'secs', 'second', 'seconds', 'kg', 'g', 'n', 'kn',
  'k', 'deg', 'degree', 'degrees', 'rad', 'radians', 'm/s', 'm/s2', 'm/s^2', 'm/s s',
  'ft', 'lb', 'pa', 'bar', 'psi', 'percent', 'n s', 'count', 'samples', 'sample', 'px']);

function isUnitish(text) {
  const t = text.toLowerCase().trim();
  if (!t) return true;
  if (/[0-9]/.test(t)) return true;                 // has a number -> unit or scale
  const flat = t.replace(/[\s^\/*]/g, '');
  if (UNITS.has(flat)) return true;
  return UNITS.has(t.replace(/[\s]+/g, ' '));
}

/**
 * Header -> plain words. Units in brackets are dropped, descriptors such as
 * "(vertical)" are kept, so 'Velocity (vertical) (m/s)' still reads as
 * 'velocity vertical'.
 */
function normHeader(h) {
  let s = String(h == null ? '' : h).toLowerCase();
  s = s.replace(/\(([^)]*)\)/g, function (m, inner) {
    return isUnitish(inner) ? ' ' : ' ' + inner + ' ';
  });
  s = s.replace(/[[\]]/g, ' ')
       .replace(/[_\-.]/g, ' ')
       .replace(/[^a-z0-9 ]+/g, ' ')
       .replace(/\s+/g, ' ')
       .trim();
  return s;
}

function num(v) {
  if (v === null || v === undefined) return NaN;
  const s = String(v).trim().replace(/,/g, '');
  if (!s) return NaN;
  const n = parseFloat(s);
  // infinity / NaN written into the file must not leak into the charts
  return isFinite(n) ? n : NaN;
}

function wordSet(s) {
  return s.split(' ').filter(Boolean);
}

/*
 * Score how well a header matches a group of names.
 * An exact match wins outright. Otherwise the longest alias that appears as a
 * whole word sequence scores, and very short aliases (one or two letters) only
 * count on an exact match so they cannot grab the wrong column.
 */
function aliasScore(hNorm, group) {
  // an exact primary name is the strongest signal (e.g. 'Altitude')
  for (const alias of group.primary) {
    if (hNorm === alias) return 2000 + alias.length;
  }
  // then the name appearing inside the header, primary names first
  let best = 0;
  for (const alias of group.primary) {
    if (alias.length < 3) continue;
    if (hasWords(hNorm, alias) && 1000 + alias.length > best) best = 1000 + alias.length;
  }
  for (const alias of group.extra) {
    if (hNorm === alias) return 900 + alias.length;
  }
  for (const alias of group.extra) {
    if (alias.length < 3) continue;
    if (hasWords(hNorm, alias) && alias.length > best) best = alias.length;
  }
  return best;
}

/* does the header contain the alias as a whole word sequence? */
function hasWords(hNorm, alias) {
  const a = alias.split(' ');
  const h = wordSet(hNorm);
  for (let i = 0; i + a.length <= h.length; i++) {
    let ok = true;
    for (let j = 0; j < a.length; j++) if (h[i + j] !== a[j]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

/**
 * Work out which column is which.
 * Returns { map, matched, missing, unknown }
 */
export function detectColumns(headers) {
  const norm = headers.map(normHeader);
  const used = new Array(headers.length).fill(false);
  const map = {};

  for (const group of ALIASES) {
    let best = -1, bestScore = 0;
    for (let i = 0; i < headers.length; i++) {
      if (used[i]) continue;
      const score = aliasScore(norm[i], group);
      if (score <= 0) continue;
      // an exact name always beats a name that merely contains the words
      if (score > bestScore) { best = i; bestScore = score; }
    }
    if (best >= 0) {
      used[best] = true;
      map[group.key] = { index: best, header: headers[best], label: group.label };
    }
  }

  const matched = Object.keys(map).map(k => map[k]);
  const missing = [];
  for (const key of REQUIRED) {
    if (!map[key]) {
      const g = ALIASES.find(a => a.key === key);
      missing.push(g ? g.label : key);
    }
  }
  const unknown = headers.filter((h, i) => !used[i] && String(h).trim() !== '');
  return { map, matched, missing, unknown };
}

/**
 * Parse a CSV text into headers + numeric rows.
 * Comment lines (#) and event rows are skipped.
 */
export function parseCSV(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const clean = lines.filter(l => l.trim() !== '' && !/^\s*[#%]/.test(l));
  if (!clean.length) return { headers: [], rows: [], events: [], error: 'The file is empty.' };

  /* find the header row: the first line whose fields are not all numbers */
  let headIdx = 0;
  for (let i = 0; i < Math.min(clean.length, 6); i++) {
    const f = splitLine(clean[i]);
    const numeric = f.filter(x => !isNaN(num(x))).length;
    if (numeric < Math.max(1, f.length - 1)) { headIdx = i; break; }
    if (i === 5) headIdx = i;
  }

  const headers = splitLine(clean[headIdx]).map(h => h.trim().replace(/^"|"$/g, ''));
  const rows = [], events = [];
  for (let i = headIdx + 1; i < clean.length; i++) {
    const f = splitLine(clean[i]);
    const vals = f.map(num);
    const anyNum = vals.some(v => !isNaN(v));
    if (!anyNum) { events.push(f.join(' ').trim()); continue; }
    rows.push(vals);
  }
  return { headers, rows, events, error: null };
}

function splitLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { q = !q; continue; }
    if (c === ',' && !q) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * Build a track (time / altitude / velocity arrays) from parsed CSV + mapping.
 */
export function buildTrack(parsed, mapping) {
  const t = [], alt = [], vel = [], thrust = [], mass = [];
  for (const row of parsed.rows) {
    const ti = mapping.map.time ? row[mapping.map.time.index] : NaN;
    if (isNaN(ti)) continue;
    const a = mapping.map.altitude ? row[mapping.map.altitude.index] : NaN;
    const v = mapping.map.velocity ? row[mapping.map.velocity.index]
              : (mapping.map.vVertical ? row[mapping.map.vVertical.index] : NaN);
    t.push(ti);
    alt.push(isNaN(a) ? NaN : a);
    vel.push(isNaN(v) ? NaN : v);
    thrust.push(mapping.map.thrust ? row[mapping.map.thrust.index] : NaN);
    mass.push(mapping.map.mass ? row[mapping.map.mass.index] : NaN);
  }
  const T = [], A = [], V = [], TH = [], M = [];
  for (let i = 0; i < t.length; i++) {
    if (isNaN(alt[i])) continue;
    T.push(t[i]); A.push(alt[i]); V.push(vel[i]); TH.push(thrust[i]); M.push(mass[i]);
  }
  return { t: T, alt: A, vel: V, thrust: TH, mass: M };
}

function maxOf(arr) {
  let m = -Infinity;
  for (const v of arr) if (isFinite(v) && v > m) m = v;
  return m === -Infinity ? null : m;
}

function lastOf(arr) {
  for (let i = arr.length - 1; i >= 0; i--) if (isFinite(arr[i])) return arr[i];
  return null;
}

/**
 * Compare a predicted track with the recorded one.
 */
export function compareTracks(predicted, actual) {
  const pApo = maxOf(predicted.alt);
  const aApo = maxOf(actual.alt);
  const pSpd = maxOf(predicted.vel.map(v => Math.abs(v)));
  const aSpd = maxOf(actual.vel.map(v => Math.abs(v)));
  const pEnd = lastOf(predicted.alt);
  const aEnd = lastOf(actual.alt);

  function diff(a, b) {
    if (a === null || b === null || !a) return null;
    return ((b - a) / Math.abs(a)) * 100;
  }

  return {
    apogee: { predicted: pApo, actual: aApo, diff: diff(pApo, aApo) },
    maxSpeed: { predicted: pSpd, actual: aSpd, diff: diff(pSpd, aSpd) },
    endAlt: { predicted: pEnd, actual: aEnd },
    predictedDuration: predicted.t.length ? predicted.t[predicted.t.length - 1] : null,
    actualDuration: actual.t.length ? actual.t[actual.t.length - 1] : null
  };
}

/* ------------------------------------------------------------------ */
/* overlay chart: two tracks on one set of axes                       */
/* ------------------------------------------------------------------ */

export class DualChart {
  constructor(canvas, opts) {
    opts = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.label = opts.label || '';
    this.unit = opts.unit || '';
    this.colorA = opts.colorA || '#4fd8ff';
    this.colorB = opts.colorB || '#ffb648';
    this.nameA = opts.nameA || 'Predicted';
    this.nameB = opts.nameB || 'Recorded';
    this.a = { t: [], y: [] };
    this.b = { t: [], y: [] };
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || 320;
    const h = this.canvas.clientHeight || 120;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w; this.h = h;
  }

  set(a, b) {
    this.a = a || { t: [], y: [] };
    this.b = b || { t: [], y: [] };
  }

  draw() {
    const ctx = this.ctx, w = this.w, h = this.h;
    ctx.clearRect(0, 0, w, h);
    const padL = 34, padB = 18, padT = 10, padR = 6;
    const pw = w - padL - padR, ph = h - padT - padB;

    const all = [];
    this.a.y.forEach(v => { if (!isNaN(v)) all.push(v); });
    this.b.y.forEach(v => { if (!isNaN(v)) all.push(v); });
    let tMax = 0;
    this.a.t.forEach(v => { if (!isNaN(v) && v > tMax) tMax = v; });
    this.b.t.forEach(v => { if (!isNaN(v) && v > tMax) tMax = v; });
    if (!all.length) {
      ctx.fillStyle = 'rgba(140,180,220,0.55)';
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('NO DATA', w / 2, h / 2);
      return;
    }
    let yMin = Math.min.apply(null, all), yMax = Math.max.apply(null, all);
    if (yMax - yMin < 1e-3) { yMax += 1; yMin -= 1; }
    const pad = (yMax - yMin) * 0.12;
    yMax += pad; yMin -= pad;

    const X = t => padL + (t / (tMax || 1)) * pw;
    const Y = v => padT + ph - ((v - yMin) / (yMax - yMin)) * ph;

    ctx.strokeStyle = 'rgba(120,170,220,0.13)';
    ctx.lineWidth = 1;
    ctx.fillStyle = 'rgba(120,160,200,0.75)';
    ctx.font = '600 8px ui-monospace, monospace';
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const v = yMin + (yMax - yMin) * (i / 4);
      const y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText(fmtNum(v), padL - 4, y + 3);
    }
    ctx.textAlign = 'center';
    for (let i = 0; i <= 4; i++) {
      const t = tMax * (i / 4);
      ctx.fillText(fmtNum(t), X(t), h - 4);
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(120,160,200,0.6)';
    ctx.fillText(this.label, 2, h - 4);
    ctx.textAlign = 'right';
    ctx.fillText(this.unit, w - 2, h - 4);

    const line = (track, color, width) => {
      if (!track.y.length) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < track.y.length; i++) {
        const v = track.y[i];
        if (isNaN(v)) { started = false; continue; }
        const x = X(track.t[i]), y = Y(v);
        if (!started) { ctx.moveTo(x, y); started = true; }
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    line(this.b, this.colorB, 1.6);
    line(this.a, this.colorA, 1.8);

    const lw = ctx.measureText(this.nameA).width + 16;
    const lx = w - padR - lw - 4, ly = padT + 8;
    ctx.font = '600 8px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = this.colorA;
    ctx.fillRect(lx, ly - 3, 8, 3);
    ctx.fillStyle = 'rgba(200,225,245,0.85)';
    ctx.fillText(this.nameA, lx + 12, ly);
    ctx.fillStyle = this.colorB;
    ctx.fillRect(lx, ly + 7, 8, 3);
    ctx.fillStyle = 'rgba(200,225,245,0.85)';
    ctx.fillText(this.nameB, lx + 12, ly + 10);
  }
}

export function fmtNum(v) {
  const a = Math.abs(v);
  if (a >= 1000) return (v / 1000).toFixed(1) + 'k';
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  return v.toFixed(2);
}
