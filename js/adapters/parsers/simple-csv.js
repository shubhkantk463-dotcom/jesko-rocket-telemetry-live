/*
 * Parser: Simple CSV.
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
 * A short, incomplete, non-numeric, or out-of-range reading is ignored.
 * Battery percent is kept in extra; batt_v remains null because the input
 * does not provide a battery voltage.
 */
import { makeSample } from '../model.js';

const HEADER = 't,alt,vel,pitch,roll,yaw,batt';

/** Shared validation used by both the adapter parser and Web Serial link. */
export function parseSimpleCsvLine(line) {
  const raw = String(line == null ? '' : line).trim();
  if (!raw) return { ok: false, reason: 'empty', silent: true };
  if (raw.toLowerCase().replace(/\s+/g, '') === HEADER) {
    return { ok: false, reason: 'header', silent: true, header: true };
  }
  if (raw.length > 240) return { ok: false, reason: 'too long' };
  const parts = raw.split(',');
  if (parts.length !== 7) return { ok: false, reason: 'expected 7 fields, got ' + parts.length };
  const values = [];
  for (let i = 0; i < parts.length; i++) {
    const value = parts[i].trim();
    if (!value) return { ok: false, reason: 'empty field ' + (i + 1) };
    const number = Number(value);
    if (!Number.isFinite(number)) return { ok: false, reason: 'field ' + (i + 1) + ' is not a number' };
    values.push(number);
  }
  if (values[0] < 0) return { ok: false, reason: 'negative time' };
  if (values[1] < -1) return { ok: false, reason: 'negative altitude' };
  if (values[2] < 0) return { ok: false, reason: 'negative speed' };
  if (values[6] < 0 || values[6] > 100) return { ok: false, reason: 'battery out of range' };
  return { ok: true, values, raw };
}

export const simpleCsv = {
  label: 'Simple CSV - t,alt,vel,pitch,roll,yaw,batt',

  detect(line) {
    const result = parseSimpleCsvLine(line);
    return result.ok || !!result.header;
  },

  isHeader(line) {
    return !!parseSimpleCsvLine(line).header;
  },

  parse(line) {
    const result = parseSimpleCsvLine(line);
    if (!result.ok) return null;
    const p = result.values;
    const sample = makeSample({
      t: p[0],
      alt_m: p[1],
      vel_ms: p[2],
      pitch: p[3],
      roll: p[4],
      yaw: p[5],
      state: 'serial device'
    }, { batt_pct: p[6] });
    return { sample, extra: sample.extra };
  }
};
