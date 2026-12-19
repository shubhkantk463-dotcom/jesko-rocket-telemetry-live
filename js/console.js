/*
 * Mission control console page.
 *
 * This page is a read-mostly wall display: it shows the flight that the
 * dashboard page is flying, plus every subsystem panel, the vehicle config
 * editor and the predicted-flight comparison. Everything stays in step with
 * the other pages through the shared state bus (js/shared.js).
 */
import { store, KEYS } from './shared.js';
import { VehicleConfig, DEFAULT_CONFIG, PRESETS } from './config.js';
import { Systems } from './systems.js';
import { Panels } from './panels.js';
import { parseCSV, detectColumns, buildTrack, compareTracks, DualChart } from './predicted.js';
import { Chart } from './hud.js';
import { mountRulesPanel } from './rules-panel.js';
import { mountFlightReport } from './flight-report.js';
import { mountAdapterPanel as mountAdapterPanelUI } from './adapters/panel.js';
import { flightStateFromModel } from './adapters/model.js';

const $ = id => document.getElementById(id);

/* ---------------- remote vehicle state ---------------- */
const vehicle = VehicleConfig.load() || new VehicleConfig(DEFAULT_CONFIG);

const systems = new Systems({
  thrust: vehicle.thrust,
  dryMass: vehicle.dryMass,
  propellantMass: vehicle.propellantMass,
  burnTime: vehicle.burnTime,
  safeTiltLimit: vehicle.safeTiltLimit
});
const panels = new Panels(systems);

/* a stand-in for the simulator, filled from the published flight state */
const remote = {
  phase: 'idle', time: 0, altitude: 0, speed: 0, vspeed: 0,
  elev: 90, bank: 0, heading: 0, yawRate: 0, gLoad: 1, q: 0,
  fuelPct: 1, thrustN: 0, mass: 180, downrange: 0, apogee: 0, maxAlt: 0,
  fc: { state: 'idle', baud: 0, good: 0, bad: 0 },
  tilt: 0, tiltAlarm: false, lastEvents: [],
  fuel: vehicle.propellantMass,
  axis: { x: 0, y: 1, z: 0 },
  pos: { x: 0, y: 0, z: 0 },
  vel: { x: 0, y: 0, z: 0 },
  path: [],
  cfg: {
    dryMass: vehicle.dryMass, fuelMass: vehicle.propellantMass,
    thrust: vehicle.thrust, burnRate: vehicle.burnRate,
    burnTime: vehicle.burnTime, safeTiltLimit: vehicle.safeTiltLimit
  }
};

/* ---------------- summary strip ---------------- */
const chartAlt = new Chart($('cChartAlt'), { color: '#4fe3a4', fill: 'rgba(79,227,164,0.12)', min: 0, max: 100, autoMax: true, label: 'm' });
const chartVel = new Chart($('cChartVel'), { color: '#ffb648', fill: 'rgba(255,182,72,0.12)', min: 0, max: 100, autoMax: true, label: 'm/s' });

let lastPhase = '';
let syncMs = 0;

function setText(id, value) {
  const el = $(id);
  if (!el) return;
  const t = String(value);
  if (el.textContent !== t) el.textContent = t;
}

