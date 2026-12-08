import THREE from './three.js';
import { createScene } from './scene.js';
import { FlightSim, METERS_PER_UNIT } from './sim.js';
import { Link } from './link.js';
import { drawADI, Chart, makeQR } from './hud.js';
import { VehicleConfig, DEFAULT_CONFIG, PRESETS } from './config.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

const sim = new FlightSim();
const view = createScene($('view'));

const app = {
  source: 'manual',
  sensor: null,
  sensorHz: 0,
  samples: 0,
  lastSampleAt: 0,
  cmd: { elev: 90, azim: 0, roll: 0 },
  manual: { pitch: 0, heading: 0, bank: 0 },
  rate: 1,
  showGhost: true, showTrail: true, showGrid: true,
  sound: false,
  recording: false, records: [],
  simSensor: false, simT: 0,
  lastSeq: -1, rateCount: 0, rateStart: 0,
  linkState: 'local'
};

const chartAtt = new Chart($('chartAtt'), { color: '#4fd8ff', fill: 'rgba(79,216,255,0.14)', min: 0, max: 180, label: 'deg' });
const chartAlt = new Chart($('chartAlt'), { color: '#4fe3a4', fill: 'rgba(79,227,164,0.12)', min: 0, max: 100, autoMax: true, label: 'm' });
const chartG = new Chart($('chartG'), { color: '#ffb648', fill: 'rgba(255,182,72,0.12)', min: 0, max: 4, autoMax: true, label: 'g' });
const chartSensor = new Chart($('sensorChart'), { color: '#9d7bff', fill: 'rgba(157,123,255,0.14)', min: 0, max: 180, autoMax: true, label: 'deg' });

/* ---------------- link ---------------- */
const link = new Link({
  role: 'ground',
  onSensor: (msg) => {
    if (msg.seq !== undefined && msg.seq === app.lastSeq) return;
    app.lastSeq = msg.seq;
    app.sensor = msg;
    if (!app.forceManual) app.source = 'sensor';
    app.rateCount++;
    const now = performance.now();
    if (!app.rateStart) app.rateStart = now;
    if (now - app.rateStart >= 1000) {
      app.sensorHz = app.rateCount * 1000 / (now - app.rateStart);
      app.rateCount = 0;
      app.rateStart = now;
    }
    $('srcLabel').textContent = msg.src || 'Device';
  },
  onCommand: (msg) => {
    if (msg.action === 'launch') doLaunch();
    else if (msg.action === 'reset') resetFlight();
    else if (msg.action === 'calUpright') { toast('Upright calibration sent to phone'); logEvent({ text: 'Upright calibration requested by phone', kind: 'info' }); }
    else if (msg.action === 'resetGrav') { toast('True gravity reset sent to phone'); logEvent({ text: 'True gravity reset requested by phone', kind: 'info' }); }
  },
  onStatus: (s) => {
    app.linkState = s.state;
    $('pairState').textContent = s.text;
    $('pairState').className = 'state ' + (s.state === 'connected' ? 'good' : s.state === 'error' ? 'warn' : '');
    $('linkChip').textContent = s.state === 'connected' ? 'PHONE' : s.state.toUpperCase();
    $('hudLink').textContent = s.state === 'connected' ? 'PHONE LINK ACTIVE' : 'LOCAL LINK';
    if (s.code && s.code !== link.code) refreshQR(s.code);
  }
});

function phoneUrl(code) {
  const u = new URL('phone.html', location.href);
  u.searchParams.set('code', code);
  return u.toString();
}

function refreshQR(code) {
  const url = phoneUrl(code);
  $('pairCode').textContent = code;
  makeQR(url);
  link.phoneURL = url;
}
refreshQR(link.code);

$('btnCopy').addEventListener('click', async () => {
  const url = link.phoneURL || phoneUrl(link.code);
  try { await navigator.clipboard.writeText(url); toast('Link copied to clipboard'); }
  catch (e) { toast('Copy failed - link is ' + url); }
});

