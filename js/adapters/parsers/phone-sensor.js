/*
 * Parser: the sensor message of the phone page.
 *
 *   {"t":"sensor","seq":42,"elev":71.4,"azim":183.5,"roll":-2.6,"g":[0.1,-9.8,0.2]}
 *
 * elev is the nose elevation above the horizon, azim the heading and g the
 * raw accelerometer reading (gravity included).
 */
import { makeSample } from '../model.js';

export const phoneSensor = {
  label: 'Phone sensor message (elev, azim, roll, g)',

  detect(line) {
    const s = String(line == null ? '' : line).trim();
    if (s.charAt(0) !== '{') return false;
    try {
      const o = JSON.parse(s);
      return !!o && (o.t === 'sensor' || o.elev !== undefined || o.azim !== undefined);
    } catch (e) { return false; }
  },

  parse(line) {
    let o;
    try { o = JSON.parse(String(line == null ? '' : line).trim()); } catch (e) { return null; }
    if (!o || typeof o !== 'object') return null;
    const g = Array.isArray(o.g) ? o.g : null;
    const sample = makeSample({
      pitch: num(o.elev),
      roll: num(o.roll),
      yaw: num(o.azim),
      accel_x: g ? num(g[0]) : null,
      accel_y: g ? num(g[1]) : null,
      accel_z: g ? num(g[2]) : null,
      packet_seq: num(o.seq),
      state: o.src ? String(o.src) : 'phone sensor'
    }, { beta: num(o.beta), gamma: num(o.gamma), alpha: num(o.alpha) });
    return { sample: sample, extra: sample.extra };
  }
};

function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
