/*
 * Parser: JESKO flight computer, CSV over the wire.
 *
 *   t,alt,vel,pitch,roll,yaw,batt
 *
 * t = mission time (s), alt = altitude (m), vel = speed (m/s),
 * pitch = nose elevation (deg), roll = bank (deg), yaw = heading (deg),
 * batt = battery state of charge (%).
 *
 * The battery is a percentage, not a voltage, so batt_v stays null and the
 * percentage travels in the extra part of the sample.
 */
import { makeSample } from '../model.js';

export const flightComputerCsv = {
  label: 'Flight computer CSV (t,alt,vel,pitch,roll,yaw,batt)',

  detect(line) {
    const p = String(line == null ? '' : line).trim().split(',');
    if (p.length !== 7) return false;
    for (let i = 0; i < p.length; i++) {
      if (p[i].trim() === '' || !isFinite(Number(p[i]))) return false;
    }
    return true;
  },

  parse(line) {
    const raw = String(line == null ? '' : line).trim();
    const p = raw.split(',').map(function (x) { return Number(x.trim()); });
    if (p.length !== 7 || p.some(function (n) { return !isFinite(n); })) return null;
    const sample = makeSample({
      t: p[0],
      alt_m: p[1],
      vel_ms: p[2],
      pitch: p[3],
      roll: p[4],
      yaw: p[5],
      state: 'flight computer'
    }, { batt_pct: p[6] });
    return { sample: sample, extra: sample.extra };
  }
};
