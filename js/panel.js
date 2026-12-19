/* JESKO Flight Dynamics - Mission Panel
 * Same structure as the Flight Telemetry dashboard, recoloured for the
 * control wall. This screen never runs the simulation: it mirrors what the
 * ground station publishes and can send launch / reset / manual commands.
 */
import THREE from './three.js';
import { createScene } from './scene.js';
import { sphericalAxis } from './sim.js';
import { drawADI, Chart, makeQR } from './hud.js';
import { store, KEYS } from './shared.js';
import { mountSerialPanel } from './serial-panel.js';
import { mountRulesPanel } from './rules-panel.js';
import { mountFlightReport } from './flight-report.js';
import { mountAdapterPanel as mountAdapterPanelUI } from './adapters/panel.js';
import { flightStateFromModel } from './adapters/model.js';

const $ = id => document.getElementById(id);
const DEG = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const view = createScene($('view'));
view.setCamera('chase');

const chartAtt = new Chart($('chartAtt'), { color: '#7fd8ff', fill: 'rgba(127,216,255,0.14)', min: 0, max: 180, label: 'deg' });
const chartAlt = new Chart($('chartAlt'), { color: '#4fe3a4', fill: 'rgba(79,227,164,0.12)', min: 0, max: 100, autoMax: true, label: 'm' });
const chartG = new Chart($('chartG'), { color: '#ffb648', fill: 'rgba(255,182,72,0.12)', min: 0, max: 4, autoMax: true, label: 'g' });
const chartSensor = new Chart($('sensorChart'), { color: '#9d7bff', fill: 'rgba(157,123,255,0.14)', min: 0, max: 180, autoMax: true, label: 'deg' });

let st = null;
let pathPts = [];
let trailDirty = false;
let track = { t: [], alt: [], vel: [] };
let logShown = 0;

const viewState = { ghost: true, trail: true, grid: true };

store.subscribe(KEYS.telemetry, function (frame) {
  if (frame && frame.sample) st = flightStateFromModel(frame.sample, st);
});
store.subscribe(KEYS.path, function (p) { if (p && p.pts) { pathPts = p.pts; trailDirty = true; } });
store.subscribe(KEYS.track, function (tr) { if (tr) track = tr; });
store.subscribe(KEYS.events, function (ev) {
  if (!ev || !ev.items) return;
  renderLog(ev.items);
});

/* ---------------- commands ---------------- */
function sendCommand(action, extra) {
  const cmd = { action: action, at: Date.now() };
  if (extra) Object.keys(extra).forEach(function (k) { cmd[k] = extra[k]; });
  store.set(KEYS.command, cmd);
}
$('btnLaunch').addEventListener('click', function () { sendCommand('launch'); });
$('btnReset').addEventListener('click', function () { sendCommand('reset'); });
$('btnCalUpright').addEventListener('click', function () { sendCommand('calUpright'); toast('Upright calibration sent to the phone'); });
$('btnResetGrav').addEventListener('click', function () { sendCommand('resetGrav'); toast('True gravity reset sent to the phone'); });
$('btnCalUpright2').addEventListener('click', function () { sendCommand('calUpright'); });
$('btnResetGrav2').addEventListener('click', function () { sendCommand('resetGrav'); });

document.querySelectorAll('.cam').forEach(function (b) {
  b.addEventListener('click', function () {
    document.querySelectorAll('.cam').forEach(function (x) { x.classList.remove('active'); });
    b.classList.add('active');
    view.setCamera(b.dataset.cam);
  });
});

$('tgGhost').addEventListener('change', function (e) { viewState.ghost = e.target.checked; });
$('tgTrail').addEventListener('change', function (e) { viewState.trail = e.target.checked; });
$('tgGrid').addEventListener('change', function (e) { viewState.grid = e.target.checked; });
$('tgManual').addEventListener('change', function (e) {
  if (e.target.checked) sendManual();
  else sendCommand('manual', { on: false });
});

function sendManual() {
  sendCommand('manual', {
    on: true,
    pitch: parseFloat($('slPitch').value),
    heading: parseFloat($('slHeading').value),
    bank: parseFloat($('slBank').value)
  });
}
['slPitch', 'slHeading', 'slBank'].forEach(function (id) {
  $(id).addEventListener('input', function () {
    const v = parseFloat($(id).value);
    const label = { slPitch: 'lPitch', slHeading: 'lHeading', slBank: 'lBank' }[id];
    $(label).textContent = v.toFixed(0) + ' ' + String.fromCharCode(176);
    if ($('tgManual').checked) sendManual();
  });
});

