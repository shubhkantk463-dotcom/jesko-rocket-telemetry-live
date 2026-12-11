/*
 * Parser: the flight log CSV that the ground station writes itself
 * ("Record CSV" button).
 *
 *   t_s,phase,alt_m,vel_ms,vs_ms,elev_deg,azim_deg,gload,mass_kg,thrust_N
 *
 * The header names the columns, so the parser reads them by name and does
 * not care about the order.
 */
import { makeSample } from '../model.js';

const COL = {
  t_s: 't', phase: 'state', alt_m: 'alt_m', vel_ms: 'vel_ms',
  vs_ms: 'vspeed_ms', elev_deg: 'pitch', azim_deg: 'yaw',
  gload: 'gload', mass_kg: 'mass_kg', thrust_N: 'thrust_n'
};

export const flightLogCsv = {
  label: 'Recorded flight log CSV (t_s,phase,alt_m,...)',

  detect(line) {
    const s = String(line == null ? '' : line).toLowerCase();
    return s.indexOf('t_s') !== -1 && s.indexOf('alt_m') !== -1;
  },

  parse(line, header) {
    const raw = String(line == null ? '' : line).trim();
    if (!raw) return null;
    const head = header || [];
    if (!head.length) return null;
    const cells = raw.split(',');
    const out = {};
    const extra = {};
    for (let i = 0; i < head.length && i < cells.length; i++) {
      const key = head[i].trim().toLowerCase();
      const value = cells[i].trim();
      if (value === '') continue;
      const num = Number(value);
      const canonical = COL[key];
      if (!canonical) continue;
      if (canonical === 'state') {
        out.state = value;
        continue;
      }
      if (canonical === 't' || canonical === 'alt_m' || canonical === 'vel_ms' ||
          canonical === 'pitch' || canonical === 'yaw') {
        if (isFinite(num)) out[canonical] = num;
        continue;
      }
      if (isFinite(num)) extra[canonical] = num;
    }
    const sample = makeSample(out, extra);
    return { sample: sample, extra: extra };
  },

  /** the header row is not data - the transport keeps it for the parser */
  isHeader(line) { return this.detect(line); }
};
