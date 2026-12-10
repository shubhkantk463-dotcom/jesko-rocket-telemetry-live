/*
 * Mission systems model: propulsion, power, thermal, comms, navigation,
 * guidance, weather, range safety, events and GO/NO-GO checklist.
 * Everything is derived from the live flight state so the panels react to
 * what the phone (or the manual sliders) is doing to the vehicle.
 */
import * as THREE from './three.js';

const DEG = Math.PI / 180;
const SITE = { lat: 13.7330, lon: 80.2350 };
const MU = 3.986004418e14;          // Earth gravitational parameter
const R_EARTH = 6371000;

function rnd(seed) {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export class Systems {
  constructor(cfg) {
    this.cfg = cfg || { thrust: 3200, dryMass: 120, propellantMass: 60, burnTime: 13.95, safeTiltLimit: 25 };
    this.reset();
  }

  reset() {
    this.t = 0;
    this.met = 0;
    this.preCount = 3.2;

    this.prop = {
      fuel: 100, ox: 100, tankP: 246, chamberP: 0, temp: 292,
      thrust: 0, isp: 0, engine: 'OFF', stage: 'S1 ARMED', sep: false,
      fairing: 'ATTACHED', mixture: 1.0, ccc: 0
    };
    this.power = { busV: 28.4, busA: 3.8, soc: 97.5, solar: 0, solarState: 'STOWED', array: 'SOLAR ARRAY STOWED' };
    this.thermal = { chamber: 292, engine: 292, avionics: 302, tank: 289, batt: 300, radiator: 301 };
    this.comms = { rssi: -78, station: 'ISTRAC BENGALURU', up: 0.0, down: 0.0, lock: true, mode: 'S-BAND TM', err: 0 };
    this.nav = { lat: SITE.lat, lon: SITE.lon, alt: 0, sats: 12, fix: 'RTK FIX', star: 'SEARCH', itrf: 0, cmd: 'STANDBY', inc: 0 };
    this.weather = { wind: 6.4, gust: 8.1, gustMax: 8.1, bolt: 0.08, cloud: 24, hum: 62, temp: 31, pres: 1004, vis: 9.5 };
    this.range = { devKm: 0, azDev: 0, limitKm: 2.0, azLimit: 30, state: 'SAFE', arm: false };
    this.orbit = { apo: 0, peri: 0, inc: 0, period: 0, sma: 0, ecc: 0, type: 'SUBORBITAL' };

    this.alarms = [];
    this.cmdLog = [];
    this.checklist = [
      { id: 'lc', label: 'LAUNCH CONTROL', state: 'GO' },
      { id: 'prop', label: 'PROPELLANT', state: 'GO' },
      { id: 'gnc', label: 'GUIDANCE / NAV', state: 'GO' },
      { id: 'tm', label: 'TELEMETRY LINK', state: 'GO' },
      { id: 'wx', label: 'WEATHER', state: 'GO' },
      { id: 'rs', label: 'RANGE SAFETY', state: 'GO' },
      { id: 'ign', label: 'ENGINE IGNITION', state: 'PENDING' },
      { id: 'mq', label: 'MAX-Q', state: 'PENDING' },
      { id: 'sep', label: 'STAGE SEPARATION', state: 'PENDING' },
      { id: 'fair', label: 'FAIRING SEPARATION', state: 'PENDING' },
      { id: 'orb', label: 'ORBIT INSERTION', state: 'PENDING' }
    ];
    this.peakQ = 0;
    this.maxQDone = false;
    this.sepDone = false;
    this.fairDone = false;
    this.insertDone = false;
    this.ended = false;
  }

  item(id) { return this.checklist.find(c => c.id === id); }
  set(id, state) { const c = this.item(id); if (c && c.state !== state) c.state = state; }

  alarm(key, text, level) {
    if (this.alarms.some(a => a.key === key)) return;
    this.alarms.unshift({ key: key, text: text, level: level || 'warn', t: this.met });
    if (this.alarms.length > 24) this.alarms.pop();
  }
  clearAlarm(key) {
    this.alarms = this.alarms.filter(a => a.key !== key);
  }

  logCommand(text) {
    this.cmdLog.unshift({ text: text, t: this.met, stamp: new Date() });
    if (this.cmdLog.length > 12) this.cmdLog.pop();
  }

  /* ---------------- main update ---------------- */
  update(dt, sim, linkInfo) {
    this.t += dt;
    this.met = sim.time;

    const flying = sim.phase === 'flight';
    const burning = sim.thrustN > 0;
    const alt = sim.altitude;

    /* -------- propulsion -------- */
    const p = this.prop;
    p.fuel = sim.fuelPct * 100;
    p.ox = Math.min(100, p.fuel * 1.04);
    p.tankP = 60 + 186 * sim.fuelPct;
    const thrustScale = this.cfg.thrust / 3200;
    const targetChamber = burning ? (68 + Math.random() * 1.4) * (0.35 + 0.65 * thrustScale) : 0;
    p.chamberP += (targetChamber - p.chamberP) * Math.min(1, dt * (burning ? 4 : 2.5));
    const targetTemp = burning ? 2900 + Math.random() * 60 + 300 * Math.min(1.6, thrustScale) : 292;
    p.temp += (targetTemp - p.temp) * Math.min(1, dt * (burning ? 1.6 : 0.55));
    p.thrust = sim.thrustN;
    const mdot = Math.max(0.001, this.cfg.propellantMass / this.cfg.burnTime);
    p.isp = this.cfg.thrust / (mdot * 9.81);
    p.engine = burning ? 'ON' : (sim.phase === 'idle' ? 'OFF' : 'CUTOFF');
    p.stage = sim.phase === 'coast' ? 'S1 COAST' : (this.sepDone ? 'S2 COAST' : (flying ? 'S1 BURNING' : 'S1 ARMED'));
    p.burnLeft = Math.max(0, sim.cfg.burnTime - (sim.fuel / Math.max(0.001, sim.cfg.burnRate)));
    p.sep = this.sepDone;
    p.fairing = this.fairDone ? 'JETTISONED' : 'ATTACHED';
    p.ccc = sim.gLoad;
    if (p.tankP < 45 && burning) this.alarm('tankp', 'Tank pressure low - ' + p.tankP.toFixed(0) + ' bar');
    else this.clearAlarm('tankp');

    /* -------- power -------- */
    const pw = this.power;
    pw.busA = 3.4 + (burning ? 2.8 : 0) + (sim.phase === 'flight' ? 0.9 : 0);
    pw.busV = 28.4 - pw.busA * 0.035;
    pw.soc = Math.max(38, pw.soc - dt * 0.012);
    // an external flight computer reports its own battery state of charge
    if (typeof sim.battPct === 'number') {
      pw.soc = Math.max(0, Math.min(100, sim.battPct));
      pw.busV = 24.2 + 4.6 * (pw.soc / 100);
    }
    if (!this.insertDone) {
      pw.solar = 0;
      pw.solarState = 'STOWED';
      pw.array = 'SOLAR ARRAY STOWED';
    } else {
      pw.solar = 1.42 + Math.sin(this.t * 0.7) * 0.03;
      pw.solarState = 'DEPLOYED';
      pw.array = 'SOLAR ARRAY DEPLOYED';
    }
    if (pw.busV < 27.4) this.alarm('busv', 'Bus voltage sag - ' + pw.busV.toFixed(1) + ' V');
    else this.clearAlarm('busv');

    /* -------- thermal -------- */
    const th = this.thermal;
    th.chamber = p.temp;
    th.engine += (p.temp * 0.82 + 40 - th.engine) * Math.min(1, dt * 0.8);
    th.avionics += (301 + pw.busA * 1.4 - th.avionics) * Math.min(1, dt * 0.18);
    th.tank += (289 + (p.fuel > 0 ? 6 : 0) - th.tank) * Math.min(1, dt * 0.12);
    th.batt += (300 + pw.busA * 0.9 - th.batt) * Math.min(1, dt * 0.15);
    th.radiator += (300 - th.radiator) * Math.min(1, dt * 0.12);
    if (th.avionics > 340) this.alarm('avion', 'Avionics over-temp - ' + th.avionics.toFixed(0) + ' K');
    else this.clearAlarm('avion');

    /* -------- communications -------- */
    const c = this.comms;
    const linkUp = linkInfo && linkInfo.state === 'connected';
    c.lock = !!linkUp || sim.phase !== 'idle' || sim.phase === 'idle';
    c.rssi = -78 + Math.min(26, alt / 60) + rnd(this.t * 2.1) * 2.2;
    c.station = alt > 900 ? 'ISDN BYALALU' : (alt > 120 ? 'ISTRAC BENGALURU' : 'ISTRAC BENGALURU');
    c.mode = linkUp ? 'S-BAND TM + PHONE LINK' : 'S-BAND TM';
    c.down = 2.2 + (linkUp ? 1.4 : 0) + Math.abs(rnd(this.t * 3)) * 0.4;
    c.up = this.cmdLog.length * 0.35 + (linkUp ? 0.6 : 0.1);
    c.err = Math.max(0, Math.abs(rnd(this.t * 5)) * (linkUp ? 0.2 : 2.4));

    /* -------- navigation & guidance -------- */
    const nv = this.nav;
    const mPerUnit = 3;
    nv.lat = SITE.lat + (sim.pos.z * mPerUnit) / 111320;
    nv.lon = SITE.lon + (sim.pos.x * mPerUnit) / (111320 * Math.cos(SITE.lat * DEG));
    nv.alt = alt;
    nv.sats = 11 + Math.round(Math.sin(this.t * 0.4) * 2);
    nv.fix = nv.sats >= 8 ? 'RTK FIX' : 'GPS FIX';
    const stable = Math.abs(sim.yawRate) < 12;
    nv.star = stable ? 'TRACKER LOCK' : 'SLEWING';
    nv.itrf = sim.bank;
    const vh = Math.hypot(sim.vel.x, sim.vel.z);
    nv.inc = vh > 0.5 ? Math.atan2(sim.vel.y, vh) / DEG : this.orbit.inc;
    nv.cmd = sim.phase === 'idle'
      ? 'HOLD ATTITUDE'
      : (sim.phase === 'flight' ? 'ATT CMD ' + sim.elev.toFixed(0) + '/' + appAzim(sim) : 'COAST');

    /* -------- weather -------- */
    const w = this.weather;
    w.wind = 6.2 + Math.sin(this.t * 0.12) * 2.4 + rnd(this.t * 0.7) * 0.8;
    w.gust = w.wind + 1.6 + Math.abs(rnd(this.t * 1.7)) * 2.2;
    w.gustMax = Math.max(w.gustMax * 0.999, w.gust);
    w.cloud = Math.max(0, Math.min(100, 24 + Math.sin(this.t * 0.09) * 18 + rnd(this.t * 0.3) * 6));
    w.bolt = Math.max(0, Math.min(1, w.cloud / 100 * 0.5 + Math.abs(rnd(this.t * 0.5)) * 0.12));
    w.hum = Math.max(20, Math.min(98, 62 + Math.sin(this.t * 0.07) * 8));
    w.temp = 31 + Math.sin(this.t * 0.05) * 2;
    w.pres = 1004 + Math.sin(this.t * 0.04) * 3;
    w.vis = Math.max(2, 12 - w.cloud / 9);
    const wxOK = w.wind < 20 && w.bolt < 0.5 && w.vis > 4;
    this.set('wx', wxOK ? 'GO' : 'NO-GO');
    if (!wxOK) this.alarm('wx', 'Weather out of limits - wind ' + w.wind.toFixed(1) + ' m/s');
    else this.clearAlarm('wx');

    /* -------- orbital elements -------- */
    const rm = Math.hypot(sim.pos.x * mPerUnit, sim.pos.y * mPerUnit, sim.pos.z * mPerUnit) + R_EARTH;
    const vx = sim.vel.x, vy = sim.vel.y, vz = sim.vel.z;
    const v2 = vx * vx + vy * vy + vz * vz;
    const energy = v2 / 2 - MU / rm;
    const a = -MU / (2 * energy);
    this.orbit.sma = a;
    if (energy < 0 && a > 0) {
      const hx = sim.pos.z * mPerUnit * vy - sim.pos.y * mPerUnit * vz;
      const hy = sim.pos.z * mPerUnit * vx - sim.pos.x * mPerUnit * vz;
      const hz = sim.pos.x * mPerUnit * vy - sim.pos.y * mPerUnit * vx;
      const h = Math.hypot(hx, hy, hz);
      const ecc = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (MU * MU)));
      const inc = h > 1e-3 ? Math.acos(Math.max(-1, Math.min(1, hz / h))) / DEG : 0;
      this.orbit.ecc = ecc;
      this.orbit.peri = a * (1 - ecc);
      this.orbit.apo = a * (1 + ecc);
      this.orbit.inc = inc;
      this.orbit.period = 2 * Math.PI * Math.sqrt(a * a * a / MU);
      this.orbit.type = this.orbit.peri > 0 ? 'ORBITAL' : 'SUBORBITAL';
    } else {
      this.orbit.peri = -rm;
      this.orbit.apo = rm + (v2 / (2 * 9.81));
      this.orbit.inc = 0;
      this.orbit.ecc = 1;
      this.orbit.period = 0;
      this.orbit.type = 'SUBORBITAL';
    }

    /* -------- range safety -------- */
    // planned corridor: 26 deg pitch programme, so downrange = alt * tan(64 deg)
    const nominalDown = alt * Math.tan(64 * DEG);
    const dev = sim.downrange - nominalDown;
    this.range.devKm = dev / 1000;
    // ground-track azimuth: while the vehicle is still climbing straight up the
    // track has no defined azimuth, so hold the nominal corridor until it does
    let azDev = 0;
    if (sim.downrange > 30) {
      const gAz = Math.atan2(sim.pos.x, -sim.pos.z) / DEG;
      azDev = ((gAz - 95 + 540) % 360) - 180;                // planned azimuth 95 deg east
    } else {
      azDev = 0;
    }
    this.range.azDev = azDev;
    const offCourse = sim.phase !== 'idle' && sim.phase !== 'landed' && sim.phase !== 'countdown' &&
                      sim.downrange > 30 &&
                      (Math.abs(this.range.devKm) > this.range.limitKm || Math.abs(azDev) > this.range.azLimit);
    this.range.state = offCourse ? 'OFF COURSE' : 'SAFE';
    this.set('rs', offCourse ? 'NO-GO' : 'GO');
    if (offCourse) this.alarm('rs', 'Range safety - deviation ' + this.range.devKm.toFixed(2) + ' km', 'red');
    else this.clearAlarm('rs');

    /* -------- flight events / checklist -------- */
    this.set('lc', sim.phase === 'idle' ? 'GO' : 'COMPLETE');
    this.set('prop', p.tankP > 45 ? 'GO' : 'NO-GO');
    this.set('gnc', nv.star === 'TRACKER LOCK' ? 'GO' : 'NO-GO');
    this.set('tm', c.lock ? 'GO' : 'NO-GO');
    this.set('ign', sim.phase === 'idle' ? 'PENDING' : 'COMPLETE');
    if (sim.q > this.peakQ) this.peakQ = sim.q;
    if (!this.maxQDone && sim.phase === 'flight' && sim.q > 0 && sim.q < this.peakQ - 2) {
      this.maxQDone = true; this.set('mq', 'GO');
    }
    if (!this.maxQDone && this.peakQ > 20 && sim.q <= this.peakQ - 2) this.maxQDone = true;
    if (!this.sepDone && sim.fuelPct < 0.45 && sim.phase === 'flight') {
      this.sepDone = true; this.set('sep', 'GO');
      this.logCommand('STAGE SEP CONFIRMED');
    }
    if (!this.fairDone && alt > 260 && sim.phase === 'flight') {
      this.fairDone = true; this.set('fair', 'GO');
    }
    if (!this.insertDone && sim.phase === 'flight' && sim.thrustN === 0 && sim.fuelPct <= 0) {
      this.insertDone = true; this.set('orb', 'GO');
    }
    // flight events become uplink commands in the history panel
    for (const ev of (sim.lastEvents || [])) {
      this.logCommand(ev.text);
    }
    if (sim.gLoad > 6) this.alarm('gload', 'G-load high - ' + sim.gLoad.toFixed(1) + ' g');
    else this.clearAlarm('gload');
    if (sim.tiltAlarm) this.alarm('tilt', 'Safe tilt limit exceeded - ' + sim.tilt.toFixed(1) + ' deg (limit ' + this.cfg.safeTiltLimit + ' deg)', 'red');
    else this.clearAlarm('tilt');
  }
}

function appAzim(sim) {
  const a = Math.atan2(sim.axis.x, -sim.axis.z) / DEG;
  return ((a % 360) + 360) % 360;
}
