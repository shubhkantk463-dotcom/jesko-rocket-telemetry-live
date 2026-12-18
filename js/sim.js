import THREE from './three.js';

export const METERS_PER_UNIT = 3;
const DEG = Math.PI / 180;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const BODY_Y = new THREE.Vector3(0, 1, 0);

export function sphericalAxis(elevDeg, azimDeg, out) {
  const e = elevDeg * DEG, a = azimDeg * DEG;
  const c = Math.cos(e);
  return (out || new THREE.Vector3()).set(c * Math.sin(a), Math.sin(e), -c * Math.cos(a));
}

export class FlightSim {
  constructor() {
    this.cfg = {
      dryMass: 120, fuelMass: 60, thrust: 3200, burnRate: 4.3, burnTime: 13.95,
      safeTiltLimit: 25,
      g: 9.81, dragK: 0.00055, chuteDrag: 150, rho: 1.225, cdA: 0.05,
      baseCdA: 0.05, refMass: 180
    };
    this.vehicleName = 'JESKO-II';
    this.tilt = 0;
    this.tiltAlarm = false;
    this._tiltAcc = 0;
    this.events = [];
    this._axis = new THREE.Vector3(0, 1, 0);
    this._x = new THREE.Vector3(1, 0, 0);
    this._z = new THREE.Vector3(0, 0, -1);
    this._m = new THREE.Matrix4();
    this._qr = new THREE.Quaternion();
    this.reset();
  }

  /**
   * Apply a vehicle configuration (name, dry mass, propellant mass, engine
   * thrust, burn time, safe tilt limit). Mass, thrust, burn duration and the
   * tilt alarm limit of the whole dashboard come from here.
   */
  setConfig(v) {
    const src = v || {};
    const n = (x, d) => (typeof x === 'string' ? parseFloat(x) : x);
    const dryMass = n(src.dryMass, this.cfg.dryMass);
    const propMass = n(src.propellantMass, n(src.fuelMass, this.cfg.fuelMass));
    const thrust = n(src.thrust, this.cfg.thrust);
    const burnTime = n(src.burnTime, this.cfg.burnTime);
    const tilt = n(src.safeTiltLimit, this.cfg.safeTiltLimit);
    this.cfg.dryMass = dryMass > 0 ? dryMass : this.cfg.dryMass;
    this.cfg.fuelMass = propMass > 0 ? propMass : this.cfg.fuelMass;
    this.cfg.thrust = thrust > 0 ? thrust : this.cfg.thrust;
    this.cfg.burnTime = burnTime > 0 ? burnTime : this.cfg.burnTime;
    this.cfg.burnRate = this.cfg.fuelMass / this.cfg.burnTime;
    this.cfg.safeTiltLimit = tilt > 0 ? tilt : this.cfg.safeTiltLimit;
    if (src.name) this.vehicleName = String(src.name);
    // keep the remaining propellant fraction when the vehicle is re-configured
    const oldProp = this.cfg.fuelMass;
    const frac = oldProp > 0 ? Math.max(0, Math.min(1, this.fuel / oldProp)) : 1;
    this.fuel = frac * this.cfg.fuelMass;
    this.mass = this.cfg.dryMass + this.fuel;
    // drag area follows vehicle size (area ~ mass^(2/3)) so a smaller rocket
    // does not fly like a brick and the default JESKO-II stays identical
    const wet = this.cfg.dryMass + this.cfg.fuelMass;
    const ratio = Math.pow(wet / this.cfg.refMass, 2 / 3);
    this.cfg.cdA = this.cfg.baseCdA * ratio;
    this.cfg.chuteDrag = 150 * ratio;
    return this.cfg;
  }

