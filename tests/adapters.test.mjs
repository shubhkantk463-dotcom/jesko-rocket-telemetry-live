import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceAdapterSystem } from '../js/adapters/adapter.js';
import { TelemetryModel, MODEL_FIELDS, makeSample, modelValue, flightStateFromModel } from '../js/adapters/model.js';
import { registerParser, unregisterParser } from '../js/adapters/parsers/registry.js';
import { simpleCsv } from '../js/adapters/parsers/simple-csv.js';
import { SerialLink, STALE_MS, parseLine, supportsWebSerial } from '../js/serial.js';
import { store } from '../js/shared.js';

test.after(() => { if (store.bc) store.bc.close(); });

const EXPECTED_FIELDS = [
  't', 'alt_m', 'vel_ms', 'accel_x', 'accel_y', 'accel_z', 'pitch', 'roll', 'yaw',
  'pressure_pa', 'temp_c', 'batt_v', 'lat', 'lon', 'gps_fix', 'state', 'rssi', 'packet_seq'
];

test('common model has the defined fields and preserves missing values as null', () => {
  assert.deepEqual(MODEL_FIELDS, EXPECTED_FIELDS);
  const sample = makeSample({ alt_m: 12.5 });
  assert.equal(sample.alt_m, 12.5);
  for (const field of EXPECTED_FIELDS.filter(field => field !== 'alt_m')) {
    assert.equal(sample[field], null, field + ' should be null when absent');
  }
  assert.equal(modelValue(sample.pressure_pa), 'N/A');
});

test('Simple CSV accepts complete rows and silently ignores its header and malformed rows', () => {
  const valid = parseLine('12.50,148.20,91.70,71.40,-2.60,183.50,97.20');
  assert.equal(valid.ok, true);
  assert.equal(valid.reading.alt, 148.2);
  assert.equal(valid.reading.pitch, 71.4);
  assert.equal(parseLine('t,alt,vel,pitch,roll,yaw,batt').silent, true);
  assert.equal(parseLine('1,2,3').ok, false);
  assert.equal(parseLine('1,2,nope,4,5,6,7').ok, false);
  assert.equal(parseLine('1,2,3,4,5,6,101').ok, false);
  assert.equal(simpleCsv.isHeader('t, alt, vel, pitch, roll, yaw, batt'), true);
});

test('Web Serial support is limited to Chrome and Edge desktop user agents', () => {
  const serial = {};
  assert.equal(supportsWebSerial({ serial, userAgent: 'Mozilla Chrome/126.0 Safari/537.36', platform: 'Linux x86_64' }), true);
  assert.equal(supportsWebSerial({ serial, userAgent: 'Mozilla Edg/126.0 Safari/537.36', platform: 'Win32' }), true);
  assert.equal(supportsWebSerial({ serial, userAgent: 'Mozilla Firefox/126.0', platform: 'Linux x86_64' }), false);
  assert.equal(supportsWebSerial({ serial, userAgent: 'Mozilla Chrome/126.0 Android Mobile', platform: 'Linux armv8l' }), false);
  assert.equal(supportsWebSerial({ serial, userAgent: 'Mozilla Chrome/126.0', userAgentData: { mobile: true }, platform: 'Linux' }), false);
});

test('serial watchdog reports stale before the first packet and recovers on valid data', () => {
  const link = new SerialLink();
  link.connectedAt = 1000;
  link.status('connected');
  link.checkWatchdog(1000 + STALE_MS + 1);
  assert.equal(link.state, 'reconnecting');
  link.keepReading = true;
  link.handleLine('1,2,3,4,5,6,75');
  assert.equal(link.state, 'connected');
  link.keepReading = false;
});

test('screen projection reads telemetry values and leaves absent battery data unavailable', () => {
  const state = flightStateFromModel(makeSample({
    t: 3.5, alt_m: 120, vel_ms: 42, pitch: 75, roll: 2, yaw: 180, state: 'flight'
  }, { gload: 2.1, px: 1, py: 2, pz: 3, vx: 4, vy: 5, vz: 6 }));
  assert.equal(state.t, 3.5);
  assert.equal(state.alt, 120);
  assert.equal(state.vel, 42);
  assert.equal(state.phase, 'flight');
  assert.equal(state.g, 2.1);
  assert.equal(state.battPct, undefined);
});

test('one registered parser feeds the adapter and common model', () => {
  const name = 'test-one-line-parser';
  registerParser(name, {
    label: 'Test format',
    detect: line => String(line).startsWith('ALT='),
    parse: line => ({ sample: makeSample({ alt_m: Number(String(line).slice(4)) }) })
  });

  try {
    const model = new TelemetryModel();
    const adapter = new DeviceAdapterSystem({
      model,
      source: 'serial',
      parser: name,
      physics: () => ({ t: 4.2 })
    });
    adapter.addSource({ id: 'serial', hasData: () => true, status: () => 'test' });
    assert.equal(adapter.feed('ALT=12.5', 'serial').alt_m, 12.5);
    adapter.tick();
    assert.equal(model.field('alt_m'), 12.5);
    assert.equal(model.field('t'), 4.2);
    assert.equal(model.field('pressure_pa'), null);
  } finally {
    unregisterParser(name);
  }
});
