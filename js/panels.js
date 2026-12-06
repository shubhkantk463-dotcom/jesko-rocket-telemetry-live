/*
 * Mission panels: DOM updates for every subsystem, the top-down trajectory
 * map, the GO/NO-GO checklist, alarms and the command history.
 */
const $ = id => document.getElementById(id);

function setText(id, value) {
  const el = $(id);
  if (!el) return;
  const t = String(value);
  if (el.textContent !== t) el.textContent = t;
}
function setBar(id, pct) {
  const el = $(id);
  if (!el) return;
  el.style.width = Math.max(0, Math.min(100, pct)).toFixed(1) + '%';
}
function setClass(id, cls) {
  const el = $(id);
  if (!el) return;
  if (el.className !== cls) el.className = cls;
}

export class Panels {
  constructor(systems) {
    this.sys = systems;
    this.mapCanvas = $('trajMap');
    this.mapCtx = this.mapCanvas ? this.mapCanvas.getContext('2d') : null;
    this.mapPath = [];
    this.lastStates = {};
    this.lastAlarmSig = '';
    this.lastCmdSig = '';
    this.resizeMap();
    window.addEventListener('resize', () => this.resizeMap());
  }

  resizeMap() {
    if (!this.mapCanvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.mapCanvas.clientWidth || 260;
    const h = this.mapCanvas.clientHeight || 200;
    this.mapCanvas.width = Math.round(w * dpr);
    this.mapCanvas.height = Math.round(h * dpr);
    this.mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.mapW = w; this.mapH = h;
  }

  /* ---------------- top-down trajectory map ---------------- */
  drawMap(sim) {
    const ctx = this.mapCtx;
    if (!ctx) return;
    const w = this.mapW, h = this.mapH;
    ctx.clearRect(0, 0, w, h);

    const pad = sim.pos;
    const km = 3 / 1000;                       // world units -> km
    const scale = Math.min(w / 3.4, h / 2.2); // fit ~3.4 km across
    const ox = w * 0.28, oy = h * 0.5;

    const PX = x => ox + x * km * scale;
    const PY = z => oy + z * km * scale;

    // range rings
    ctx.strokeStyle = 'rgba(120,170,220,0.22)';
    ctx.lineWidth = 1;
    ctx.font = '600 8px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(140,180,220,0.55)';
    ctx.textAlign = 'left';
    for (let r = 0.5; r <= 3; r += 0.5) {
      ctx.beginPath();
      ctx.arc(PX(0), PY(0), r * km * scale, 0, Math.PI * 2);
      ctx.stroke();
      if (r <= 3) ctx.fillText(r.toFixed(1) + 'km', PX(0) + 3, PY(0) - r * km * scale - 2);
    }

    // safety corridor (planned azimuth 95 deg, +/- 2 km downrange, +/- 0.35 km cross)
    const az = 95 * Math.PI / 180;
    const fx = Math.sin(az), fz = -Math.cos(az);
    const rx = Math.cos(az), rz = Math.sin(az);
    ctx.beginPath();
    ctx.moveTo(PX(0), PY(0));
    ctx.lineTo(PX(fx * 2600 + rx * 350), PY(fz * 2600 + rz * 350));
    ctx.lineTo(PX(fx * 2600 - rx * 350), PY(fz * 2600 - rz * 350));
    ctx.closePath();
    ctx.fillStyle = this.sys.range.state === 'SAFE' ? 'rgba(79,227,164,0.10)' : 'rgba(255,96,112,0.16)';
    ctx.fill();
    ctx.strokeStyle = this.sys.range.state === 'SAFE' ? 'rgba(79,227,164,0.45)' : 'rgba(255,96,112,0.6)';
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // nominal path
    ctx.strokeStyle = 'rgba(79,216,255,0.75)';
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(PX(0), PY(0));
    ctx.lineTo(PX(fx * 2600), PY(fz * 2600));
    ctx.stroke();
    ctx.setLineDash([]);

    // actual path
    const path = sim.path;
    if (path.length >= 6) {
      ctx.strokeStyle = '#ffa14f';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < path.length; i += 3) {
        const X = PX(path[i] * 3), Y = PY(path[i + 2] * 3);
        if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
      }
      ctx.stroke();
    }

    // pad
    ctx.fillStyle = '#9fb6d0';
    ctx.beginPath();
    ctx.arc(PX(0), PY(0), 3.5, 0, Math.PI * 2);
    ctx.fill();

    // vehicle
    const vx = PX(pad.x * 3), vy = PY(pad.z * 3);
    ctx.save();
    ctx.translate(vx, vy);
    ctx.rotate(Math.atan2(sim.vel.z, sim.vel.x) || 0);
    ctx.fillStyle = '#4fd8ff';
    ctx.beginPath();
    ctx.moveTo(7, 0); ctx.lineTo(-5, 4); ctx.lineTo(-5, -4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(160,195,230,0.8)';
    ctx.font = '600 8px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText('NOMINAL', w - 6, 12);
    ctx.fillStyle = 'rgba(255,161,79,0.9)';
    ctx.fillText('ACTUAL', w - 6, 23);
    ctx.fillStyle = 'rgba(120,170,220,0.6)';
    ctx.textAlign = 'left';
    ctx.fillText('TOP-DOWN - 1 unit = 3 m', 6, h - 6);
  }

  /* ---------------- checklist + alarms + commands ---------------- */
  renderChecklist() {
    const list = $('checklist');
    if (!list) return;
    for (const c of this.sys.checklist) {
      const key = 'ck_' + c.id;
      if (this.lastStates[key] === c.state) continue;
      this.lastStates[key] = c.state;
      let row = list.querySelector('[data-id="' + c.id + '"]');
      if (!row) {
        row = document.createElement('li');
        row.setAttribute('data-id', c.id);
        row.innerHTML = '<span class="ck-label"></span><span class="ck-state"></span>';
        list.appendChild(row);
      }
      row.querySelector('.ck-label').textContent = c.label;
      const st = row.querySelector('.ck-state');
      st.textContent = c.state;
      st.className = 'ck-state ck-' + c.state.toLowerCase().replace(/[^a-z]/g, '');
    }
  }

  renderAlarms() {
    const list = $('alarmList');
    if (!list) return;
    const sig = this.sys.alarms.map(a => a.key).join(',');
    if (sig === this.lastAlarmSig) return;
    this.lastAlarmSig = sig;
    list.innerHTML = '';
    if (!this.sys.alarms.length) {
      const li = document.createElement('li');
      li.className = 'alarm-ok';
      li.textContent = 'NO ACTIVE ALARMS';
      list.appendChild(li);
      return;
    }
    for (const a of this.sys.alarms) {
      const li = document.createElement('li');
      li.className = a.level === 'red' ? 'alarm-red' : 'alarm-warn';
      li.textContent = a.text;
      list.appendChild(li);
    }
  }

  renderCommands() {
    const list = $('cmdLog');
    if (!list) return;
    const sig = this.sys.cmdLog.length + ':' + (this.sys.cmdLog[0] ? this.sys.cmdLog[0].text : '');
    if (sig === this.lastCmdSig) return;
    this.lastCmdSig = sig;
    list.innerHTML = '';
    for (const c of this.sys.cmdLog) {
      const li = document.createElement('li');
      li.textContent = c.text;
      list.appendChild(li);
    }
    if (!this.sys.cmdLog.length) {
      const li = document.createElement('li');
      li.className = 'cmd-empty';
      li.textContent = 'NO COMMANDS SENT';
      list.appendChild(li);
    }
  }

  /* ---------------- per-frame panel update ---------------- */
  update(sim, linkInfo) {
    const s = this.sys;

    /* trajectory + orbit - a suborbital vehicle has no real orbit, so the
       achieved apogee is shown instead of an osculating ground-level orbit */
    const sub = s.orbit.type !== 'ORBITAL';
    setText('orbApo', sub ? Math.round(Math.max(sim.maxAlt, sim.apogee)) + ' m' : Math.round(s.orbit.apo) + ' m');
    setText('orbPeri', sub ? 'RE-ENTRY / SUBORBITAL' : Math.round(s.orbit.peri) + ' m');
    setText('orbInc', s.orbit.inc.toFixed(2) + '\u00b0');
    setText('orbPeriod', sub ? 'N/A - SUBORBITAL' : (s.orbit.period / 60).toFixed(1) + ' min');
    setText('orbType', s.orbit.type);
    setText('orbEcc', s.orbit.ecc.toFixed(4));
    setText('orbDown', Math.round(sim.downrange) + ' m');
    setText('orbVel', sim.speed.toFixed(1) + ' m/s');
    setText('orbIncV', s.nav.inc.toFixed(2) + '\u00b0');
    this.drawMap(sim);

    /* propulsion */
    setText('prFuel', s.prop.fuel.toFixed(1) + ' %');
    setText('prOx', s.prop.ox.toFixed(1) + ' %');
    setText('prTankP', s.prop.tankP.toFixed(1) + ' bar');
    setText('prChamberP', s.prop.chamberP.toFixed(1) + ' bar');
    setText('prThrust', Math.round(s.prop.thrust) + ' N');
    setText('prIsp', s.prop.isp.toFixed(0) + ' s');
    setText('prTemp', Math.round(s.prop.temp) + ' K');
    setText('prEngine', s.prop.engine);
    setText('prStage', s.prop.stage);
    setText('prFairing', s.prop.fairing);
    setBar('prFuelBar', s.prop.fuel);
    setBar('prOxBar', s.prop.ox);
    setClass('prEngine', s.prop.engine === 'ON' ? 'val on' : 'val');

    /* power */
    setText('pwVolt', s.power.busV.toFixed(2) + ' V');
    setText('pwAmp', s.power.busA.toFixed(2) + ' A');
    setText('pwSoc', s.power.soc.toFixed(1) + ' %');
    setText('pwSolar', s.power.solar.toFixed(2) + ' kW');
    setText('pwArray', s.power.array);
    setBar('pwSocBar', s.power.soc);

    /* thermal */
    setText('thChamber', Math.round(s.thermal.chamber) + ' K');
    setText('thEngine', Math.round(s.thermal.engine) + ' K');
    setText('thAvionics', Math.round(s.thermal.avionics) + ' K');
    setText('thTank', Math.round(s.thermal.tank) + ' K');
    setText('thBatt', Math.round(s.thermal.batt) + ' K');
    setBar('thEngineBar', Math.min(100, s.thermal.engine / 34));
    setBar('thAvionicsBar', Math.min(100, (s.thermal.avionics - 280) / 0.8));

    /* communications */
    setText('cmRssi', s.comms.rssi.toFixed(0) + ' dBm');
    setText('cmStation', s.comms.station);
    setText('cmMode', s.comms.mode);
    setText('cmDown', s.comms.down.toFixed(2) + ' kbps');
    setText('cmUp', s.comms.up.toFixed(2) + ' kbps');
    setText('cmErr', s.comms.err.toFixed(2) + ' %');
    setText('cmLock', s.comms.lock ? 'LOCKED' : 'NO LOCK');
    setBar('cmSigBar', Math.max(0, Math.min(100, (s.comms.rssi + 100) * 1.6)));

    /* navigation & guidance */
    setText('nvLat', s.nav.lat.toFixed(5) + '\u00b0');
    setText('nvLon', s.nav.lon.toFixed(5) + '\u00b0');
    setText('nvAlt', Math.round(s.nav.alt) + ' m');
    setText('nvSats', s.nav.sats + ' sats');
    setText('nvFix', s.nav.fix);
    setText('nvStar', s.nav.star);
    setText('nvCmd', s.nav.cmd);

    /* weather */
    setText('wxWind', s.weather.wind.toFixed(1) + ' m/s');
    setText('wxGust', s.weather.gust.toFixed(1) + ' m/s');
    setText('wxCloud', Math.round(s.weather.cloud) + ' %');
    setText('wxHum', Math.round(s.weather.hum) + ' %');
    setText('wxBolt', (s.weather.bolt * 100).toFixed(0) + ' %');
    setText('wxTemp', s.weather.temp.toFixed(1) + ' \u00b0C');
    setText('wxPres', Math.round(s.weather.pres) + ' hPa');
    setText('wxVis', s.weather.vis.toFixed(1) + ' km');
    setClass('wxWind', s.weather.wind > 20 ? 'val alarm' : 'val');
    setClass('wxBolt', s.weather.bolt > 0.5 ? 'val alarm' : 'val');

    /* range safety */
    setText('rsState', s.range.state);
    setText('rsDev', s.range.devKm.toFixed(2) + ' km');
    setText('rsAz', s.range.azDev.toFixed(1) + ' \u00b0');
    setText('rsArm', s.range.arm ? 'ARMED' : 'SAFE');
    setClass('rsState', s.range.state === 'SAFE' ? 'val ok' : 'val alarm');
    setClass('rsArm', s.range.arm ? 'val alarm' : 'val ok');

    /* checklist + alarms + commands */
    this.renderChecklist();
    this.renderAlarms();
    this.renderCommands();

    /* master GO / NO-GO */
    const noGo = s.checklist.some(c => c.state === 'NO-GO');
    const master = $('masterGo');
    if (master) {
      master.textContent = noGo ? 'NO-GO' : 'GO';
      master.className = 'chip ' + (noGo ? 'chip-bad' : 'chip-go');
    }
  }
}