  reset() {
    this.pos = new THREE.Vector3(0, 0, 0);
    this.vel = new THREE.Vector3(0, 0, 0);
    this.acc = new THREE.Vector3(0, -this.cfg.g, 0);
    this.quat = new THREE.Quaternion();
    this.cmdQuat = new THREE.Quaternion();
    this.axis = new THREE.Vector3(0, 1, 0);
    this.fuel = this.cfg.fuelMass;
    this.mass = this.cfg.dryMass + this.fuel;
    this.time = 0;
    this.phase = 'idle';
    this.countdown = 0;
    this.thrustN = 0;
    this.gLoad = 1;
    this.maxAlt = 0;
    this.apogee = 0;
    this.downrange = 0;
    this.heading = 0;
    this.prevHeading = 0;
    this.yawRate = 0;
    this.elev = 90;
    this.bank = 0;
    this.path = [];
    this._pathAcc = 0;
    this.trailDirty = true;
    this.maxSpeed = 0;
    this._lowFuelWarned = false;
    this._burnStart = undefined;
    this.battPct = undefined;
    this._lastExternalT = undefined;
    this._externalAscentAlt = null;
    this._externalLastAlt = null;
    this._externalDescendSamples = 0;
    this.tilt = 0;
    this.tiltAlarm = false;
    this._tiltAcc = 0;
  }

  launch() {
    if (this.phase === 'idle' || this.phase === 'landed' || this.phase === 'crashed') {
      this.reset();
      this.phase = 'countdown';
      this.countdown = 3.2;
      this.events.push({ t: 0, text: 'Countdown initiated - all stations clear', kind: 'info' });
      return true;
    }
    return false;
  }

