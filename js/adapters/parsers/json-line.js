/*
 * Parser: one JSON object per line.
 *
 *   {"t":12.5,"alt_m":148.2,"vel_ms":91.7,"pitch":71.4,"roll":-2.6,"yaw":183.5}
 *
 * Field names may be the model names or the usual short names. A field that
 * is not there stays null.
 */
import { makeSample } from '../model.js';

const ALIASES = {
  t: ['t', 't_s', 'time', 'timestamp'],
  alt_m: ['alt_m', 'alt', 'altitude', 'height'],
  vel_ms: ['vel_ms', 'vel', 'velocity', 'speed'],
  accel_x: ['accel_x', 'ax', 'acc_x'],
  accel_y: ['accel_y', 'ay', 'acc_y'],
  accel_z: ['accel_z', 'az', 'acc_z'],
  pitch: ['pitch', 'elev', 'elevation'],
  roll: ['roll', 'bank'],
  yaw: ['yaw', 'hdg', 'heading', 'azim'],
  pressure_pa: ['pressure_pa', 'pressure', 'pa'],
  temp_c: ['temp_c', 'temp', 'temperature'],
  batt_v: ['batt_v', 'battery_v', 'batt', 'battery'],
  lat: ['lat', 'latitude'],
  lon: ['lon', 'lng', 'longitude'],
  gps_fix: ['gps_fix', 'fix', 'gps'],
  state: ['state', 'phase', 'mode'],
  rssi: ['rssi', 'signal'],
  packet_seq: ['packet_seq', 'seq', 'sequence']
};

export const jsonLine = {
  label: 'JSON line (one object per line)',

  detect(line) {
    const s = String(line == null ? '' : line).trim();
    if (s.charAt(0) !== '{' || s.charAt(s.length - 1) !== '}') return false;
    try { return !!JSON.parse(s); } catch (e) { return false; }
  },

  parse(line) {
    let obj;
    try { obj = JSON.parse(String(line == null ? '' : line).trim()); } catch (e) { return null; }
    if (!obj || typeof obj !== 'object') return null;
    const out = {};
    Object.keys(ALIASES).forEach(function (field) {
      const names = ALIASES[field];
      for (let i = 0; i < names.length; i++) {
        const v = obj[names[i]];
        if (v === undefined || v === null) continue;
        if (field === 'gps_fix' || field === 'state') out[field] = String(v);
        else {
          const num = Number(v);
          if (isFinite(num)) out[field] = num;
        }
        return;
      }
    });
    const sample = makeSample(out, {});
    return { sample: sample, extra: sample.extra };
  }
};