function applyFlightState(st) {
  if (!st) return;
  remote.phase = st.phase || 'idle';
  remote.time = st.t || 0;
  remote.altitude = st.alt || 0;
  remote.speed = st.vel || 0;
  remote.vspeed = st.vs || 0;
  remote.elev = st.elev || 90;
  remote.bank = st.bank || 0;
  remote.heading = st.hdg || 0;
  remote.yawRate = st.yawRate || 0;
  remote.gLoad = st.g || 1;
  remote.q = st.q || 0;
  remote.fuelPct = st.fuelPct === undefined ? 1 : st.fuelPct;
  remote.battPct = st.battPct;
  if (st.fc) remote.fc = st.fc;
  remote.thrustN = st.thrust || 0;
  remote.mass = st.mass || 180;
  remote.downrange = st.downrange || 0;
  remote.apogee = st.apogee || 0;
  remote.maxAlt = st.maxAlt || 0;
  remote.tilt = st.tilt || 0;
  remote.tiltAlarm = !!st.tiltAlarm;
  remote.pos.x = st.px || 0; remote.pos.y = st.py || 0; remote.pos.z = st.pz || 0;
  remote.fuel = remote.fuelPct * remote.cfg.fuelMass;
  // nose direction, used by the navigation and guidance panel
  const e = (remote.elev || 90) * Math.PI / 180;
  const a = (remote.heading || 0) * Math.PI / 180;
  remote.axis.x = Math.cos(e) * Math.sin(a);
  remote.axis.y = Math.sin(e);
  remote.axis.z = -Math.cos(e) * Math.cos(a);
  remote.vel.x = st.vx || 0; remote.vel.y = st.vy || 0; remote.vel.z = st.vz || 0;

  const t = remote.time;
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = (t % 60).toFixed(1).padStart(4, '0');
  setText('cClock', mm + ':' + ss);
  setText('cPhase', remote.phase.toUpperCase());
  setText('cMet', 'MET T+ ' + mm + ':' + ss);
  setText('cVehicle', st.vehicle || vehicle.name);
  setText('cLink', st.link ? String(st.link).toUpperCase() : 'LOCAL');
  setText('cAlt', remote.altitude.toFixed(1) + ' m');
  setText('cVel', remote.speed.toFixed(1) + ' m/s');
  setText('cVs', remote.vspeed.toFixed(1) + ' m/s');
  setText('cG', remote.gLoad.toFixed(2) + ' g');
  setText('cQ', Math.round(remote.q) + ' Pa');
  setText('cFuel', Math.round(remote.fuelPct * 100) + ' %');
  setText('cRoll', remote.bank.toFixed(1) + '\u00b0');
  setText('cPitch', (90 - remote.elev).toFixed(1) + '\u00b0');
  setText('cHdg', String(Math.round(remote.heading)).padStart(3, '0') + '\u00b0');
  setText('cMass', Math.round(remote.mass) + ' kg');
  setText('cThrust', Math.round(remote.thrustN) + ' N');
  setText('cTilt', remote.tilt.toFixed(1) + '\u00b0');
  // the Telemetry panel of the wall follows the same numbers
  setText('tmAlt', remote.altitude.toFixed(1) + ' m');
  setText('tmVel', remote.speed.toFixed(1) + ' m/s');
  setText('tmVs', remote.vspeed.toFixed(1) + ' m/s');
  setText('tmG', remote.gLoad.toFixed(2) + ' g');
  setText('tmQ', Math.round(remote.q) + ' Pa');
  setText('tmFuel', Math.round(remote.fuelPct * 100) + ' %');
  setText('tmRoll', remote.bank.toFixed(1) + '\u00b0');
  setText('tmPitch', remote.elev.toFixed(1) + '\u00b0');
  setText('tmYaw', String(Math.round(remote.heading)).padStart(3, '0') + '\u00b0');
  setText('tmFc', (remote.fc && remote.fc.state ? remote.fc.state : 'idle').toUpperCase());
  setText('tmBatt', (remote.battPct === undefined ? '-' : Math.round(remote.battPct) + ' %'));

  if (lastPhase !== remote.phase) {
    lastPhase = remote.phase;
    chartAlt.reset(); chartVel.reset();
  }
  chartAlt.push(remote.altitude); chartAlt.draw();
  chartVel.push(remote.speed); chartVel.draw();
}

/* the flight path arrives separately, it is bigger */
store.subscribe(KEYS.path, function (data) {
  if (data && data.pts) remote.path = data.pts;
});

/* The common model is the sole telemetry input for every mission panel. */
store.subscribe(KEYS.telemetry, function (frame, origin) {
  if (!frame || !frame.sample) return;
  syncMs = origin === 'remote' ? 1 : 2;
  setText('cSync', syncMs === 1 ? 'LIVE' : 'LOCAL');
  const st = flightStateFromModel(frame.sample, remote);
  applyFlightState(st);
  const linkInfo = { state: String(st.link).toLowerCase() === 'connected' ? 'connected' : 'local' };
  systems.update(0.1, remote, linkInfo);
  panels.update(remote, linkInfo);
});

/* ---------------- commands back to the dashboard ---------------- */
function sendCommand(action) {
  store.set(KEYS.command, { action: action, at: Date.now() });
}