/* ---------------- mission log ---------------- */
function logEvent(ev) {
  const ul = $('log');
  const li = document.createElement('li');
  li.textContent = 'T+' + ev.t.toFixed(1).padStart(5, '0') + '  ' + ev.text;
  if (ev.kind === 'good') li.className = 'good';
  else if (ev.kind === 'warn') li.className = 'warn';
  ul.insertBefore(li, ul.firstChild);
  while (ul.children.length > 45) ul.removeChild(ul.lastChild);
}

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ---------------- controls ---------------- */
function doLaunch() {
  actual.track = { t: [], alt: [], vel: [], thrust: [], mass: [] };
  if (sim.launch()) {
    chartAtt.reset(); chartAlt.reset(); chartG.reset(); chartSensor.reset();
    $('countdown').classList.add('show');
    startAudio();
  } else {
    toast('Flight already in progress');
  }
}
function resetFlight() {
  actual.track = { t: [], alt: [], vel: [], thrust: [], mass: [] };
  sim.reset();
  $('countdown').classList.remove('show');
  chartAtt.reset(); chartAlt.reset(); chartG.reset(); chartSensor.reset();
  logEvent({ t: 0, text: 'Flight reset - vehicle on pad', kind: 'info' });
  toast('Flight reset');
}
$('btnLaunch').addEventListener('click', doLaunch);
$('btnReset').addEventListener('click', resetFlight);
$('btnCalUpright').addEventListener('click', () => { link.send({ t: 'cmd', action: 'calUpright' }); toast('Upright calibration sent to phone'); });
$('btnResetGrav').addEventListener('click', () => { link.send({ t: 'cmd', action: 'resetGrav' }); toast('True gravity reset sent to phone'); });

function bindSlider(id, label, key, fmt, onChange) {
  const s = $(id), l = $(label);
  const upd = () => { l.textContent = fmt(parseFloat(s.value)); if (onChange) onChange(parseFloat(s.value)); };
  s.addEventListener('input', upd);
  upd();
  return s;
}
bindSlider('slPitch', 'lPitch', 'pitch', v => v.toFixed(0) + '\u00b0', v => { app.manual.pitch = v; });
bindSlider('slHeading', 'lHeading', 'heading', v => v.toFixed(0) + '\u00b0', v => { app.manual.heading = v; });
bindSlider('slBank', 'lBank', 'bank', v => v.toFixed(0) + '\u00b0', v => { app.manual.bank = v; });
bindSlider('slRate', 'lRate', 'rate', v => v.toFixed(2) + 'x', v => { app.rate = v; });

$('tgGhost').addEventListener('change', e => app.showGhost = e.target.checked);
$('tgTrail').addEventListener('change', e => app.showTrail = e.target.checked);
$('tgGrid').addEventListener('change', e => app.showGrid = e.target.checked);
$('tgSound').addEventListener('change', e => { app.sound = e.target.checked; if (!app.sound) stopAudio(); else if (sim.thrustN > 0) startAudio(); });
$('tgManual').addEventListener('change', e => { app.forceManual = e.target.checked; app.source = e.target.checked ? 'manual' : (app.sensor ? 'sensor' : 'manual'); });

document.querySelectorAll('.cam').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.cam').forEach(x => x.classList.remove('active'));
  b.classList.add('active');
  view.setCamera(b.dataset.cam);
}));

$('btnRec').addEventListener('click', () => {
  app.recording = !app.recording;
  if (app.recording) { app.records = []; toast('Recording telemetry'); }
  else { downloadCsv(); toast('CSV downloaded'); }
});

$('btnSim').addEventListener('click', () => {
  app.simSensor = !app.simSensor;
  toast(app.simSensor ? 'Synthetic sensor engaged' : 'Synthetic sensor off');
});

/* ---------------- audio ---------------- */
let audio = null;
function startAudio() {
  if (!app.sound || audio) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 0.6;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 320;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(lp).connect(g).connect(ctx.destination);
    src.start();
    audio = { ctx, g };
  } catch (e) { audio = null; }
}
function stopAudio() { if (audio) { try { audio.ctx.close(); } catch (e) {} audio = null; } }

