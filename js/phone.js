import { Link } from './link.js';
import { drawADI } from './hud.js';
import { store, KEYS } from './shared.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap180 = v => { while (v > 180) v -= 360; while (v < -180) v += 360; return v; };
const DEG = Math.PI / 180;

const params = new URLSearchParams(location.search);
let code = (params.get('code') || '').toUpperCase();

/* calibration state */
const base = { x: 0, y: 0, z: 0 };   // gravity offset captured at calibration
let gammaRef = null;               // heading reference
let headingSm = 0;                 // smoothed heading offset (deg)
let invert = false;
let permDenied = false;
let sensorOn = false;
let latest = null;
let g = [0, -9.81, 0];
let lastSend = 0, lastTick = 0, hz = 0;
let seq = 0, orientCount = 0, orientWindow = 0;
let raw = { alpha: 0, beta: 0, gamma: 0 };
let motionSeen = false;

const link = new Link({
  role: 'phone',
  code: code,
  onCommand: (m) => {
    if (!m) return;
    if (m.action === 'calUpright') calibrateUpright();
    else if (m.action === 'resetGrav') resetGravity();
  },
  onState: (msg) => {
    if (!msg || msg.t !== 'state') return;
    const ph = (msg.phase || 'idle').toUpperCase();
    $('pGround').textContent = 'Ground station: ' + ph + ' - ALT ' + Math.round(msg.alt || 0) + ' m - G ' + (msg.g || 0).toFixed(2);
  },
  onStatus: (s) => {
    const pill = $('pStat');
    pill.className = 'pstat';
    if (s.state === 'connected') { pill.classList.add('live'); $('pState').textContent = 'Paired - streaming'; }
    else if (s.state === 'error') { pill.classList.add('err'); $('pState').textContent = s.text; }
    else { $('pState').textContent = s.text; }
    $('pCode').textContent = s.code || code || '----';
  }
});
$('pCode').textContent = code || '----';

/* ------------------------------------------------------------------
 * Attitude from gravity (no gimbal lock, no runaway spin).
 *  - up   : world "up" expressed in device coordinates
 *  - tau  : how far the phone's top is tilted away from vertical
 *  - hx/hz: direction the phone's top leans (device x = right, z = out of screen)
 *  - A    : world azimuth of the phone's right edge (from the twist / gamma)
 * The rocket's nose always points where the phone's top points, so a
 * vertical phone keeps the rocket perfectly vertical (no spinning).
 * ---------------------------------------------------------------- */
function computeAttitude(gv, gamma) {
  const gx = gv[0] - base.x;
  const gy = gv[1] - base.y;
  const gz = gv[2] - base.z;
  const m = Math.hypot(gx, gy, gz);
  if (m < 0.6) return null;

  const ux = -gx / m, uy = -gy / m, uz = -gz / m;       // world "up" in device coords
  const tau = Math.acos(clamp(uy, -1, 1));             // 0 = upright
  let hx = -ux, hz = -uz;                              // lean direction (device frame)
  if (invert) { hx = -hx; hz = -hz; }

  const A = headingSm * DEG;
  const sA = Math.sin(A), cA = Math.cos(A);
  const wx = hx * sA + hz * cA;
  const wz = -hx * cA + hz * sA;
  const azim = Math.atan2(wx, -wz) / DEG;
  const elev = clamp(90 - tau / DEG, -90, 180);

  return {
    elev: elev,
    azim: wrap180(azim),
    roll: 0,
    tau: tau / DEG,
    pitch: Math.atan2(hz, uy) / DEG,
    rollDev: Math.atan2(hx, uy) / DEG
  };
}

function updateHeading(gamma) {
  if (gammaRef === null) gammaRef = gamma;
  let d = wrap180(gamma - gammaRef);
  if (Math.abs(d) < 6) d = 0;
  else d -= Math.sign(d) * 6;
  headingSm = headingSm + (d - headingSm) * 0.08;
  return headingSm;
}