$('cLaunch').addEventListener('click', function () { sendCommand('launch'); });
$('cReset').addEventListener('click', function () { sendCommand('reset'); });

/* ---------------- vehicle config ---------------- */
function cfgFill(raw) {
  $('cCfgName').value = raw.name;
  $('cCfgDry').value = raw.dryMass;
  $('cCfgProp').value = raw.propellantMass;
  $('cCfgThrust').value = raw.thrust;
  $('cCfgBurn').value = raw.burnTime;
  $('cCfgTilt').value = raw.safeTiltLimit;
  $('cVehicleName').textContent = raw.name;
  setText('cVehicle', raw.name);
  const v = new VehicleConfig(raw);
  $('cCfgDerived').innerHTML = [
    ['Wet Mass', v.wetMass.toFixed(1) + ' kg'],
    ['T/W Ratio', v.twr.toFixed(2)],
    ['Isp', v.isp.toFixed(0) + ' s'],
    ['Delta-V', Math.round(v.deltaV) + ' m/s']
  ].map(function (it) {
    return '<div class="vc-dv"><span>' + it[0] + '</span><b>' + it[1] + '</b></div>';
  }).join('');
}

function cfgRead() {
  return {
    name: $('cCfgName').value,
    dryMass: parseFloat($('cCfgDry').value),
    propellantMass: parseFloat($('cCfgProp').value),
    thrust: parseFloat($('cCfgThrust').value),
    burnTime: parseFloat($('cCfgBurn').value),
    safeTiltLimit: parseFloat($('cCfgTilt').value)
  };
}

$('cCfgApply').addEventListener('click', function () {
  const v = new VehicleConfig(cfgRead());
  v.save();
  cfgFill(v.raw);
  $('cCfgStatus').textContent = 'Applied - every open page now flies ' + v.name + '.';
  $('cCfgStatus').className = 'vc-status';
});

$('cCfgSave').addEventListener('click', function () {
  const v = new VehicleConfig(cfgRead());
  v.save();
  cfgFill(v.raw);
  $('cCfgStatus').textContent = 'Config saved to this browser.';
});

$('cCfgLoad').addEventListener('click', function () {
  const c = VehicleConfig.load();
  if (!c) { $('cCfgStatus').textContent = 'No saved config found.'; return; }
  cfgFill(c.raw);
  $('cCfgStatus').textContent = 'Loaded ' + c.name + '.';
});

$('cCfgExport').addEventListener('click', function () {
  const v = new VehicleConfig(cfgRead());
  v.save();
  v.exportFile();
  $('cCfgStatus').textContent = 'Config exported as JSON.';
});

$('cCfgImport').addEventListener('click', function () { $('cCfgFile').click(); });
$('cCfgFile').addEventListener('change', function (e) {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () {
    try {
      const c = VehicleConfig.parseFile(String(reader.result));
      c.save();
      cfgFill(c.raw);
      $('cCfgStatus').textContent = 'Imported ' + c.name + '.';
    } catch (err) {
      $('cCfgStatus').textContent = 'That file is not a valid vehicle config.';
      $('cCfgStatus').className = 'vc-status bad';
    }
    e.target.value = '';
  };
  reader.readAsText(f);
});

/* another page changed the config - follow it */
VehicleConfig.onChange(function (cfg) {
  cfgFill(cfg.raw);
  systems.cfg.thrust = cfg.thrust;
  systems.cfg.dryMass = cfg.dryMass;
  systems.cfg.propellantMass = cfg.propellantMass;
  systems.cfg.burnTime = cfg.burnTime;
  systems.cfg.safeTiltLimit = cfg.safeTiltLimit;
  remote.cfg.dryMass = cfg.dryMass;
  remote.cfg.fuelMass = cfg.propellantMass;
  remote.cfg.thrust = cfg.thrust;
  remote.cfg.burnRate = cfg.burnRate;
  remote.cfg.burnTime = cfg.burnTime;
  remote.cfg.safeTiltLimit = cfg.safeTiltLimit;
});

cfgFill(vehicle.raw);

