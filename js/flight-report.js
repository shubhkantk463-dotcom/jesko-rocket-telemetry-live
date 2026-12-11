/*
 * JESKO Flight Dynamics - one page flight report
 *
 * After the flight the operator presses "Generate Flight Report" and gets a
 * clean sheet: rocket name, the numbers of the flight, a phase timeline,
 * every alarm and the altitude / velocity graphs.
 *
 * The sheet is printed straight from the browser, so "Save as PDF" gives a
 * PDF file that a teacher or a judge can read. The wording is kept simple on
 * purpose.
 *
 * The data comes from the shared store, so the report can be made from the
 * flight dashboard or from the mission control wall - both see the same
 * flight.
 */
import { store, KEYS } from './shared.js';
import { DEFAULT_CONFIG } from './config.js';

const $ = id => document.getElementById(id);

/* plain words for every phase the vehicle can be in */
const PHASE_TEXT = {
  countdown: 'Countdown - final checks on the pad',
  flight: 'Powered flight - engine burning',
  coast: 'Coast - propellant used up, no thrust',
  apogee: 'Apogee - highest point, chute opens',
  descent: 'Descent - coming back down under the chute',
  landed: 'Landed - back on the ground',
  crashed: 'Hard impact - the vehicle was damaged',
  idle: 'On the pad - waiting for launch'
};

const PHASE_COLOR = {
  countdown: '#94a3b8', flight: '#dc2626', coast: '#d97706', apogee: '#16a34a',
  descent: '#2563eb', landed: '#0d9488', crashed: '#b91c1c', idle: '#64748b'
};

const FLY_PHASES = ['flight', 'coast', 'apogee', 'descent'];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}

function fmtTime(t) {
  const v = Math.max(0, Number(t) || 0);
  const m = Math.floor(v / 60);
  const s = v - m * 60;
  return (m > 0 ? String(m).padStart(2, '0') + ':' : '') + s.toFixed(1).padStart(4, '0');
}

function fmtSpan(t) {
  const v = Math.max(0, Number(t) || 0);
  if (v < 60) return v.toFixed(1) + ' s';
  const m = Math.floor(v / 60), s = v - m * 60;
  return m + ' min ' + s.toFixed(1) + ' s';
}

function fmtDate(d) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear() + ', ' +
    String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

