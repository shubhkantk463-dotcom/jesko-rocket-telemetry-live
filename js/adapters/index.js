/*
 * JESKO Flight Dynamics - Device Adapter System
 * The entry point
 * ----------------------------------------------------
 * Every parser of the ground station is registered here, one line each.
 * A new flight computer is added with a single line:
 *
 *   registerParser('my-flight-computer', myFlightComputer);
 *
 * and it is ready to be picked in the Parser list of the ground station.
 */
import { registerParser } from './parsers/registry.js';
import { flightComputerCsv } from './parsers/flightcomputer-csv.js';
import { flightLogCsv } from './parsers/flightlog-csv.js';
import { phoneSensor } from './parsers/phone-sensor.js';
import { jsonLine } from './parsers/json-line.js';
import { keyValue } from './parsers/keyvalue.js';

/* one line per flight computer */
registerParser('flightcomputer-csv', flightComputerCsv);
registerParser('flightlog-csv', flightLogCsv);
registerParser('phone-sensor', phoneSensor);
registerParser('json-line', jsonLine);
registerParser('keyvalue', keyValue);

export { registerParser, getParser, detectParser, listParsers, parserNames } from './parsers/registry.js';
export { MODEL_FIELDS, MODEL_FIELD_LABELS, makeSample, modelValue, hasValue, TelemetryModel } from './model.js';
export { DeviceAdapterSystem, SOURCES } from './adapter.js';
export { PhoneTransport } from './transports/phone.js';
export { SimulatorTransport } from './transports/simulator.js';
export { SerialTransport } from './transports/serial.js';
export { CsvReplayTransport } from './transports/csv-replay.js';