/* ---------------- toast ---------------- */
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
}

/* ---------------- pairing + USB ---------------- */
let qrCode = null;
function refreshQR(code) {
  if (!code || code === qrCode) return;
  qrCode = code;
  const u = new URL('phone.html', location.href);
  u.searchParams.set('code', code);
  $('pairCode').textContent = code;
  makeQR(u.toString());
  linkPhoneURL = u.toString();
}
let linkPhoneURL = '';
$('btnCopy').addEventListener('click', async function () {
  try { await navigator.clipboard.writeText(linkPhoneURL); toast('Link copied to clipboard'); }
  catch (e) { toast('Copy failed'); }
});

const usb = { on: false, timer: null };
async function usbPoll() {
  if (!usb.on) return;
  try {
    const res = await fetch('http://127.0.0.1:8111/sensors', { cache: 'no-store' });
    const d = await res.json();
    if (d && d.ok) {
      $('usbState').textContent = 'USB feed live - ' + Math.round(d.hz || 0) + ' Hz - ' + (d.demo ? 'demo device' : 'phone over USB');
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
  if (usb.on) { usb.timer = setInterval(usbPoll, 1000); usbPoll(); }
  else { clearInterval(usb.timer); usb.timer = null; $('usbState').textContent = 'USB feed stopped'; $('usbState').className = 'state'; }
});

/* ---------------- mission log ---------------- */
function renderLog(items) {
  const ul = $('log');
  if (items.length === logShown) return;
  logShown = items.length;
  ul.innerHTML = '';
  items.slice(0, 30).forEach(function (ev) {
    const li = document.createElement('li');
    li.textContent = 'T+' + Number(ev.t).toFixed(1).padStart(5, '0') + '  ' + ev.text;
    if (ev.kind === 'good') li.className = 'good';
    else if (ev.kind === 'warn') li.className = 'warn';
    ul.appendChild(li);
  });
}

/* ---------------- readouts ---------------- */
function fmtClock(t) {
  const s = Math.max(0, t || 0);
  const mm = Math.floor(s / 60);
  const ss = s - mm * 60;
  return String(mm).padStart(2, '0') + ':' + (ss < 10 ? '0' : '') + ss.toFixed(1);
}
function degTxt(v) { return (Math.round((v || 0) * 10) / 10) + ' ' + String.fromCharCode(176); }

function updateReadouts() {
  if (!st) return;
  const phase = String(st.phase || 'idle').toUpperCase();
  const linkState = String(st.link || 'local').toUpperCase();

  $('clock').textContent = fmtClock(st.t);
  $('phaseChip').textContent = phase;
  $('linkChip').textContent = linkState;
  $('hudPhase').textContent = phase;
  $('hudAlt').textContent = Math.round(st.alt || 0);
  $('hudLink').textContent = linkState === 'CONNECTED' ? 'PHONE LINK ACTIVE' : 'LOCAL LINK';
  $('pairState').textContent = linkState === 'CONNECTED' ? 'Phone paired - streaming' : 'Waiting for phone';
  $('pairState').className = 'state' + (linkState === 'CONNECTED' ? ' good' : '');
  $('srcLabel').textContent = st.hz ? Math.round(st.hz) + ' Hz' : 'No Device';

  $('angleBig').textContent = degTxt(st.elev === undefined ? 90 : st.elev);
  $('mPitch').textContent = degTxt(st.elev === undefined ? 90 : st.elev);
  $('mRoll').textContent = degTxt(st.bank);
  $('mHdg').textContent = String(Math.round(st.hdg || 0)).padStart(3, '0') + ' ' + String.fromCharCode(176);
  $('mYawRate').textContent = degTxt(st.yawRate) + '/s';

  $('sAlt').textContent = (st.alt || 0).toFixed(1);
  $('sVel').textContent = (st.vel || 0).toFixed(1);
  $('sVs').textContent = (st.vs || 0).toFixed(1);
  $('sG').textContent = (st.g || 0).toFixed(2);
  $('sThrust').textContent = Math.round(st.thrust || 0);
  $('sMass').textContent = Math.round(st.mass || 0);
  $('sApo').textContent = Math.round(st.apogee || 0);
  $('sDown').textContent = Math.round(st.downrange || 0);
  $('sQ').textContent = Math.round(st.q || 0);
  $('sAltMax').textContent = Math.round(st.maxAlt || 0);
  const fuelPct = clamp(st.fuelPct === undefined ? 1 : st.fuelPct, 0, 1);
  $('fuelBar').style.width = (fuelPct * 100).toFixed(0) + '%';
  $('fuelPct').textContent = Math.round(fuelPct * 100) + '%';

  $('sHz').textContent = Math.round(st.hz || 0) + ' Hz';
  $('sAngle').textContent = degTxt(st.elev === undefined ? 90 : st.elev);
  $('sTilt').textContent = degTxt(st.tilt);
  $('sGload').textContent = (st.g || 0).toFixed(2);
  $('sDown2').textContent = Math.round(st.downrange || 0) + ' m';
  $('sMass2').textContent = Math.round(st.mass || 0) + ' kg';

  if (st.linkCode) refreshQR(st.linkCode);
}

/* ---------------- 3D mirror ---------------- */
const pos = new THREE.Vector3();
const vel = new THREE.Vector3();
const quat = new THREE.Quaternion();
const cmdQuat = new THREE.Quaternion();
const axis = new THREE.Vector3();
const xAxis = new THREE.Vector3();
const zAxis = new THREE.Vector3();
const basis = new THREE.Matrix4();
const bodyY = new THREE.Vector3(0, 1, 0);
const rollQ = new THREE.Quaternion();
const nose = new THREE.Vector3();
const velPt = new THREE.Vector3();

let uiAcc = 0, chartAcc = 0, last = performance.now(), fpsAcc = 0, fpsFrames = 0;

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 0.5) { $('fps').textContent = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }

  if (st) {
    pos.set(st.px || 0, st.py || 0, st.pz || 0);
    vel.set(st.vx || 0, st.vy || 0, st.vz || 0);
    sphericalAxis(st.elev === undefined ? 90 : st.elev, st.hdg || 0, axis);
    xAxis.set(0, 1, 0).cross(axis);
    if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0);
    xAxis.normalize();
    zAxis.copy(xAxis).cross(axis).normalize();
    basis.makeBasis(xAxis, axis, zAxis);
    quat.setFromRotationMatrix(basis);
    if (st.bank) { rollQ.setFromAxisAngle(bodyY, st.bank * DEG); quat.multiply(rollQ); }
    cmdQuat.copy(quat);

    view.render(dt, {
      pos: pos, quat: quat, cmdQuat: cmdQuat, thrustN: st.thrust || 0,
      path: pathPts, trailDirty: trailDirty,
      showGhost: false, showTrail: viewState.trail && pathPts.length > 6, showGrid: viewState.grid,
      chute: st.phase === 'apogee' || st.phase === 'descent'
    });
    trailDirty = false;

    nose.copy(axis).multiplyScalar(2.2).add(pos);
    velPt.copy(vel).multiplyScalar(0.35).add(pos);
    const np = view.project(nose);
    const vp = view.project(velPt);
    const vm = $('vecMarker');
    vm.style.left = vp.x + 'px';
    vm.style.top = vp.y + 'px';
    vm.style.display = vp.visible ? 'block' : 'none';

    if (st.phase === 'countdown') {
      const n = Math.ceil(3 - (st.t % 3));
      $('countdown').textContent = n <= 0 ? 'LIFTOFF' : String(n);
      $('countdown').classList.add('show');
    } else {
      $('countdown').classList.remove('show');
    }

    uiAcc += dt;
    if (uiAcc > 0.08) { uiAcc = 0; updateReadouts(); drawADI($('adi'), 90 - (st.elev === undefined ? 90 : st.elev), st.bank || 0); }
    chartAcc += dt;
    if (chartAcc > 0.12) {
      chartAcc = 0;
      chartAtt.push(st.elev === undefined ? 90 : st.elev); chartAtt.draw();
      chartAlt.push(st.alt || 0); chartAlt.draw();
      chartG.push(st.g || 0); chartG.draw();
      chartSensor.push(st.elev === undefined ? 90 : st.elev); chartSensor.draw();
    }
  }

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);

mountSerialPanel();

mountRulesPanel({
  onBreak: function (v) {
    toast('Flight rule broken - ' + v.text);
  },
  onSave: function () {
    toast('Flight rules saved with the vehicle config');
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
    toast('Flight report ready - press Print to save it as a PDF');
  }
});

window.__panel = {
  get state() { return st; },
  get track() { return track; },
  view: view
};