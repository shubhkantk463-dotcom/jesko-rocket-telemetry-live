import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const page = fs.readFileSync(join(root, 'esp32-telemetry.html'), 'utf8');
const firmware = fs.readFileSync(join(root, 'firmware/esp32-telemetry/esp32_telemetry.ino'), 'utf8');

test('student setup builder downloads the real sketch with selected settings', async () => {
  const ids = [
    'builderStatus', 'sdaPin', 'sclPin', 'batteryPin', 'rTop', 'rBottom', 'emptyV', 'fullV',
    'imuChoice', 'bnoAddress', 'wireSdaPin', 'wireSclPin', 'wireBatteryPin', 'imuAddrText',
    'wireSummary', 'generateSketch', 'sketchPreview', 'copySketch', 'downloadSketch'
  ];
  const values = {
    sdaPin: '17', sclPin: '16', batteryPin: '34', rTop: '150000', rBottom: '100000',
    emptyV: '3.10', fullV: '4.10', imuChoice: 'IMU_BNO055', bnoAddress: '0x29'
  };
  const elements = Object.fromEntries(ids.map(id => [id, {
    value: values[id] || '', textContent: '', className: '',
    disabled: id === 'copySketch' || id === 'downloadSketch', listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; }
  }]));
  const scriptMatch = page.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'guide page should contain its builder script');
  const context = {
    document: { getElementById: id => elements[id] },
    fetch: async () => ({ ok: true, text: async () => firmware }),
    navigator: {},
    Blob,
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    setTimeout() {},
    console
  };
  vm.runInNewContext(scriptMatch[1], context);
  await elements.generateSketch.listeners.click();

  const generated = elements.sketchPreview.value;
  for (const expected of [
    '#define IMU_TYPE IMU_BNO055',
    '#define I2C_SDA_PIN 17',
    '#define I2C_SCL_PIN 16',
    '#define BNO055_I2C_ADDRESS 0x29',
    '#define BATTERY_R_TOP_OHM 150000.0f',
    '#define BATTERY_EMPTY_V 3.10f',
    'Serial.printf('
  ]) assert.ok(generated.includes(expected), 'generated sketch should include ' + expected);
  assert.equal(elements.copySketch.disabled, false);
  assert.equal(elements.downloadSketch.disabled, false);
  assert.match(elements.builderStatus.textContent, /Sketch ready/);
});
