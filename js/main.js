import THREE from './three.js';
import { createScene } from './scene.js';
import { FlightSim, METERS_PER_UNIT } from './sim.js';
import { Link } from './link.js';
import { drawADI, Chart, makeQR } from './hud.js';
import { VehicleConfig, DEFAULT_CONFIG, PRESETS } from './config.js';
import { store, KEYS } from './shared.js';
import { mountSerialPanel } from './serial-panel.js';
import { mountRulesPanel } from './rules-panel.js';
import { mountFlightReport } from './flight-report.js';
import { STALE_MS } from './serial.js';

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
  linkState: 'local',
  serialReading: null,
  serialActive: false,
  serialStatus: { state: 'idle', good: 0, bad: 0, baud: 115200 },
  events: []
};

const chartAtt = new Chart($('chartAtt'), { color: '#4fd8ff', fill: 'rgba(79,216,255,0.14)', min: 0, max: 180, label: 'deg' });
const chartAlt = new Chart($('chartAlt'), { color: '#4fe3a4', fill: 'rgba(79,227,164,0.12)', min: 0, max: 100, autoMax: true, label: 'm' });
const chartG = new Chart($('chartG'), { color: '#ffb648', fill: 'rgba(255,182,72,0.12)', min: 0, max: 4, autoMax: true, label: 'g' });
const chartSensor = new Chart($('sensorChart'), { color: '#9d7bff', fill: 'rgba(157,123,255,0.14)', min: 0, max: 180, autoMax: true, label: 'deg' });

/* ---------------- link ---------------- */
function applySensor(msg) {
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
}

