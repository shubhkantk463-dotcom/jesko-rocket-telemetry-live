/*
 * Parser: Simple CSV.
 *
 * One reading per line:
 *
 *   t,alt,vel,pitch,roll,yaw,batt
 *
 *   t      mission elapsed time (s)
 *   alt    altitude above the pad (m)
 *   vel    speed (m/s)
 *   pitch  nose elevation above the horizon (deg)
 *   roll   bank angle (deg)
 *   yaw    heading (deg)
 *   batt   battery state of charge (%)
 *
 * A line that is short, that has a gap or that carries something else than
 * a number is ignored - it never reaches a panel.
 *
 * The battery is a percentage and not a voltage, so batt_v stays null and
 * the percentage travels in the extra part of the sample.
 */
import { makeSample } from '../model.js';

export const simpleCsv = {
  label: 'Simple CSV - t,alt,vel,pitch,roll,yaw,batt',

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
    if (p.length !== 7) return null;
    for (let i = 0; i < p.length; i++) {
      if (raw.split(',')[i].trim() === '' || !isFinite(p[i])) return null;
    }
    const sample = makeSample({
      t: p[0],
      alt_m: p[1],
      vel_ms: p[2],
      pitch: p[3],
      roll: p[4],
      yaw: p[5],
      state: 'serial device'
    }, { batt_pct: p[6] });
    return { sample: sample, extra: sample.extra };
  }
};