  /**
   * cmd = { elev: nose elevation deg, azim: nose azimuth deg, roll: bank deg }
   * or   cmd = { axis: THREE.Vector3 (unit, world), roll: deg }
   */
  update(dt, cmd) {
    dt = Math.min(dt, 0.05);
    const cfg = this.cfg;

    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.phase = 'flight';
        this.events.push({ t: this.time, text: 'LIFTOFF - ignition confirmed', kind: 'good' });
      }
    }

    // desired nose direction in world space
    if (cmd && cmd.axis) {
      this._axis.copy(cmd.axis).normalize();
    } else {
      sphericalAxis(cmd ? (cmd.elev || 0) : 90, cmd ? (cmd.azim || 0) : 0, this._axis);
    }

    // build target orientation: body +Y (nose) along axis, bank about the nose
    const y = this._axis;
    this._x.set(0, 1, 0).cross(y);
    if (this._x.lengthSq() < 1e-6) this._x.set(1, 0, 0);
    this._x.normalize();
    this._z.copy(this._x).cross(y).normalize();
    this._m.makeBasis(this._x, y, this._z);
    this.cmdQuat.setFromRotationMatrix(this._m);
    if (cmd && cmd.roll) {
      this._qr.setFromAxisAngle(BODY_Y, cmd.roll * DEG);
      this.cmdQuat.multiply(this._qr);
    }

    // attitude servo (bounded, smooth response)
    const alpha = 1 - Math.exp(-4.6 * dt);
    this.quat.slerp(this.cmdQuat, alpha);
    this.axis.set(0, 1, 0).applyQuaternion(this.quat);

    let remaining = dt;
    while (remaining > 0) {
      const h = Math.min(remaining, 1 / 120);
      remaining -= h;
      this.step(h);
    }

    this.time += dt;
    this.updateAngles(dt);

    // tilt angle from vertical + safe-tilt alarm (limit comes from the config)
    this.tilt = Math.acos(Math.max(-1, Math.min(1, this.axis.y))) * 180 / Math.PI;
    const flyingish = this.phase === 'flight' || this.phase === 'coast' ||
                      this.phase === 'apogee' || this.phase === 'descent';
    if (flyingish && this.tilt > this.cfg.safeTiltLimit) {
      this.tiltAlarm = true;
      this._tiltAcc += dt;
      if (this._tiltAcc > 1) {
        this._tiltAcc = 0;
        this.events.push({ t: this.time, text: 'TILT LIMIT EXCEEDED - ' + this.tilt.toFixed(1) + ' deg (limit ' + this.cfg.safeTiltLimit + ' deg)', kind: 'warn' });
      }
    } else {
      this.tiltAlarm = false;
      this._tiltAcc = 0;
    }
    this._pathAcc += dt;
    if (this._pathAcc > 0.04) {
      this._pathAcc = 0;
      if (this.path.length < 9000) {
        this.path.push(this.pos.x, this.pos.y, this.pos.z);
        this.trailDirty = true;
      }
    }
    return this.events.splice(0, this.events.length);
  }

  /**
   * Apply an external flight-computer reading (Web Serial).
   * r = { t, alt, vel, pitch, roll, yaw, batt } - the vehicle is placed
   * from the reading instead of the internal dynamics, so the 3D model,
   * the strip charts and every subsystem panel show the real vehicle.
   */
  applyExternal(r) {
    if (!r) return;
    this.time = r.t;
    this.battPct = r.batt;

    // nose direction from pitch / yaw, bank about the nose
    sphericalAxis(r.pitch, r.yaw, this._axis);
    this._x.set(0, 1, 0).cross(this._axis);
    if (this._x.lengthSq() < 1e-6) this._x.set(1, 0, 0);
    this._x.normalize();
    this._z.copy(this._x).cross(this._axis).normalize();
    this._m.makeBasis(this._x, this._axis, this._z);
    this.cmdQuat.setFromRotationMatrix(this._m);
    if (r.roll) {
      this._qr.setFromAxisAngle(BODY_Y, r.roll * DEG);
      this.cmdQuat.multiply(this._qr);
    }
    this.quat.copy(this.cmdQuat);
    this.axis.set(0, 1, 0).applyQuaternion(this.quat);

    // horizontal travel comes from the heading, altitude from the reading
    const dt = (this._lastExternalT === undefined) ? 0 : Math.max(0, Math.min(0.5, r.t - this._lastExternalT));
    this._lastExternalT = r.t;
    if (dt > 0) {
      const horiz = Math.cos(r.pitch * DEG) * r.vel;
      this.pos.x += (Math.sin(r.yaw * DEG) * horiz * dt) / METERS_PER_UNIT;
      this.pos.z += (-Math.cos(r.yaw * DEG) * horiz * dt) / METERS_PER_UNIT;
    }
    const measuredAlt = Math.max(0, Number(r.alt) || 0);
    const previousAlt = this._externalLastAlt;
    const altitudeDelta = previousAlt === null ? 0 : measuredAlt - previousAlt;
    const moving = Number(r.vel) > 0.5;
    if (!this._externalAscentAlt && moving && altitudeDelta > 0.1) {
      this._externalAscentAlt = Math.max(previousAlt ?? measuredAlt, measuredAlt);
      this._externalDescendSamples = 0;
    }
    if (this._externalAscentAlt !== null) {
      if (altitudeDelta < -1) this._externalDescendSamples += 1;
      else this._externalDescendSamples = 0;
      if (this._externalDescendSamples >= 3) {
        this._externalAscentAlt = null;
        this._externalDescendSamples = 0;
        this.pos.y = measuredAlt / METERS_PER_UNIT;
      } else {
        this._externalAscentAlt = Math.max(this._externalAscentAlt, measuredAlt);
        this.pos.y = this._externalAscentAlt / METERS_PER_UNIT;
      }
    } else {
      this.pos.y = measuredAlt / METERS_PER_UNIT;
    }
    this._externalLastAlt = measuredAlt;
    this.vel.copy(this.axis).multiplyScalar(r.vel);
    this.maxSpeed = Math.max(this.maxSpeed, r.vel);
    if (r.alt > this.maxAlt) this.maxAlt = r.alt;
    this.apogee = Math.max(this.apogee, r.alt);
    this.downrange = Math.hypot(this.pos.x, this.pos.z) * METERS_PER_UNIT;

    this.elev = r.pitch;
    this.bank = r.roll;
    this.heading = ((r.yaw % 360) + 360) % 360;
    this.yawRate = 0;
    this.tilt = Math.acos(Math.max(-1, Math.min(1, this.axis.y))) * 180 / Math.PI;
    this.gLoad = 1;
    this.thrustN = 0;
    if (this.phase === 'idle' || this.phase === 'countdown') this.phase = 'flight';

    this._pathAcc += 0.05;
    if (this._pathAcc > 0.04) {
      this._pathAcc = 0;
      if (this.path.length < 9000) {
        this.path.push(this.pos.x, this.pos.y, this.pos.z);
        this.trailDirty = true;
      }
    }
  }
  step(h) {
    const cfg = this.cfg;
    if (this.phase === 'idle' || this.phase === 'countdown' || this.phase === 'landed' || this.phase === 'crashed') {
      this.vel.set(0, 0, 0);
      this.pos.y = 0;
      this.acc.set(0, -cfg.g, 0);
      this.thrustN = 0;
      this.gLoad = 1;
      return;
    }
    const burning = (this.phase === 'flight') && this.fuel > 0;
    this.thrustN = burning ? cfg.thrust : 0;
    if (burning) {
      const prevFuel = this.fuel;
      if (this._burnStart === undefined) this._burnStart = this.time;
      this.fuel = Math.max(0, this.fuel - cfg.burnRate * h);
      if (prevFuel > 0 && this.fuel === 0) {
        this.phase = 'coast';
        this.events.push({ t: this.time, text: 'Propellant depleted - coast phase (' + cfg.burnTime.toFixed(1) + ' s burn)', kind: 'warn' });
      }
      if (!this._lowFuelWarned && prevFuel > 0 && this.fuel / cfg.fuelMass <= 0.1) {
        this._lowFuelWarned = true;
        this.events.push({ t: this.time, text: 'Propellant low - 10% remaining', kind: 'warn' });
      }
    }
    this.mass = cfg.dryMass + this.fuel;

    const acc = new THREE.Vector3(0, -cfg.g, 0);
    if (this.thrustN > 0) acc.addScaledVector(this.axis, this.thrustN / this.mass);
    const speed = this.vel.length();
    if (speed > 0.05) {
      const chute = (this.phase === 'apogee' || this.phase === 'descent') ? cfg.chuteDrag : 1;
      const dragA = cfg.dragK * chute * speed * speed;
      acc.addScaledVector(this.vel.clone().normalize(), -dragA);
    }
    this.acc.copy(acc);
    this.vel.addScaledVector(acc, h);
    this.pos.addScaledVector(this.vel, h / METERS_PER_UNIT);
    this.maxSpeed = Math.max(this.maxSpeed, this.vel.length());

    const alt = this.pos.y * METERS_PER_UNIT;
    if (alt > this.maxAlt) this.maxAlt = alt;
    this.downrange = Math.hypot(this.pos.x, this.pos.z) * METERS_PER_UNIT;

    if ((this.phase === 'flight' || this.phase === 'coast') && this.vel.y < 0 && this.apogee === 0) {
      this.apogee = this.maxAlt;
      this.phase = 'apogee';
      this.events.push({ t: this.time, text: 'Apogee ' + this.maxAlt.toFixed(0) + ' m - drag chute deployed', kind: 'good' });
    }
    if (this.phase === 'apogee' && this.vel.y < -0.5) this.phase = 'descent';

    if (this.pos.y <= 0 && this.vel.y <= 0 && (this.phase === 'flight' || this.phase === 'coast' || this.phase === 'apogee' || this.phase === 'descent')) {
      this.pos.y = 0;
      const vs = Math.abs(this.vel.y);
      this.vel.set(0, 0, 0);
      this.thrustN = 0;
      if (vs < 12) {
        this.phase = 'landed';
        this.events.push({ t: this.time, text: 'Touchdown - soft landing at ' + vs.toFixed(1) + ' m/s', kind: 'good' });
      } else {
        this.phase = 'crashed';
        this.events.push({ t: this.time, text: 'Hard impact at ' + vs.toFixed(1) + ' m/s', kind: 'warn' });
      }
    }

    const proper = this.acc.clone().sub(new THREE.Vector3(0, -cfg.g, 0));
    this.gLoad = proper.length() / cfg.g;
  }

  updateAngles(dt) {
    this.elev = Math.asin(Math.max(-1, Math.min(1, this.axis.y))) / DEG;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.quat);
    this.bank = Math.atan2(right.y, Math.hypot(right.x, right.z)) / DEG;
    if (Math.abs(this.axis.x) > 1e-4 || Math.abs(this.axis.z) > 1e-4) {
      const h = Math.atan2(this.axis.x, -this.axis.z) / DEG;
      this.heading = (h + 360) % 360;
    }
    let dh = this.heading - this.prevHeading;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    this.yawRate = dt > 0 ? dh / dt : 0;
    this.prevHeading = this.heading;
  }

  get altitude() { return this.pos.y * METERS_PER_UNIT; }
  get speed() { return this.vel.length(); }
  get vspeed() { return this.vel.y; }
  get q() { return 0.5 * this.cfg.rho * this.cfg.cdA * this.speed * this.speed; }
  get fuelPct() { return this.fuel / this.cfg.fuelMass; }
  get angleToGround() { return this.elev; }
}