const link = new Link({
  role: 'ground',
  onSensor: applySensor,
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

/* ---------------- USB sensor link ----------------
 * The phone is plugged into this computer with a USB cable and
 * tools/usb-bridge.mjs republishes the phone sensors on a small local
 * feed. The ground station polls that feed and flies the rocket from it,
 * exactly like the wireless link.
 */
const USB_FEED = 'http://127.0.0.1:8111/sensors';
const usb = { on: false, timer: null, seq: 0 };

async function usbPoll() {
  if (!usb.on) return;
  try {
    const res = await fetch(USB_FEED, { cache: 'no-store' });
    const d = await res.json();
    if (d && d.ok) {
      applySensor({
        t: 'sensor', seq: ++usb.seq,
        elev: d.elev, azim: d.azim, roll: d.roll,
        g: d.g, beta: d.beta, gamma: d.gamma, alpha: d.alpha,
        src: 'USB'
      });
      $('usbState').textContent = 'USB feed live - ' + Math.round(d.hz || 0) + ' Hz - ' +
        (d.demo ? 'demo device' : 'phone over USB');
      $('usbState').className = 'state good';
    } else {
      $('usbState').textContent = 'USB feed waiting for the phone';
      $('usbState').className = 'state warn';
    }
  } catch (e) {
    $('usbState').textContent = 'USB feed unreachable - start node tools/usb-bridge.mjs (a public https page is blocked from loopback; use the local server)';
    $('usbState').className = 'state warn';
  }
}

$('btnUsb').addEventListener('click', function () {
  usb.on = !usb.on;
  this.textContent = usb.on ? 'Stop USB Link' : 'USB Link';
  if (usb.on) {
    usb.timer = setInterval(usbPoll, 100);
    usbPoll();
    logEvent({ text: 'USB sensor link requested', kind: 'info' });
  } else {
    clearInterval(usb.timer);
    usb.timer = null;
    $('usbState').textContent = 'USB feed stopped';
    $('usbState').className = 'state';
  }
});

$('btnCopy').addEventListener('click', async () => {
  const url = link.phoneURL || phoneUrl(link.code);
  try { await navigator.clipboard.writeText(url); toast('Link copied to clipboard'); }
  catch (e) { toast('Copy failed - link is ' + url); }
});

/* ---------------- mission log ---------------- */
function logEvent(ev) {
  app.events.unshift({ t: ev.t, text: ev.text, kind: ev.kind || 'info' });
  if (app.events.length > 40) app.events.length = 40;
  const ul = $('log');
  const li = document.createElement('li');
  const evT = typeof ev.t === 'number' ? ev.t : sim.time;
  li.textContent = 'T+' + evT.toFixed(1).padStart(5, '0') + '  ' + ev.text;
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

/* ---------------- publish flight state to the other pages ---------------- */
let pathAcc = 0;
let trackAcc = 0;

function publishFlightState() {
  const st = {
    t: sim.time,
    phase: sim.phase,
    alt: sim.altitude,
    vel: sim.speed,
    vs: sim.vspeed,
    elev: sim.elev,
    bank: sim.bank,
    hdg: sim.heading,
    yawRate: sim.yawRate,
    g: sim.gLoad,
    q: sim.q,
    fuelPct: sim.fuelPct,
    thrust: sim.thrustN,
    mass: sim.mass,
    downrange: sim.downrange,
    apogee: sim.apogee,
    maxAlt: sim.maxAlt,
    tilt: sim.tilt,
    tiltAlarm: sim.tiltAlarm,
    px: sim.pos.x, py: sim.pos.y, pz: sim.pos.z,
    vx: sim.vel.x, vy: sim.vel.y, vz: sim.vel.z,
    link: app.linkState,
    hz: app.sensorHz,
    vehicle: sim.vehicleName,
    fc: { state: app.serialStatus.state || 'idle', baud: app.serialStatus.baud || 0, good: app.serialStatus.good || 0, bad: app.serialStatus.bad || 0, lastAt: app.serialStatus.lastAt || 0 },
    battPct: sim.battPct,
    linkCode: link.code
  };
  // fast path: broadcast only, no localStorage write
  store.set(KEYS.flight, st, { persist: false });

  pathAcc += 0.016;
  if (pathAcc > 0.25) {
    pathAcc = 0;
    store.set(KEYS.path, { pts: sim.path.slice(-3000) }, { persist: false });
  }

  trackAcc += 0.016;
  if (trackAcc > 0.5) {
    trackAcc = 0;
    store.set(KEYS.events, { items: app.events.slice(0, 40) }, { persist: false });
    const tr = actual.track;
    store.set(KEYS.track, {
      t: tr.t.slice(),
      alt: tr.alt.slice(),
      vel: tr.vel.slice(),
      thrust: tr.thrust.slice(),
      mass: tr.mass.slice()
    }, { persist: false });
  }
}

/* commands sent from the mission control page */
store.subscribe(KEYS.command, function (cmd) {
  if (!cmd || !cmd.action) return;
  if (cmd.action === 'launch') doLaunch();
  else if (cmd.action === 'reset') resetFlight();
  else if (cmd.action === 'calUpright') $('btnCalUpright').click();
  else if (cmd.action === 'resetGrav') $('btnResetGrav').click();
  else if (cmd.action === 'manual') {
    // manual attitude from another screen (the Mission Panel wall)
    if (cmd.on === false) {
      app.forceManual = false;
      app.source = app.sensor ? 'sensor' : 'manual';
      logEvent({ t: sim.time, text: 'Manual control released - sensor has authority', kind: 'info' });
    } else {
      if (cmd.pitch !== undefined) app.manual.pitch = cmd.pitch;
      if (cmd.heading !== undefined) app.manual.heading = cmd.heading;
      if (cmd.bank !== undefined) app.manual.bank = cmd.bank;
      app.forceManual = true;
      app.source = 'manual';
    }
  }
});

/* external flight computer (Web Serial) */
store.subscribe(KEYS.serial, function (r) { if (r) app.serialReading = r; });
store.subscribe(KEYS.serialStatus, function (s) { if (s) app.serialStatus = s; });
/* a vehicle config changed on another page - apply it here */
VehicleConfig.onChange(function (cfg) {
  if (!cfg) return;
  vcApplyConfig(cfg.raw, { silent: true });
  logEvent({ t: sim.time, text: 'Vehicle config synced from another page - ' + cfg.name, kind: 'info' });
});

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

  // an external flight computer (Web Serial) drives the vehicle while its
  // data is fresh; the internal model takes over again when the line goes
  // quiet, so nothing is ever frozen on a stale reading
  const serialFresh = app.serialReading && (Date.now() - app.serialReading.ts < STALE_MS);
  if (serialFresh) {
    if (!app.serialActive) {
      logEvent({ t: sim.time, text: 'Flight computer online - external telemetry has control', kind: 'good' });
    }
    app.serialActive = true;
    sim.applyExternal(app.serialReading);
    sim.lastEvents = [];
  } else {
    if (app.serialActive) {
      app.serialActive = false;
      logEvent({ t: sim.time, text: 'Flight computer data lost - internal model back in control', kind: 'warn' });
    }
    const evs = sim.update(dt, cmd);
    sim.lastEvents = evs;
    evs.forEach(logEvent);
  }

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

  publishFlightState();

  uiAcc += rawDt; chartAcc += rawDt; stateAcc += rawDt; recAcc += rawDt;

  if (uiAcc > 0.07) { uiAcc = 0; updateUI(); }
  captureActualFlight();  if (chartAcc > 0.1) {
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
  // never steal keys from a field the operator is typing in - the rule
  // editor, the sliders and the config form all need spaces and letters
  const t = e.target;
  if (t) {
    const tag = t.tagName ? t.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable) return;
  }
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

/* the live flight is what the actual column compares against */
const actual = { track: { t: [], alt: [], vel: [], thrust: [], mass: [] } };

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

mountSerialPanel();

mountRulesPanel({
  onBreak: function (v) {
    const now = (typeof v.value === 'number') ? v.value.toFixed(1) : v.value;
    logEvent({ t: sim.time, text: 'FLIGHT RULE ' + v.level + ' - ' + v.text + ' (now ' + now + ')', kind: v.level === 'CRITICAL' ? 'warn' : 'info' });
    toast('Flight rule broken - ' + v.text);
  },
  onClear: function (v) {
    logEvent({ t: sim.time, text: 'Flight rule cleared - ' + v.text, kind: 'good' });
  },
  onSave: function () {
    vehicle.save();
    toast('Flight rules saved with the vehicle config');
  }
});

/* one page flight report - printable and savable as PDF */
mountFlightReport({
  onOpen: function () {
    toast('Flight report ready - press Print to save it as a PDF');
  }
});

window.__jesko = { sim: sim, app: app, link: link, view: view, publish: publishFlightState };

logEvent({ t: 0, text: 'Ground station online - awaiting phone link', kind: 'info' });
requestAnimationFrame(frame);