/* ---------------- sensors ---------------- */
function onOrient(e) {
  if (e.alpha === null && e.beta === null && e.gamma === null) return;
  raw.alpha = e.alpha || 0;
  raw.beta = e.beta || 0;
  raw.gamma = e.gamma || 0;
  orientCount++;
  updateHeading(raw.gamma);

  // gravity fallback from the Euler angles when DeviceMotion is unavailable
  const b = raw.beta * DEG, gm = raw.gamma * DEG;
  const gFromEuler = [-Math.cos(b) * Math.sin(gm), -Math.sin(b), -Math.cos(b) * Math.cos(gm)];

  // prefer real accelerometer gravity; fall back to the Euler-derived vector
  const gv = motionSeen ? g : gFromEuler;
  const att = computeAttitude(gv, raw.gamma);
  if (att) {
    att.beta = raw.beta;
    att.gamma = raw.gamma;
    att.alpha = raw.alpha;
    latest = att;
  }
}

function onMotion(e) {
  const a = e.accelerationIncludingGravity;
  const b = e.acceleration;
  let src = null;
  if (a && (a.x !== null || a.y !== null || a.z !== null)) src = a;
  else if (b && (b.x !== null || b.y !== null || b.z !== null)) src = b;
  if (!src) return;
  const x = Number(src.x) || 0, y = Number(src.y) || 0, z = Number(src.z) || 0;
  if (!isFinite(x) || !isFinite(y) || !isFinite(z)) return;
  g = [x, y, z];
  motionSeen = true;
}

function startListening() {
  if (sensorOn) return;
  window.addEventListener('deviceorientation', onOrient, true);
  window.addEventListener('devicemotion', onMotion, true);
  sensorOn = true;
  $('btnEnable').textContent = 'Accelerometer Active';
  $('btnEnable').style.opacity = '.6';
  $('pStat').classList.add('live');
  $('pState').textContent = 'Streaming';
  if (navigator.wakeLock) { try { navigator.wakeLock.request('screen').catch(() => { }); } catch (e) { } }
  setTimeout(() => {
    if (!latest) {
      $('pInfo').innerHTML = permDenied
        ? 'Motion access was denied. Enable it in the browser settings (Safari: Aa > Website Settings > Motion) and reload.'
        : 'No sensor data yet. Browsers only expose motion sensors on <b>secure (https)</b> pages - open the published https link, or use Chrome on Android.';
      if (permDenied) { $('pState').textContent = 'Motion permission denied'; $('pStat').className = 'pstat err'; }
    }
  }, 2500);
}

async function enableSensors() {
  startListening();
  const DOE = window.DeviceOrientationEvent;
  const DME = window.DeviceMotionEvent;
  const timeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res('granted'), ms))]);
  try {
    if (DOE && typeof DOE.requestPermission === 'function') {
      const r = await timeout(DOE.requestPermission(), 3000);
      if (r !== 'granted') permDenied = true;
    }
    if (DME && typeof DME.requestPermission === 'function') {
      await timeout(DME.requestPermission(), 1500);
    }
  } catch (e) {
    $('pInfo').textContent = 'Could not request motion access: ' + e.message;
  }
}

$('btnEnable').addEventListener('click', enableSensors);

function calibrateUpright() {
  base.x = g[0]; base.y = g[1]; base.z = g[2];
  gammaRef = raw.gamma;
  headingSm = 0;
  $('pInfo').textContent = 'Calibrated: this pose is now straight up with zero heading.';
}

function resetGravity() {
  base.x = 0; base.y = 0; base.z = 0;
  gammaRef = null;
  headingSm = 0;
  $('pInfo').textContent = 'True gravity reset - reference pose restored to straight up.';
}

$('btnCal').addEventListener('click', calibrateUpright);
$('btnGrav').addEventListener('click', resetGravity);

$('btnInv').addEventListener('click', (e) => {
  invert = !invert;
  e.target.textContent = invert ? 'Lean Inverted' : 'Invert Lean';
  e.target.style.borderColor = invert ? 'rgba(79,227,164,0.6)' : '';
});

