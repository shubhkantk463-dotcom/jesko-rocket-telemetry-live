/*
 * Parser: key = value pairs, one reading per line.
 *
 *   T=12.5;ALT=148.2;VEL=91.7;PITCH=71.4;ROLL=-2.6;YAW=183.5;BATT=97.2
 *
 * Separators ; , or a space are all accepted.
 */
import { makeSample } from '../model.js';

const KEYS = {
  t: ['t', 'time', 'tmr'],
  alt_m: ['alt', 'altitude', 'alt_m'],
  vel_ms: ['vel', 'velocity', 'speed', 'vel_ms'],
  accel_x: ['ax', 'accel_x', 'accx'],
  accel_y: ['ay', 'accel_y', 'accy'],
  accel_z: ['az', 'accel_z', 'accz'],
  pitch: ['pitch', 'elev', 'elevation'],
  roll: ['roll', 'bank'],
  yaw: ['yaw', 'hdg', 'heading', 'azim'],
  pressure_pa: ['pressure', 'press', 'pa'],
  temp_c: ['temp', 'temperature'],
  batt_v: ['batt', 'battery', 'batt_v'],
  lat: ['lat', 'latitude'],
  lon: ['lon', 'lng', 'longitude'],
  gps_fix: ['fix', 'gps', 'gps_fix'],
  state: ['state', 'phase', 'mode'],
  rssi: ['rssi', 'signal'],
  packet_seq: ['seq', 'packet', 'packet_seq']
};

export const keyValue = {
  label: 'Key = value pairs (T=1.2;ALT=100;...)',

  detect(line) {
    const s = String(line == null ? '' : line).trim();
    if (s.indexOf('=') === -1) return false;
    return /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(s);
  },

  parse(line) {
    const s = String(line == null ? '' : line).trim();
    if (!s) return null;
    const parts = s.split(/[;,\s]+/);
    const out = {};
    for (let i = 0; i < parts.length; i++) {
      const eq = parts[i].indexOf('=');
      if (eq === -1) continue;
      const key = parts[i].slice(0, eq).trim().toLowerCase();
      const value = parts[i].slice(eq + 1).trim();
      if (value === '') continue;
      const num = Number(value);
      for (const field in KEYS) {
        if (!Object.prototype.hasOwnProperty.call(KEYS, field)) continue;
        const names = KEYS[field];
        if (names.indexOf(key) === -1) continue;
        if (field === 'gps_fix' || field === 'state') out[field] = value;
        else if (isFinite(num)) out[field] = num;
        break;
      }
    }
    if (!Object.keys(out).length) return null;
    const sample = makeSample(out, {});
    return { sample: sample, extra: sample.extra };
  }
};
