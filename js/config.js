/*
 * Vehicle configuration - the single source of truth for the rocket.
 *
 * Everything the dashboard shows about the vehicle (dry mass, propellant mass,
 * engine thrust, burn time, safe tilt limit) comes from here. The flight
 * simulator and the mission systems model read this object, so changing a
 * number and hitting APPLY re-tunes mass, thrust, burn duration, phase
 * timings, telemetry and the alarm limits in one shot.
 *
 * Configs are plain JSON so they can be saved, re-loaded and exported.
 */

import { store, KEYS } from './shared.js';

export const CONFIG_VERSION = '1.1';
export const STORAGE_KEY = 'jesko.vehicle.config.v1';

/* the rocket the dashboard has been flying with so far */
export const DEFAULT_CONFIG = {
  name: 'JESKO-II',
  dryMass: 120,
  propellantMass: 60,
  thrust: 3200,
  burnTime: 13.95,
  safeTiltLimit: 25
};

/* sample config shipped with the app */
export const PRESET_STUDENT = {
  name: 'Student Model Rocket',
  dryMass: 12,
  propellantMass: 4,
  thrust: 220,
  burnTime: 4,
  safeTiltLimit: 25
};

export const PRESETS = [
  { id: 'jesko', label: 'JESKO-II (default)', data: DEFAULT_CONFIG },
  { id: 'student', label: 'Student Model Rocket', data: PRESET_STUDENT }
];

const LIMITS = {
  name: { min: 1, max: 40 },
  dryMass: { min: 0.1, max: 5000 },
  propellantMass: { min: 0.05, max: 5000 },
  thrust: { min: 1, max: 200000 },
  burnTime: { min: 0.1, max: 900 },
  safeTiltLimit: { min: 1, max: 89 }
};

function num(v, def) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return isFinite(n) ? n : def;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export class VehicleConfig {
  constructor(raw) {
    this.raw = {};
    this.errors = [];
    this.set(raw || DEFAULT_CONFIG);
  }

  /* ---------------- set / validate ---------------- */
  set(raw) {
    this.errors = [];
    const src = raw || {};
    const name = String(src.name === undefined ? DEFAULT_CONFIG.name : src.name).trim().slice(0, LIMITS.name.max);
    const out = {
      name: name || DEFAULT_CONFIG.name,
      dryMass: num(src.dryMass, DEFAULT_CONFIG.dryMass),
      propellantMass: num(src.propellantMass, DEFAULT_CONFIG.propellantMass),
      thrust: num(src.thrust, DEFAULT_CONFIG.thrust),
      burnTime: num(src.burnTime, DEFAULT_CONFIG.burnTime),
      safeTiltLimit: num(src.safeTiltLimit, DEFAULT_CONFIG.safeTiltLimit)
    };
    for (const key of Object.keys(LIMITS)) {
      const lim = LIMITS[key];
      if (key === 'name') {
        if (!out.name) { out.name = DEFAULT_CONFIG.name; this.errors.push('name: empty, defaulted'); }
        else if (out.name.length > lim.max) { out.name = out.name.slice(0, lim.max); this.errors.push('name: truncated to ' + lim.max + ' chars'); }
        continue;
      }
      const v = out[key];
      if (typeof v !== 'number' || !isFinite(v)) {
        out[key] = DEFAULT_CONFIG[key];
        this.errors.push(key + ': invalid value, defaulted');
      } else if (v < lim.min || v > lim.max) {
        out[key] = clamp(v, lim.min, lim.max);
        this.errors.push(key + ': clamped to ' + out[key] + ' (allowed ' + lim.min + '-' + lim.max + ')');
      }
    }
    this.raw = out;
    return this.raw;
  }

  /* ---------------- derived values ---------------- */
  get name() { return this.raw.name; }
  get dryMass() { return this.raw.dryMass; }
  get propellantMass() { return this.raw.propellantMass; }
  get thrust() { return this.raw.thrust; }
  get burnTime() { return this.raw.burnTime; }
  get safeTiltLimit() { return this.raw.safeTiltLimit; }

  /** propellant mass flow, kg/s */
  get burnRate() { return this.raw.propellantMass / this.raw.burnTime; }
  /** wet mass at ignition, kg */
  get wetMass() { return this.raw.dryMass + this.raw.propellantMass; }
  /** thrust-to-weight at ignition */
  get twr() { return this.raw.thrust / (this.wetMass * 9.81); }
  /** specific impulse implied by thrust and mass flow, s */
  get isp() { return this.raw.thrust / (this.burnRate * 9.81); }
  /** ideal delta-v over the burn, m/s */
  get deltaV() {
    const i = this.isp;
    const r = this.wetMass / this.raw.dryMass;
    return i > 0 ? i * 9.81 * Math.log(r) : 0;
  }
  /** propellant fraction of total mass */
  get massRatio() { return this.raw.propellantMass / this.wetMass; }

  /* ---------------- JSON ---------------- */
  toJSON() {
    return {
      app: 'JESKO Rocket Telemetry',
      kind: 'vehicle-config',
      version: CONFIG_VERSION,
      savedAt: new Date().toISOString(),
      vehicle: {
        name: this.raw.name,
        dryMass: this.raw.dryMass,
        propellantMass: this.raw.propellantMass,
        thrust: this.raw.thrust,
        burnTime: this.raw.burnTime,
        safeTiltLimit: this.raw.safeTiltLimit
      },
      // the flight rules of the operator travel with the vehicle config
      rules: store.get(KEYS.rules, [])
    };
  }

  static fromJSON(obj) {
    if (!obj) throw new Error('Empty config file');
    const v = obj.vehicle || obj;
    if (typeof v !== 'object') throw new Error('Config file has no vehicle section');
    const cfg = new VehicleConfig({
      name: v.name,
      dryMass: v.dryMass,
      propellantMass: v.propellantMass !== undefined ? v.propellantMass : v.fuelMass,
      thrust: v.thrust !== undefined ? v.thrust : v.thrustN,
      burnTime: v.burnTime !== undefined ? v.burnTime : v.burnTimeS,
      safeTiltLimit: v.safeTiltLimit !== undefined ? v.safeTiltLimit : v.safeTiltLimitDeg
    });
    // rules stored in the file are applied as well
    const rules = obj.rules || (obj.flightRules);
    if (Array.isArray(rules)) {
      try { store.set(KEYS.rules, rules); } catch (e) { /* ignore */ }
    }
    return cfg;
  }

  /* ---------------- local storage ---------------- */
  save() {
    try {
      store.set(KEYS.config, this.toJSON());
      return true;
    } catch (e) {
      return false;
    }
  }

  static load() {
    try {
      const raw = store.get(KEYS.config, null);
      if (!raw) return null;
      return VehicleConfig.fromJSON(raw);
    } catch (e) {
      return null;
    }
  }

  static clear() {
    try { store.remove(KEYS.config); } catch (e) {}
  }

  /** watch for the config changing on another page */
  static onChange(fn) {
    return store.subscribe(KEYS.config, function (value, origin) {
      if (!value || !value.vehicle) return;
      try { fn(VehicleConfig.fromJSON(value), origin); } catch (e) { /* ignore */ }
    });
  }

  /* ---------------- file export / import ---------------- */
  exportFile() {
    const json = JSON.stringify(this.toJSON(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    const slug = (this.raw.name || 'vehicle').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    a.href = URL.createObjectURL(blob);
    a.download = slug + '-vehicle-config.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  static parseFile(text) {
    return VehicleConfig.fromJSON(JSON.parse(text));
  }
}