/* ---------------- predicted flight ---------------- */
const predicted = {
  track: { t: [], alt: [], vel: [], thrust: [], mass: [] },
  source: ''
};
const actual = {
  track: { t: [], alt: [], vel: [], thrust: [], mass: [] },
  source: 'live flight'
};

const predChartAlt = new DualChart($('predAltChart'), {
  label: 'ALTITUDE', unit: 'm', colorA: '#4fd8ff', colorB: '#ffb648',
  nameA: 'Predicted', nameB: 'Recorded'
});
const predChartVel = new DualChart($('predVelChart'), {
  label: 'VELOCITY', unit: 'm/s', colorA: '#4fd8ff', colorB: '#ffb648',
  nameA: 'Predicted', nameB: 'Recorded'
});

function predStatus(msg, kind) {
  const el = $('predStatus');
  if (!el) return;
  el.textContent = msg;
  el.className = 'pred-status' + (kind ? ' ' + kind : '');
}

function predColsHtml(det) {
  const out = [];
  for (const m of det.matched) out.push('<span class="pred-col">' + m.label + ' <b>' + m.header + '</b></span>');
  for (const m of det.missing) out.push('<span class="pred-col miss">Missing: ' + m + '</span>');
  for (const u of det.unknown) out.push('<span class="pred-col unk">ignored: ' + u + '</span>');
  return out.join('');
}

function loadTrackCsv(text, slot, label) {
  const parsed = parseCSV(text);
  if (parsed.error) return { ok: false, message: label + ': ' + parsed.error, kind: 'bad' };
  if (!parsed.headers.length) {
    return {
      ok: false, kind: 'bad',
      message: label + ': the file has no column names in the first row. Open it in a text editor, ' +
               'check the top line has names like time, altitude, velocity, thrust, mass, then save and load it again.'
    };
  }
  const det = detectColumns(parsed.headers);
  if (det.missing.length) {
    const names = det.missing.join(' and ');
    const article = /^[aeiou]/i.test(names) ? 'an' : 'a';
    return {
      ok: false, kind: 'bad', det: det,
      message: label + ': could not find ' + article + ' ' + names + ' column in this file. ' +
               'Open the CSV in a text editor and make sure the first row contains column names ' +
               'such as time, altitude, velocity, thrust and mass. Then save it and load it again.'
    };
  }
  const track = buildTrack(parsed, det);
  if (!track.t.length) {
    return {
      ok: false, kind: 'bad', det: det,
      message: label + ': the columns were found but there are no usable rows. ' +
               'Check that the rows under the column names contain numbers.'
    };
  }
  if (slot === 'predicted') { predicted.track = track; predicted.source = label; }
  else { actual.track = track; actual.source = label; }
  return { ok: true, message: label + ' loaded - ' + track.t.length + ' rows.', kind: 'ok', det: det };
}

function readFile(file, slot, label, done) {
  const reader = new FileReader();
  reader.onload = function () {
    const res = loadTrackCsv(String(reader.result), slot, label);
    predStatus(res.message, res.kind);
    if (res.det) $('predCols').innerHTML = predColsHtml(res.det);
    done(res);
  };
  reader.onerror = function () {
    predStatus(label + ': the file could not be read. Try saving it again and loading it once more.', 'bad');
  };
  reader.readAsText(file);
}

if ($('btnLoadPred')) {
  $('btnLoadPred').addEventListener('click', function () { $('filePred').click(); });
  $('btnLoadAct').addEventListener('click', function () { $('fileAct').click(); });
  $('filePred').addEventListener('change', function (e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    readFile(f, 'predicted', 'Simulation CSV', function () { e.target.value = ''; refreshPredicted(); });
  });
  $('fileAct').addEventListener('change', function (e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    readFile(f, 'actual', 'Recorded flight CSV', function () { e.target.value = ''; refreshPredicted(); });
  });
  $('btnClearPred').addEventListener('click', function () {
    predicted.track = { t: [], alt: [], vel: [], thrust: [], mass: [] };
    predicted.source = '';
    actual.track = { t: [], alt: [], vel: [], thrust: [], mass: [] };
    actual.source = 'live flight';
    $('predCols').innerHTML = '';
    predStatus('Cleared. Load a simulation CSV to compare it with the flight.');
    refreshPredicted();
  });
}

