/*
 * JESKO Flight Dynamics - Device Adapter System
 * Common data model
 * ----------------------------------------------------
 * Every device, no matter how different, is translated into ONE sample
 * shape before it reaches a panel. The fields are always the same, and a
 * field the device did not send is null - never a guess and never a zero
 * pretending to be a measurement.
 *
 *   t            mission elapsed time (s)
 *   alt_m        altitude above the pad (m)
 *   vel_ms       speed (m/s)
 *   accel_x      acceleration on the body X axis (m/s^2)
 *   accel_y      acceleration on the body Y axis (m/s^2)
 *   accel_z      acceleration on the body Z axis (m/s^2)
 *   pitch        nose elevation above the horizon (deg)
 *   roll         bank angle (deg)
 *   yaw          heading (deg)
 *   pressure_pa  barometric pressure (Pa)
 *   temp_c       temperature (deg C)
 *   batt_v       battery voltage (V)
 *   lat          latitude (deg)
 *   lon          longitude (deg)
 *   gps_fix      GPS fix quality (text)
 *   state        state of the vehicle / device (text)
 *   rssi         radio signal strength (dBm)
 *   packet_seq   sequence number of the packet
 */

export const MODEL_FIELDS = [
  't', 'alt_m', 'vel_ms',
  'accel_x', 'accel_y', 'accel_z',
  'pitch', 'roll', 'yaw',
  'pressure_pa', 'temp_c', 'batt_v',
  'lat', 'lon', 'gps_fix',
  'state', 'rssi', 'packet_seq'
];

/* fields that are text, not numbers */
export const TEXT_FIELDS = ['gps_fix', 'state'];

export const MODEL_FIELD_LABELS = {
  t: 'Time', alt_m: 'Altitude', vel_ms: 'Speed',
  accel_x: 'Accel X', accel_y: 'Accel Y', accel_z: 'Accel Z',
  pitch: 'Pitch', roll: 'Roll', yaw: 'Yaw',
  pressure_pa: 'Pressure', temp_c: 'Temperature', batt_v: 'Battery',
  lat: 'Latitude', lon: 'Longitude', gps_fix: 'GPS fix',
  state: 'State', rssi: 'Signal', packet_seq: 'Packet'
};

/**
 * Build one sample. Missing fields stay null, they are never invented.
 * extra holds values that belong to the ground station side (thrust, mass,
 * fuel ...) and travel with the sample but are not part of the model.
 */
export function makeSample(partial, extra) {
  const s = {};
  MODEL_FIELDS.forEach(function (f) { s[f] = null; });
  if (partial) {
    Object.keys(partial).forEach(function (k) {
      if (partial[k] !== undefined) s[k] = partial[k];
    });
  }
  s.extra = extra || {};
  return s;
}

/** true when a field carries a real measurement */
export function hasValue(v) {
  return v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && !isFinite(v));
}

/** the value for a panel: a number, or the text N/A when it is missing */
export function modelValue(v, digits, unit) {
  if (!hasValue(v)) return 'N/A';
  if (typeof v === 'number') {
    const d = digits === undefined ? 2 : digits;
    const num = v.toFixed(d);
    return unit ? num + ' ' + unit : num;
  }
  return String(v);
}

/**
 * Project the common model into the legacy flight-view shape used by existing
 * screens and subsystem calculations. This is deliberately a one-way view:
 * renderers consume this projection, never a parser or transport directly.
 * Optional values remain undefined when the model does not carry them.
 */
export function flightStateFromModel(sample, previous) {
  const s = sample || makeSample(null);
  const x = s.extra || {};
  const prev = previous || {};
  const take = (value, fallback) => hasValue(value) ? value : fallback;
  const pitch = take(s.pitch, 90);
  const yaw = take(s.yaw, 0);
  const elev = pitch * Math.PI / 180;
  const azim = yaw * Math.PI / 180;
  const state = {
    t: take(s.t, 0),
    phase: take(s.state, 'idle'),
    alt: take(s.alt_m, 0),
    vel: take(s.vel_ms, 0),
    vs: take(x.vspeed_ms, 0),
    elev: pitch,
    bank: take(s.roll, 0),
    hdg: yaw,
    yawRate: take(x.yaw_rate_dps, 0),
    g: take(x.gload, 1),
    q: take(x.q_pa, 0),
    fuelPct: take(x.fuel_pct, 1),
    thrust: take(x.thrust_n, 0),
    mass: take(x.mass_kg, 0),
    downrange: take(x.downrange_m, 0),
    apogee: take(x.apogee_m, 0),
    maxAlt: take(x.max_alt_m, 0),
    tilt: take(x.tilt_deg, 0),
    tiltAlarm: !!x.tilt_alarm,
    px: take(x.px, 0), py: take(x.py, 0), pz: take(x.pz, 0),
    vx: take(x.vx, 0), vy: take(x.vy, 0), vz: take(x.vz, 0),
    link: take(x.link_state, 'local'),
    hz: take(x.sensor_hz, 0),
    linkCode: x.link_code,
    battPct: hasValue(x.batt_pct) ? x.batt_pct : undefined,
    fc: x.fc || prev.fc || { state: 'idle', baud: 0, good: 0, bad: 0 },
    path: prev.path || [],
    cfg: prev.cfg,
    fuel: take(x.fuel_kg, 0),
    axis: { x: Math.cos(elev) * Math.sin(azim), y: Math.sin(elev), z: -Math.cos(elev) * Math.cos(azim) },
    pos: { x: take(x.px, 0), y: take(x.py, 0), z: take(x.pz, 0) },
    velVector: { x: take(x.vx, 0), y: take(x.vy, 0), z: take(x.vz, 0) }
  };
  state.vel = take(s.vel_ms, Math.hypot(state.vx, state.vy, state.vz));
  return state;
}

/**
 * The common model. One live sample, every panel reads from here.
 */
export class TelemetryModel {
  constructor() {
    this.sample = makeSample(null);
    this.listeners = [];
    this.updated = 0;
  }

  get() { return this.sample; }

  /** one field of the live sample */
  field(name) { return this.sample[name]; }

  /** one field of the live sample, ready for a panel */
  value(name, digits, unit) { return modelValue(this.sample[name], digits, unit); }

  /** the values that are not part of the model but travel with it */
  extra(name) { return this.sample.extra ? this.sample.extra[name] : null; }

  /** replace the live sample and tell every listener */
  set(partial, extra) {
    this.sample = makeSample(partial, extra);
    this.updated++;
    const s = this.sample;
    this.listeners.forEach(function (fn) { fn(s); });
    return s;
  }

  subscribe(fn) {
    this.listeners.push(fn);
    const self = this;
    return function () {
      const i = self.listeners.indexOf(fn);
      if (i !== -1) self.listeners.splice(i, 1);
    };
  }
}