$('btnFull').addEventListener('click', () => {
  const el = document.documentElement;
  if (!document.fullscreenElement) { if (el.requestFullscreen) el.requestFullscreen(); }
  else if (document.exitFullscreen) document.exitFullscreen();
});

$('codeBtn').addEventListener('click', () => {
  const v = $('codeInput').value.trim().toUpperCase();
  if (!v) return;
  code = v;
  link.setCode(v);
  $('pCode').textContent = v;
});

$('btnLaunch').addEventListener('click', () => link.send({ t: 'cmd', action: 'launch' }));
$('btnResetF').addEventListener('click', () => link.send({ t: 'cmd', action: 'reset' }));

window.__phone = {
  get sensorOn() { return sensorOn; },
  get latest() { return latest; },
  g: g, link: link
};

/* ------------------------------------------------------------------
 * Plain global for the USB / CDP bridge (tools/usb-bridge.mjs).
 * The bridge reads this over the Chrome DevTools Protocol when the
 * phone is plugged in with a USB cable, so the ground station can take
 * sensor data straight off the phone without any app install.
 * ---------------------------------------------------------------- */
setInterval(function () {
  window.__jeskoSensor = {
    ok: !!latest,
    ts: Date.now(),
    hz: hz,
    sensorOn: sensorOn,
    g: [g[0], g[1], g[2]],
    alpha: raw.alpha,
    beta: raw.beta,
    gamma: raw.gamma,
    elev: latest ? latest.elev : 0,
    azim: latest ? latest.azim : 0,
    pitch: latest ? latest.pitch : 0,
    roll: latest ? latest.rollDev : 0,
    page: location.pathname
  };
}, 100);

/* ---------------- live flight state from the ground station ---------------- */
const liveState = {};
store.subscribe(KEYS.flight, function (st) {
  if (!st) return;
  liveState.vehicle = st.vehicle;
  liveState.phase = st.phase;
  liveState.alt = st.alt;
  // write straight away - a background tab gets its animation frames throttled,
  // so waiting for the next frame would make this readout lag behind
  $('pVehicle').textContent = st.vehicle || 'JESKO-II';
  $('pPhase').textContent = String(st.phase || 'idle').toUpperCase();
  $('pAlt').textContent = Math.round(st.alt || 0) + ' m';
});

/* ---------------- loop ---------------- */
function loop(now) {
  orientWindow += (now - lastTick); lastTick = now;
  if (orientWindow > 500) { hz = Math.round(1000 * orientCount / orientWindow); orientWindow = 0; orientCount = 0; }

  if (latest) {
    $('pAngle').innerHTML = latest.elev.toFixed(1) + '&deg;';
    $('pElev').textContent = latest.elev.toFixed(1) + '\u00b0';
    $('pHdg').textContent = String(Math.round((latest.azim + 360) % 360)).padStart(3, '0') + '\u00b0';
    $('pBank').textContent = (latest.tau || 0).toFixed(1) + '\u00b0';
    drawADI($('pBall'), latest.pitch, latest.rollDev);
    if (now - lastSend > 33) {
      lastSend = now;
      link.send({
        t: 'sensor', seq: ++seq,
        elev: latest.elev, azim: latest.azim, roll: latest.roll,
        g: g, beta: latest.beta, gamma: latest.gamma, alpha: latest.alpha,
        src: sensorOn ? 'Device' : 'Demo', ts: Date.now()
      });
    }
  }
  $('pHz').textContent = hz + ' Hz - ' + (sensorOn ? 'streaming' : 'idle');
  $('pVehicle').textContent = liveState.vehicle || 'JESKO-II';
  $('pPhase').textContent = String(liveState.phase || 'idle').toUpperCase();
  $('pAlt').textContent = Math.round(liveState.alt || 0) + ' m';
  $('pAx').textContent = g[0].toFixed(2);
  $('pAy').textContent = g[1].toFixed(2);
  $('pAz').textContent = g[2].toFixed(2);
  requestAnimationFrame(loop);
}
drawADI($('pBall'), 0, 0);
requestAnimationFrame(loop);