/* ---------------- csv ---------------- */
function downloadCsv() {
  if (!app.records.length) return;
  const rows = [['t_s', 'phase', 'alt_m', 'vel_ms', 'vs_ms', 'elev_deg', 'azim_deg', 'gload', 'mass_kg', 'thrust_N']].concat(app.records);
  const csv = rows.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'jesko-flight-' + new Date().toISOString().replace(/[:.]/g, '-') + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- command mapping ---------------- */
function cmdFromManual() {
  return { elev: clamp(90 - app.manual.pitch, -90, 180), azim: app.manual.heading, roll: app.manual.bank };
}
function cmdFromSensor(m) {
  const targetElev = clamp(m.elev !== undefined ? m.elev : 90, -90, 180);
  const targetAzim = m.azim !== undefined ? m.azim : 0;
  const targetRoll = m.roll !== undefined ? m.roll : 0;
  app.cmd.elev = lerp(app.cmd.elev, targetElev, 0.22);
  app.cmd.azim = lerp(app.cmd.azim, targetAzim, 0.22);
  app.cmd.roll = lerp(app.cmd.roll, targetRoll, 0.22);
  return { elev: app.cmd.elev, azim: app.cmd.azim, roll: app.cmd.roll };
}

function syntheticSensor(t) {
  const elev = 90 - 38 * Math.sin(t * 0.55);
  const azim = (t * 26) % 360;
  const roll = 22 * Math.sin(t * 0.9);
  return { t: 'sensor', elev: elev, azim: azim, roll: roll, g: [0, -9.81, 0], src: 'Simulated', beta: elev, gamma: azim };
}

/* ---------------- main loop ---------------- */
let last = performance.now();
let uiAcc = 0, chartAcc = 0, stateAcc = 0, recAcc = 0;
let fpsAcc = 0, fpsFrames = 0;
function frame(now) {
  const rawDt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const dt = rawDt * app.rate;
  if (app.simSensor) {
    app.simT += rawDt;
    app.sensor = syntheticSensor(app.simT);
    app.source = 'sensor';
  }

  let cmd;
  if (app.source === 'sensor' && app.sensor) cmd = cmdFromSensor(app.sensor);
  else cmd = cmdFromManual();

  const evs = sim.update(dt, cmd);
  sim.lastEvents = evs;
  evs.forEach(logEvent);

  if (sim.phase === 'countdown') {
    const n = Math.ceil(sim.countdown);
    const txt = n <= 0 ? 'LIFTOFF' : String(n);
    if ($('countdown').textContent !== txt) $('countdown').textContent = txt;
    $('countdown').classList.add('show');
  } else if (sim.phase === 'flight' && sim.time < 1.2) {
    $('countdown').textContent = 'LIFTOFF';
    $('countdown').classList.add('show');
  } else {
    $('countdown').classList.remove('show');
  }

  view.render(rawDt, {
    pos: sim.pos, quat: sim.quat, cmdQuat: sim.cmdQuat, thrustN: sim.thrustN,
    path: sim.path, trailDirty: sim.trailDirty,
    showGhost: app.showGhost, showTrail: app.showTrail, showGrid: app.showGrid,
    chute: (sim.phase === 'apogee' || sim.phase === 'descent')
  });
  sim.trailDirty = false;

  // engine audio
  if (audio) {
    const target = app.sound ? Math.min(0.22, sim.thrustN / sim.cfg.thrust * 0.22) : 0;
    audio.g.gain.value += (target - audio.g.gain.value) * 0.08;
  }

  uiAcc += rawDt; chartAcc += rawDt; stateAcc += rawDt; recAcc += rawDt;

  if (uiAcc > 0.07) { uiAcc = 0; updateUI(); }
  captureActualFlight();
  if (mcDrawer.classList.contains('open')) {
    updateMissionControl(sim, { state: app.linkState });
    chartTm.push(sim.elev); chartTm.draw();
    refreshPredicted();
  }
  if (chartAcc > 0.1) {
    chartAcc = 0;
    chartAtt.push(sim.elev); chartAtt.draw();
    chartAlt.push(sim.altitude); chartAlt.draw();
    chartG.push(sim.gLoad); chartG.draw();
    chartSensor.push(app.sensor ? (app.sensor.elev || 0) : 0); chartSensor.draw();
  }
  if (stateAcc > 0.1) {
    stateAcc = 0;
    link.send({
      t: 'state', phase: sim.phase, alt: sim.altitude, elev: sim.elev, g: sim.gLoad,
      hz: app.sensorHz, link: app.linkState, t_s: sim.time
    });
  }
  if (recAcc > 0.1 && app.recording) {
    recAcc = 0;
    app.records.push([sim.time.toFixed(2), sim.phase, sim.altitude.toFixed(2), sim.speed.toFixed(2),
      sim.vspeed.toFixed(2), sim.elev.toFixed(2), app.cmd.azim.toFixed(2), sim.gLoad.toFixed(3),
      sim.mass.toFixed(1), sim.thrustN.toFixed(0)]);
  }

  fpsAcc += rawDt; fpsFrames++;
  if (fpsAcc > 0.5) { $('fps').textContent = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }

  requestAnimationFrame(frame);
}

function updateUI() {
  const t = sim.time;
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = (t % 60).toFixed(1).padStart(4, '0');
  $('clock').textContent = mm + ':' + ss;
  $('phaseChip').textContent = sim.phase.toUpperCase();
  $('hudPhase').textContent = sim.phase.toUpperCase();
  $('hudAlt').textContent = Math.round(sim.altitude);

  $('angleBig').innerHTML = sim.elev.toFixed(1) + '&deg;';
  $('mPitch').textContent = (90 - sim.elev).toFixed(1) + '\u00b0';
  $('mRoll').textContent = sim.bank.toFixed(1) + '\u00b0';
  $('mHdg').textContent = String(Math.round(sim.heading)).padStart(3, '0') + '\u00b0';
  $('mYawRate').textContent = sim.yawRate.toFixed(1) + '\u00b0/s';

  $('sAlt').textContent = sim.altitude.toFixed(1);
  $('sVel').textContent = sim.speed.toFixed(1);
  $('sVs').textContent = sim.vspeed.toFixed(1);
  $('sG').textContent = sim.gLoad.toFixed(2);
  $('sThrust').textContent = Math.round(sim.thrustN);
  $('sMass').textContent = Math.round(sim.mass);
  $('sApo').textContent = Math.round(sim.apogee);
  $('sDown').textContent = Math.round(sim.downrange);
  $('sQ').textContent = Math.round(sim.q);
  $('sAltMax').textContent = Math.round(sim.maxAlt);
  $('fuelBar').style.width = (sim.fuelPct * 100).toFixed(0) + '%';
  $('fuelPct').textContent = Math.round(sim.fuelPct * 100) + '%';

  $('sHz').textContent = Math.round(app.sensorHz) + ' Hz';
  $('sAngle').textContent = (app.sensor ? (app.sensor.elev || 0) : 0).toFixed(1) + '\u00b0';
  if (app.sensor && app.sensor.g) {
    $('sAx').textContent = app.sensor.g[0].toFixed(2);
    $('sAy').textContent = app.sensor.g[1].toFixed(2);
    $('sAz').textContent = app.sensor.g[2].toFixed(2);
  }
  $('sDrift').textContent = (app.sensor && app.sensor.g ? Math.abs(app.sensor.g[1] + 9.81) : 0).toFixed(2);

  drawADI($('adi'), 90 - sim.elev, sim.bank);

  // live tilt vs the configured safe-tilt limit
  const tc = $('vcTiltChip');
  if (tc) {
    tc.className = 'vc-chip ' + (sim.tiltAlarm ? 'bad' : 'ok');
    tc.innerHTML = sim.tiltAlarm
      ? 'Tilt limit <b>exceeded ' + sim.tilt.toFixed(1) + '\u00b0</b>'
      : 'Tilt <b>' + sim.tilt.toFixed(1) + '\u00b0</b>';
  }

  // HUD markers
  const nose = new THREE.Vector3().copy(sim.pos).addScaledVector(sim.axis, 6);
  const gn = view.project(nose);
  const gm = $('ghostMarker');
  gm.style.left = gn.x + 'px'; gm.style.top = gn.y + 'px';
  gm.style.display = app.showGhost && gn.visible ? 'block' : 'none';

  const velPt = new THREE.Vector3().copy(sim.pos).addScaledVector(sim.vel.clone().normalize(), 6);
  const vp = view.project(velPt);
  const vm = $('vecMarker');
  vm.style.left = vp.x + 'px'; vm.style.top = vp.y + 'px';
  vm.style.display = sim.speed > 0.5 && vp.visible ? 'block' : 'none';
}

window.addEventListener('resize', () => { chartAtt.resize(); chartAlt.resize(); chartG.resize(); chartSensor.resize(); });
window.addEventListener('keydown', (e) => {
  if (e.key === ' ') { e.preventDefault(); doLaunch(); }
  if (e.key === 'r' || e.key === 'R') resetFlight();
});


/* ---------------- vehicle config ---------------- */
const saved = VehicleConfig.load();
const vehicle = saved || new VehicleConfig(DEFAULT_CONFIG);

const vcEls = {
  name: $('vcName'), dry: $('vcDry'), prop: $('vcProp'),
  thrust: $('vcThrust'), burn: $('vcBurn'), tilt: $('vcTilt'),
  derived: $('vcDerived'), chips: $('vcChips'), status: $('vcStatus'),
  summary: $('vcSummary'), form: $('vcForm')
};

function vcReadForm() {
  return {
    name: vcEls.name.value,
    dryMass: parseFloat(vcEls.dry.value),
    propellantMass: parseFloat(vcEls.prop.value),
    thrust: parseFloat(vcEls.thrust.value),
    burnTime: parseFloat(vcEls.burn.value),
    safeTiltLimit: parseFloat(vcEls.tilt.value)
  };
}

function vcFillForm(raw) {
  vcEls.name.value = raw.name;
  vcEls.dry.value = raw.dryMass;
  vcEls.prop.value = raw.propellantMass;
  vcEls.thrust.value = raw.thrust;
  vcEls.burn.value = raw.burnTime;
  vcEls.tilt.value = raw.safeTiltLimit;
}

function vcDerivedHtml(c) {
  const items = [
    ['Wet Mass', c.wetMass.toFixed(1) + ' kg'],
    ['T/W Ratio', c.twr.toFixed(2)],
    ['Isp', c.isp.toFixed(0) + ' s'],
    ['Delta-V', Math.round(c.deltaV) + ' m/s']
  ];
  return items.map(function (it) {
    return '<div class="vc-dv"><span>' + it[0] + '</span><b>' + it[1] + '</b></div>';
  }).join('');
}

function vcChipsHtml(c, sim) {
  const chips = [
    ['Dry', c.dryMass.toFixed(1) + ' kg'],
    ['Prop', c.propellantMass.toFixed(2) + ' kg'],
    ['Thrust', Math.round(c.thrust) + ' N'],
    ['Burn', c.burnTime.toFixed(1) + ' s'],
    ['Tilt lim', c.safeTiltLimit.toFixed(0) + '\u00b0']
  ];
  let html = chips.map(function (it) {
    return '<span class="vc-chip">' + it[0] + ' <b>' + it[1] + '</b></span>';
  }).join('');
  html += '<span class="vc-chip" id="vcTiltChip">Tilt <b>0.0\u00b0</b></span>';
  return html;
}

function vcApplyConfig(raw, opts) {
  const o = opts || {};
  vehicle.set(raw);
  sim.setConfig(vehicle.raw);
  systems.cfg.thrust = vehicle.thrust;
  systems.cfg.dryMass = vehicle.dryMass;
  systems.cfg.propellantMass = vehicle.propellantMass;
  systems.cfg.burnTime = vehicle.burnTime;
  systems.cfg.safeTiltLimit = vehicle.safeTiltLimit;
  const airborne = sim.phase === 'flight' || sim.phase === 'coast' ||
                   sim.phase === 'apogee' || sim.phase === 'descent';
  if (!airborne) sim.reset();
  else sim.mass = sim.cfg.dryMass + sim.fuel;
  vcFillForm(vehicle.raw);
  vcEls.derived.innerHTML = vcDerivedHtml(vehicle);
  vcEls.summary.textContent = vehicle.name;
  vcEls.chips.innerHTML = vcChipsHtml(vehicle, sim);
  if (vehicle.errors.length) {
    vcEls.status.textContent = vehicle.errors.join(' | ');
    vcEls.status.className = 'vc-status warn';
  } else {
    vcEls.status.textContent = 'Applied - mass ' + vehicle.wetMass.toFixed(1) + ' kg, T/W ' +
      vehicle.twr.toFixed(2) + ', burn ' + vehicle.burnTime.toFixed(1) + ' s, tilt limit ' +
      vehicle.safeTiltLimit.toFixed(0) + '\u00b0.';
    vcEls.status.className = 'vc-status';
  }
  if (!o.silent) {
    logEvent({ t: sim.time, text: 'Vehicle config applied - ' + vehicle.name + ' (' + vehicle.dryMass.toFixed(1) + ' kg dry, ' + vehicle.thrust.toFixed(0) + ' N)', kind: 'info' });
    toast('Vehicle config applied: ' + vehicle.name);
  }
  return vehicle;
}

vcEls.derived.innerHTML = vcDerivedHtml(vehicle);
vcEls.chips.innerHTML = vcChipsHtml(vehicle, sim);
vcFillForm(vehicle.raw);
vcEls.summary.textContent = vehicle.name;
sim.setConfig(vehicle.raw);

$('vcToggle').addEventListener('click', function () {
  const open = vcEls.form.classList.toggle('open');
  this.textContent = open ? 'Close' : 'Configure';
});

$('vcApply').addEventListener('click', function () { vcApplyConfig(vcReadForm()); });

$('vcSave').addEventListener('click', function () {
  vehicle.set(vcReadForm());
  const ok = vehicle.save();
  toast(ok ? 'Config saved to this browser' : 'Could not save config');
  logEvent({ t: sim.time, text: 'Vehicle config saved - ' + vehicle.name, kind: 'info' });
});

$('vcLoad').addEventListener('click', function () {
  const c = VehicleConfig.load();
  if (!c) { toast('No saved config found'); return; }
  vcApplyConfig(c.raw, { silent: true });
  toast('Config loaded: ' + c.name);
  logEvent({ t: sim.time, text: 'Vehicle config loaded - ' + c.name, kind: 'info' });
});

$('vcExport').addEventListener('click', function () {
  vehicle.set(vcReadForm());
  vehicle.exportFile();
  toast('Config exported as JSON');
  logEvent({ t: sim.time, text: 'Vehicle config exported - ' + vehicle.name, kind: 'info' });
});

$('vcImport').addEventListener('click', function () { $('vcFile').click(); });
$('vcFile').addEventListener('change', function (e) {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () {
    try {
      const c = VehicleConfig.parseFile(String(reader.result));
      vcApplyConfig(c.raw, { silent: true });
      toast('Config imported: ' + c.name);
      logEvent({ t: sim.time, text: 'Vehicle config imported - ' + c.name, kind: 'info' });
    } catch (err) {
      toast('Invalid config file');
    }
    e.target.value = '';
  };
  reader.readAsText(f);
});

$('vcPreset').addEventListener('change', function () {
  const id = this.value;
  if (!id) return;
  const preset = PRESETS.filter(function (p) { return p.id === id; })[0];
  if (!preset) return;
  vcFillForm(preset.data);
  vcApplyConfig(preset.data);
  this.value = '';
});

/* ---------------- mission control panels ---------------- */
import { Systems } from './systems.js';
import { Panels } from './panels.js';

const systems = new Systems({
  thrust: vehicle.thrust,
  dryMass: vehicle.dryMass,
  propellantMass: vehicle.propellantMass,
  burnTime: vehicle.burnTime,
  safeTiltLimit: vehicle.safeTiltLimit
});
const panels = new Panels(systems);

const mcDrawer = $('mcDrawer');
const mcBtn = $('mcToggle');
function setMcOpen(open) {
  mcDrawer.classList.toggle('open', open);
  document.querySelector('.grid').classList.toggle('mc-open', open);
  mcBtn.classList.toggle('on', open);
  mcBtn.textContent = open ? 'Console Open' : 'Mission Control';
  if (open) setTimeout(function () { panels.resizeMap(); }, 60);
}
$('mcClose').addEventListener('click', function () { setMcOpen(false); });
mcBtn.addEventListener('click', function () {
  setMcOpen(!mcDrawer.classList.contains('open'));
});

const chartTm = new Chart($('tmChart'), { color: '#4fd8ff', fill: 'rgba(79,216,255,0.12)', min: 0, max: 180, label: 'deg' });

function setTextMc(id, value) {
  const el = $(id);
  if (!el) return;
  const t = String(value);
  if (el.textContent !== t) el.textContent = t;
}

function updateMissionControl(sim, linkInfo) {
  systems.update(0.1, sim, linkInfo);
  panels.update(sim, linkInfo);

  const t = sim.time;
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = (t % 60).toFixed(1).padStart(4, '0');
  setTextMc('mcMet', 'MET T+ ' + mm + ':' + ss);
  setTextMc('mcVehicle', sim.vehicleName);

  setTextMc('tmAlt', sim.altitude.toFixed(1) + ' m');
  setTextMc('tmVel', sim.speed.toFixed(1) + ' m/s');
  setTextMc('tmVs', sim.vspeed.toFixed(1) + ' m/s');
  setTextMc('tmG', sim.gLoad.toFixed(2) + ' g');
  setTextMc('tmQ', Math.round(sim.q) + ' Pa');
  setTextMc('tmFuel', Math.round(sim.fuelPct * 100) + ' %');
  setTextMc('tmRoll', sim.bank.toFixed(1) + '\u00b0');
  setTextMc('tmPitch', (90 - sim.elev).toFixed(1) + '\u00b0');
  setTextMc('tmYaw', String(Math.round(sim.heading)).padStart(3, '0') + '\u00b0');
}

/* ---------------- predicted flight (simulation CSV vs actual) ---------------- */
import { parseCSV, detectColumns, buildTrack, compareTracks, DualChart } from './predicted.js';

const predicted = {
  track: { t: [], alt: [], vel: [], thrust: [], mass: [] },
  source: '',
  map: null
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

const PRED_COLORS = { predicted: '#4fd8ff', actual: '#ffb648' };

function predStatus(msg, kind) {
  const el = $('predStatus');
  el.textContent = msg;
  el.className = 'pred-status' + (kind ? ' ' + kind : '');
}

function predColsHtml(det) {
  const out = [];
  for (const m of det.matched) {
    out.push('<span class="pred-col">' + m.label + ' <b>' + m.header + '</b></span>');
  }
  for (const m of det.missing) {
    out.push('<span class="pred-col miss">Missing: ' + m + '</span>');
  }
  for (const u of det.unknown) {
    out.push('<span class="pred-col unk">ignored: ' + u + '</span>');
  }
  return out.join('');
}

/** load a CSV into a track slot; returns { ok, message, kind } */
function loadTrackCsv(text, slot, label) {
  const parsed = parseCSV(text);
  if (parsed.error) {
    return { ok: false, message: label + ': ' + parsed.error, kind: 'bad' };
  }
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
  if (slot === 'predicted') {
    predicted.track = track;
    predicted.source = label;
    predicted.map = det;
  } else {
    actual.track = track;
    actual.source = label;
  }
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

$('btnLoadPred').addEventListener('click', function () { $('filePred').click(); });
$('btnLoadAct').addEventListener('click', function () { $('fileAct').click(); });

$('filePred').addEventListener('change', function (e) {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  readFile(f, 'predicted', 'Simulation CSV', function () {
    e.target.value = '';
    refreshPredicted();
  });
});

$('fileAct').addEventListener('change', function (e) {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  readFile(f, 'actual', 'Recorded flight CSV', function () {
    e.target.value = '';
    refreshPredicted();
  });
});

$('btnClearPred').addEventListener('click', function () {
  predicted.track = { t: [], alt: [], vel: [], thrust: [], mass: [] };
  predicted.source = '';
  predicted.map = null;
  actual.track = { t: [], alt: [], vel: [], thrust: [], mass: [] };
  actual.source = 'live flight';
  $('predCols').innerHTML = '';
  predStatus('Cleared. Load a simulation CSV to compare it with the flight.');
  refreshPredicted();
});

function setCell(row, idx, text, cls) {
  const td = row.children[idx];
  if (!td) return;
  td.textContent = text;
  td.className = cls || '';
}

function fmtDiff(d) {
  if (d === null || d === undefined) return '--';
  const sign = d >= 0 ? '+' : '';
  return sign + d.toFixed(1) + '%';
}

function diffClass(d) {
  if (d === null || d === undefined) return '';
  if (Math.abs(d) < 1) return 'flat';
  return d > 0 ? 'up' : 'down';
}

function refreshPredicted() {
  const p = predicted.track, a = actual.track;
  predChartAlt.set(
    { t: p.t, y: p.alt },
    { t: a.t, y: a.alt }
  );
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

  const apoP = cmp.apogee.predicted, apoA = cmp.apogee.actual;
  setCell(rows[0], 1, apoP === null ? '--' : apoP.toFixed(1) + ' m');
  setCell(rows[0], 2, apoA === null ? '--' : apoA.toFixed(1) + ' m');
  setCell(rows[0], 3, fmtDiff(cmp.apogee.diff), diffClass(cmp.apogee.diff));

  const spdP = cmp.maxSpeed.predicted, spdA = cmp.maxSpeed.actual;
  setCell(rows[1], 1, spdP === null ? '--' : spdP.toFixed(1) + ' m/s');
  setCell(rows[1], 2, spdA === null ? '--' : spdA.toFixed(1) + ' m/s');
  setCell(rows[1], 3, fmtDiff(cmp.maxSpeed.diff), diffClass(cmp.maxSpeed.diff));

  const dP = cmp.predictedDuration, dA = cmp.actualDuration;
  setCell(rows[2], 1, dP === null ? '--' : dP.toFixed(1) + ' s');
  setCell(rows[2], 2, dA === null ? '--' : dA.toFixed(1) + ' s');
  setCell(rows[2], 3, (dP && dA) ? (dA - dP >= 0 ? '+' : '') + (dA - dP).toFixed(1) + ' s' : '--');
}

/* the live flight is what the actual column compares against */
function captureActualFlight() {
  if (sim.phase !== 'flight' && sim.phase !== 'coast' && sim.phase !== 'apogee' && sim.phase !== 'descent') return;
  const tr = actual.track;
  const last = tr.t.length ? tr.t[tr.t.length - 1] : -1;
  if (sim.time - last < 0.2) return;
  tr.t.push(sim.time);
  tr.alt.push(sim.altitude);
  tr.vel.push(sim.vspeed);
  tr.thrust.push(sim.thrustN);
  tr.mass.push(sim.mass);
}

window.__jesko = { sim: sim, app: app, link: link, view: view };

logEvent({ t: 0, text: 'Ground station online - awaiting phone link', kind: 'info' });
requestAnimationFrame(frame);