export function mountFlightReport(opts) {
  opts = opts || {};
  const root = $('flightReport');
  const btn = $('btnFlightReport');
  const statusEl = $('reportState');
  if (!root) return null;

  /* everything we remember about the flight that is running now */
  const rec = {
    samples: [],
    maxAlt: 0, maxVel: 0, maxG: 0, maxDown: 0,
    phases: [],
    burn: 0,
    events: [],
    vehicle: 'JESKO-II',
    cfg: null,
    flown: false,
    lastT: null,
    landing: ''
  };

  function resetRecord() {
    rec.samples.length = 0;
    rec.phases.length = 0;
    rec.maxAlt = 0; rec.maxVel = 0; rec.maxG = 0; rec.maxDown = 0;
    rec.burn = 0; rec.flown = false; rec.lastT = null; rec.landing = '';
  }

  /* the flight state is published every frame by the page that runs the sim */
  store.subscribe(KEYS.flight, function (st) {
    if (!st) return;
    if (st.phase === 'countdown') resetRecord();
    if (FLY_PHASES.indexOf(st.phase) === -1) {
      if ((st.phase === 'landed' || st.phase === 'crashed') && rec.flown) {
        rec.landing = st.phase === 'landed' ? 'Soft landing' : 'Hard impact';
      }
      return;
    }
    rec.flown = true;
    const t = Number(st.t) || 0;
    const dt = (rec.lastT === null) ? 0 : Math.max(0, t - rec.lastT);
    rec.lastT = t;

    if (rec.samples.length === 0 || t - rec.samples[rec.samples.length - 1].t >= 0.05) {
      rec.samples.push({ t: t, alt: Number(st.alt) || 0, vel: Number(st.vel) || 0, g: Number(st.g) || 0 });
      if (rec.samples.length > 3000) decimate();
    }
    if (dt > 0 && Number(st.thrust) > 0) rec.burn += dt;
    if (Number(st.alt) > rec.maxAlt) rec.maxAlt = Number(st.alt);
    if (Number(st.vel) > rec.maxVel) rec.maxVel = Number(st.vel);
    if (Number(st.g) > rec.maxG) rec.maxG = Number(st.g);
    if (Number(st.downrange) > rec.maxDown) rec.maxDown = Number(st.downrange);

    const lastPhase = rec.phases.length ? rec.phases[rec.phases.length - 1].phase : '';
    if (st.phase !== lastPhase) rec.phases.push({ phase: st.phase, t: t });
  });

  /* keep the sample list small but keep the shape of the curve */
  function decimate() {
    const keep = [];
    for (let i = 0; i < rec.samples.length; i += 2) keep.push(rec.samples[i]);
    rec.samples.length = 0;
    rec.samples.push.apply(rec.samples, keep);
  }

  /* mission log entries (alarms, warnings, rule breaks) */
  store.subscribe(KEYS.events, function (v) {
    if (!v || !v.items) return;
    rec.events = v.items.slice();
  });

  /* the vehicle that flew */
  store.subscribe(KEYS.config, function (v) {
    if (!v || !v.vehicle) return;
    rec.cfg = v.vehicle;
    rec.vehicle = v.vehicle.name || 'JESKO-II';
  });

  function currentVehicle() {
    const v = store.get(KEYS.config, null);
    if (v && v.vehicle) {
      rec.cfg = v.vehicle;
      rec.vehicle = v.vehicle.name || 'JESKO-II';
    } else if (!rec.cfg) {
      /* nothing saved yet - show the vehicle that is loaded right now */
      rec.cfg = DEFAULT_CONFIG;
      rec.vehicle = DEFAULT_CONFIG.name;
    }
    return rec.cfg;
  }

  /* ---------------- building the sheet ---------------- */

  function stat(label, value, unit) {
    const box = el('div', 'rp-stat');
    box.appendChild(el('span', 'rp-stat-l', label));
    box.appendChild(el('b', 'rp-stat-v', value));
    if (unit) box.appendChild(el('i', 'rp-stat-u', unit));
    return box;
  }

  function phaseDuration(p, i) {
    const next = rec.phases[i + 1];
    if (!next) {
      const last = rec.samples.length ? rec.samples[rec.samples.length - 1].t : p.t;
      return Math.max(0, last - p.t);
    }
    return Math.max(0, next.t - p.t);
  }

  function phaseTotal() {
    let total = 0;
    rec.phases.forEach(function (p, i) { total += phaseDuration(p, i); });
    return total;
  }

  function flightSpan() {
    if (rec.samples.length < 2) return 0;
    return rec.samples[rec.samples.length - 1].t - rec.samples[0].t;
  }

  function buildSheet() {
    const sheet = el('div', 'report-sheet');

    /* header */
    const head = el('div', 'rp-head');
    const hl = el('div', 'rp-head-l');
    hl.appendChild(el('div', 'rp-logo', 'JS'));
    const ht = el('div', 'rp-head-t');
    ht.appendChild(el('h1', null, 'Flight Report'));
    ht.appendChild(el('p', null, 'JESKO Flight Dynamics - Ground Station'));
    hl.appendChild(ht);
    head.appendChild(hl);
    const hr = el('div', 'rp-head-r');
    const rows = [
      ['Vehicle', rec.vehicle],
      ['Date', fmtDate(new Date())],
      ['Result', rec.landing || (rec.flown ? 'Flight in progress' : 'No flight recorded')]
    ];
    rows.forEach(function (r) {
      const d = el('div', 'rp-head-row');
      d.appendChild(el('span', null, r[0]));
      d.appendChild(el('b', null, r[1]));
      hr.appendChild(d);
    });
    head.appendChild(hr);
    sheet.appendChild(head);

    /* the numbers that matter */
    const nums = el('div', 'rp-stats');
    nums.appendChild(stat('Max altitude', rec.maxAlt.toFixed(1), 'm'));
    nums.appendChild(stat('Max speed', rec.maxVel.toFixed(1), 'm/s'));
    nums.appendChild(stat('Max G-load', rec.maxG.toFixed(2), 'g'));
    nums.appendChild(stat('Burn time', rec.burn.toFixed(1), 's'));
    nums.appendChild(stat('Max downrange', rec.maxDown.toFixed(0), 'm'));
    nums.appendChild(stat('Flight duration', fmtSpan(flightSpan()), ''));
    sheet.appendChild(nums);

    /* vehicle */
    const cfg = currentVehicle() || {};
    const vs = el('section', 'rp-block');
    vs.appendChild(el('h2', null, 'Vehicle'));
    const vt = el('div', 'rp-grid');
    const cells = [
      ['Name', rec.vehicle],
      ['Dry mass', cfg.dryMass !== undefined ? Number(cfg.dryMass).toFixed(1) + ' kg' : '-'],
      ['Propellant', cfg.propellantMass !== undefined ? Number(cfg.propellantMass).toFixed(1) + ' kg' : '-'],
      ['Thrust', cfg.thrust !== undefined ? Number(cfg.thrust).toFixed(0) + ' N' : '-'],
      ['Planned burn', cfg.burnTime !== undefined ? Number(cfg.burnTime).toFixed(1) + ' s' : '-'],
      ['Safe tilt', cfg.safeTiltLimit !== undefined ? Number(cfg.safeTiltLimit).toFixed(0) + ' deg' : '-']
    ];
    cells.forEach(function (r) {
      const c = el('div', 'rp-cell');
      c.appendChild(el('span', null, r[0]));
      c.appendChild(el('b', null, r[1]));
      vt.appendChild(c);
    });
    vs.appendChild(vt);
    sheet.appendChild(vs);

    /* phase timeline */
    const ps = el('section', 'rp-block');
    ps.appendChild(el('h2', null, 'Flight phases'));
    if (!rec.phases.length) {
      ps.appendChild(el('p', 'rp-note', 'No phase was recorded - the vehicle did not fly.'));
    } else {
      const bar = el('div', 'rp-timeline');
      rec.phases.forEach(function (p, i) {
        const dur = phaseDuration(p, i);
        const seg = el('div', 'rp-seg');
        seg.style.flexGrow = String(Math.max(0.12, dur));
        seg.style.background = PHASE_COLOR[p.phase] || '#64748b';
        seg.title = p.phase + ' - ' + dur.toFixed(1) + ' s';
        seg.appendChild(el('span', null, p.phase.toUpperCase()));
        seg.appendChild(el('small', null, dur.toFixed(1) + ' s'));
        bar.appendChild(seg);
      });
      ps.appendChild(bar);
      const list = el('div', 'rp-phases');
      rec.phases.forEach(function (p, i) {
        const row = el('div', 'rp-phase-row');
        const dot = el('span', 'rp-dot');
        dot.style.background = PHASE_COLOR[p.phase] || '#64748b';
        row.appendChild(dot);
        row.appendChild(el('b', 'rp-phase-name', p.phase.toUpperCase()));
        row.appendChild(el('span', 'rp-phase-start', 'start T+' + p.t.toFixed(1) + ' s'));
        row.appendChild(el('span', 'rp-phase-dur', phaseDuration(p, i).toFixed(1) + ' s'));
        row.appendChild(el('span', 'rp-phase-text', PHASE_TEXT[p.phase] || p.phase));
        list.appendChild(row);
      });
      ps.appendChild(list);
      ps.appendChild(el('p', 'rp-note', 'Total flight time: ' + phaseTotal().toFixed(1) + ' s'));
    }
    sheet.appendChild(ps);

    /* graphs */
    const gs = el('section', 'rp-block');
    gs.appendChild(el('h2', null, 'Altitude and speed'));
    const gwrap = el('div', 'rp-charts');
    const c1 = el('canvas', 'rp-chart');
    c1.width = 1800; c1.height = 460;
    const c2 = el('canvas', 'rp-chart');
    c2.width = 1800; c2.height = 460;
    const g1 = el('div', 'rp-chart-box');
    g1.appendChild(el('span', 'rp-chart-t', 'Altitude (m) against time (s)'));
    g1.appendChild(c1);
    const g2 = el('div', 'rp-chart-box');
    g2.appendChild(el('span', 'rp-chart-t', 'Speed (m/s) against time (s)'));
    g2.appendChild(c2);
    gwrap.appendChild(g1);
    gwrap.appendChild(g2);
    gs.appendChild(gwrap);
    sheet.appendChild(gs);
    drawChart(c1, rec.samples.map(function (s) { return { t: s.t, v: s.alt }; }), '#2563eb', 'm');
    drawChart(c2, rec.samples.map(function (s) { return { t: s.t, v: s.vel }; }), '#0d9488', 'm/s');

    /* alarms */
    const as = el('section', 'rp-block');
    as.appendChild(el('h2', null, 'Alarms and events'));
    const events = rec.events.slice().sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
    if (!events.length) {
      as.appendChild(el('p', 'rp-note', 'No alarms were raised during this flight.'));
    } else {
      const ul = el('div', 'rp-events');
      const MAX_EVENTS = 18;
      events.slice(0, MAX_EVENTS).forEach(function (e) {
        const row = el('div', 'rp-event rp-' + (e.kind || 'info'));
        row.appendChild(el('span', 'rp-event-t', 'T+' + (Number(e.t) || 0).toFixed(1) + ' s'));
        row.appendChild(el('span', 'rp-event-kind', (e.kind || 'info').toUpperCase()));
        row.appendChild(el('span', 'rp-event-text', e.text || ''));
        ul.appendChild(row);
      });
      as.appendChild(ul);
      if (events.length > MAX_EVENTS) {
        as.appendChild(el('p', 'rp-note', (events.length - MAX_EVENTS) + ' more entries are in the mission log of the ground station.'));
      }
    }
    sheet.appendChild(as);

    /* footer */
    const ft = el('div', 'rp-foot');
    ft.appendChild(el('span', null, 'Recorded by the JESKO Flight Dynamics ground station. Flight rules are advisory only - no command was sent to the vehicle.'));
    ft.appendChild(el('span', 'rp-foot-r', 'Report made on ' + fmtDate(new Date())));
    sheet.appendChild(ft);

    return sheet;
  }

  /* simple line graph on a canvas, light colours so it prints well */
  function drawChart(canvas, pts, color, unit) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const padL = 130, padR = 40, padT = 30, padB = 70;
    const iw = w - padL - padR, ih = h - padT - padB;
    ctx.strokeStyle = '#c9d2df';
    ctx.lineWidth = 2;
    ctx.strokeRect(padL, padT, iw, ih);
    if (pts.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.font = '30px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No flight data recorded', w / 2, h / 2);
      return;
    }
    let t0 = pts[0].t, t1 = pts[pts.length - 1].t, vMax = 0;
    pts.forEach(function (p) { if (p.v > vMax) vMax = p.v; });
    if (t1 - t0 < 0.1) t1 = t0 + 1;
    if (vMax <= 0) vMax = 1;

    /* grid and labels */
    ctx.font = '26px sans-serif';
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const v = vMax * i / 4;
      const y = padT + ih - ih * i / 4;
      ctx.strokeStyle = '#e8edf4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + iw, y);
      ctx.stroke();
      ctx.fillText(v.toFixed(v < 10 ? 1 : 0) + ' ' + unit, padL - 14, y);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= 4; i++) {
      const t = t0 + (t1 - t0) * i / 4;
      const x = padL + iw * i / 4;
      ctx.strokeStyle = '#e8edf4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + ih);
      ctx.stroke();
      ctx.fillText(t.toFixed(0) + ' s', x, padT + ih + 14);
    }

    /* the curve */
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach(function (p, i) {
      const x = padL + (p.t - t0) / (t1 - t0) * iw;
      const y = padT + ih - Math.max(0, p.v) / vMax * ih;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();

    /* mark the highest point */
    let top = pts[0];
    pts.forEach(function (p) { if (p.v > top.v) top = p; });
    const tx = padL + (top.t - t0) / (t1 - t0) * iw;
    const ty = padT + ih - Math.max(0, top.v) / vMax * ih;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(tx, ty, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.font = '26px sans-serif';
    ctx.fillText('max ' + top.v.toFixed(1) + ' ' + unit, Math.min(tx + 16, w - 260), Math.max(ty - 8, 44));
  }

  /* ---------------- open / close / print ---------------- */

  function open() {
    if (!rec.flown && !rec.samples.length) {
      if (statusEl) statusEl.textContent = 'No flight recorded yet - launch the vehicle first.';
      if (opts.onEmpty) opts.onEmpty();
      return;
    }
    root.innerHTML = '';
    const bar = el('div', 'report-toolbar');
    bar.appendChild(el('span', 'report-toolbar-info', 'Flight report is ready. Press Print to save it as a PDF.'));
    const acts = el('div', 'report-toolbar-actions');
    const bPrint = el('button', 'btn primary', 'Print / Save as PDF');
    bPrint.addEventListener('click', function () { window.print(); });
    const bClose = el('button', 'btn', 'Close');
    bClose.addEventListener('click', close);
    acts.appendChild(bPrint);
    acts.appendChild(bClose);
    bar.appendChild(acts);
    root.appendChild(bar);
    root.appendChild(buildSheet());
    document.body.classList.add('report-open');
    root.scrollTop = 0;
    if (statusEl) statusEl.textContent = 'Report ready - use Print to save it as a PDF.';
    if (opts.onOpen) opts.onOpen();
  }

  function close() {
    document.body.classList.remove('report-open');
    root.innerHTML = '';
    if (statusEl) statusEl.textContent = 'Report closed.';
  }

  if (btn) btn.addEventListener('click', open);

  /* close with the Escape key */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('report-open')) close();
  });

  return { open: open, close: close, rec: rec };
}