function setCell(row, idx, text, cls) {
  const td = row.children[idx];
  if (!td) return;
  td.textContent = text;
  td.className = cls || '';
}

function fmtDiff(d) {
  if (d === null || d === undefined) return '--';
  return (d >= 0 ? '+' : '') + d.toFixed(1) + '%';
}

function diffClass(d) {
  if (d === null || d === undefined) return '';
  if (Math.abs(d) < 1) return 'flat';
  return d > 0 ? 'up' : 'down';
}

function refreshPredicted() {
  const p = predicted.track, a = actual.track;
  predChartAlt.set({ t: p.t, y: p.alt }, { t: a.t, y: a.alt });
  predChartVel.set(
    { t: p.t, y: p.vel.map(function (v) { return Math.abs(v); }) },
    { t: a.t, y: a.vel.map(function (v) { return Math.abs(v); }) }
  );
  predChartAlt.draw();
  predChartVel.draw();

  const cmp = compareTracks(p, a);
  const body = $('predTableBody');
  if (!body) return;
  const rows = body.querySelectorAll('tr');
  if (rows.length < 3) return;

  setCell(rows[0], 1, cmp.apogee.predicted === null ? '--' : cmp.apogee.predicted.toFixed(1) + ' m');
  setCell(rows[0], 2, cmp.apogee.actual === null ? '--' : cmp.apogee.actual.toFixed(1) + ' m');
  setCell(rows[0], 3, fmtDiff(cmp.apogee.diff), diffClass(cmp.apogee.diff));

  setCell(rows[1], 1, cmp.maxSpeed.predicted === null ? '--' : cmp.maxSpeed.predicted.toFixed(1) + ' m/s');
  setCell(rows[1], 2, cmp.maxSpeed.actual === null ? '--' : cmp.maxSpeed.actual.toFixed(1) + ' m/s');
  setCell(rows[1], 3, fmtDiff(cmp.maxSpeed.diff), diffClass(cmp.maxSpeed.diff));

  const dP = cmp.predictedDuration, dA = cmp.actualDuration;
  setCell(rows[2], 1, dP === null ? '--' : dP.toFixed(1) + ' s');
  setCell(rows[2], 2, dA === null ? '--' : dA.toFixed(1) + ' s');
  setCell(rows[2], 3, (dP && dA) ? ((dA - dP >= 0 ? '+' : '') + (dA - dP).toFixed(1) + ' s') : '--');
}

/* the recorded side comes from the flight the dashboard is flying */
store.subscribe(KEYS.track, function (data) {
  if (!data || !data.t) return;
  actual.track = { t: data.t, alt: data.alt, vel: data.vel, thrust: data.thrust || [], mass: data.mass || [] };
  refreshPredicted();
});

/* keep the panels alive even when no flight is running */
setInterval(function () {
  systems.update(0.1, remote, { state: 'local' });
  panels.update(remote, { state: 'local' });
  refreshPredicted();
}, 250);

window.addEventListener('resize', function () {
  panels.resizeMap();
  predChartAlt.resize();
  predChartVel.resize();
});

refreshPredicted();

mountRulesPanel({
  onBreak: function (v) {
    const now = (typeof v.value === 'number') ? v.value.toFixed(1) : v.value;
    systems.alarm('rule-' + v.id, 'Flight rule ' + v.level + ' - ' + v.text + ' (now ' + now + ')', v.level === 'CRITICAL' ? 'red' : 'warn');
  },
  onClear: function (v) {
    systems.clearAlarm('rule-' + v.id);
  },
  onSave: function () {
    const v = new VehicleConfig(cfgRead());
    v.save();
    $('cCfgStatus').textContent = 'Flight rules saved with the vehicle config.';
  }
});

/* the device adapter panel - the model comes from the ground station */
mountAdapterPanelUI({
  getSample: function () { return null; },
  onPick: function (source, parser) {
    /* the ground station follows the choice */
    store.set(KEYS.source, { source: source, parser: parser });
  }
});

/* one page flight report - printable and savable as PDF */
mountFlightReport({
  onOpen: function () {
    $('cCfgStatus').textContent = 'Flight report ready - press Print to save it as a PDF.';
  }
});
