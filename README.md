# JESKO Flight Dynamics — Ground Station & Mission Control

[![Live site](https://img.shields.io/badge/live-GitHub%20Pages-4f46e5?style=for-the-badge)](https://shubhkantk463-dotcom.github.io/jesko-rocket-telemetry/)
[![Screens](https://img.shields.io/badge/screens-4%20synchronised-4f46e5?style=for-the-badge)](#2-the-four-screens)
[![Stack](https://img.shields.io/badge/stack-vanilla%20JS%20%C2%B7%20three.js-4f46e5?style=for-the-badge)](#4-how-it-is-built)
[![License](https://img.shields.io/badge/license-MIT-4f46e5?style=for-the-badge)](#7-license)

**Live site → <https://shubhkantk463-dotcom.github.io/jesko-rocket-telemetry/>**

A ground station for a suborbital research rocket, built the way a real launch
control room works: **three separate screens, one shared truth.** The flight
dashboard flies the vehicle, the mission control wall watches every subsystem,
and the phone becomes the flight computer's sensor package. All three update
from the same state bus, so the numbers on the wall are the numbers on the pad.

There is no build step, no backend and no account. Every page is plain HTML,
CSS and JavaScript, and it runs from a static host.

---

## 1. What is in the box

| Area | Detail |
|---|---|
| Flight simulation | Procedural 3D rocket, thrust / mass / drag / g-load model, apogee and descent phases, drag-chute recovery, soft touchdown |
| Attitude control | Artificial horizon, roll / pitch / heading / yaw rate, attitude servo with a phone-driven command loop |
| Sensor link | Phone accelerometer over WebRTC (PeerJS) with a BroadcastChannel fallback for the same device; QR pairing, live Hz, drift and calibration |
| Vehicle config | Name, dry mass, propellant mass, engine thrust, burn time and safe tilt limit — saved, loaded and exported as JSON |
| Mission control | Trajectory and orbit, telemetry, propulsion, power, thermal, communication, navigation and guidance, weather, range safety, GO/NO-GO checklist, alarms and command history |
| Predicted flight | OpenRocket CSV upload, automatic column detection, predicted-vs-recorded overlay charts, apogee and max-speed comparison in percent |
| Ground segment | The hardware, the software stack and the team roles behind every panel, written out in full |
| Flight rules | Operator written limits (`tilt > 25`, `battery < 20`, packet stall) with yellow / red levels, on-off switches, a banner and a mission log entry - advisory only, never a command |

---

## 2. The four screens

| Screen | File | What it does |
|---|---|---|
| **Flight Telemetry** | `index.html` | The operator's main view — 3D vehicle, attitude, flight data, manual control, phone pairing, strip charts and mission log |
| **Mission Control** | `console.html` | The control-room wall — every subsystem panel, GO/NO-GO checklist, alarms, command history, vehicle config and predicted-flight comparison |
| **Sensor Link** | `phone.html` | The phone page — live attitude ball, sensor readouts, calibration, pairing code and flight commands |
| **Mission Panel** | `panel.html` | The control wall — the same dashboard structure in the NASA-panel palette, mirrored live from the ground station, with launch, reset and manual attitude control |

They are designed to be opened on separate monitors, exactly like a launch
control room where the trajectory screen, the vehicle screen and the
propulsion screen sit side by side. The state bus (`js/shared.js`) keeps them
in step:

- **Same browser, different windows** — BroadcastChannel, frame-for-frame
- **Different browser or device** — localStorage events and the WebRTC link
- **Any page can command any page** — launch and reset sent from the console
  reach the dashboard, and a config change on the console reaches the
  simulator and the phone at once

---

## 3. Wired link over USB

The phone can stay plugged into the computer with a USB cable and still fly
the rocket. `tools/usb-bridge.mjs` reads the phone sensors straight over the
Chrome DevTools Protocol and republishes them on a small local feed that the
ground station polls.

```bash
# plug the phone in, turn on USB debugging and open phone.html on it
adb forward tcp:9222 localabstract:chrome_devtools_remote

# start the bridge - it runs the adb forward for you as well
node tools/usb-bridge.mjs
```

Then press **USB Link** on the ground station or on the Mission Panel. The
feed is served from `http://127.0.0.1:8111/sensors` and the vehicle flies
from it exactly like the wireless link.

> **Note** - Chrome refuses to let a public https page read a loopback
> address, so the wired link is meant for the local server: run
> `node server.js` on the computer and open
> <http://localhost:8080/index.html>. Chrome also offers an
> "allow local network access" prompt on the hosted page - accept it if
> you want to drive the vehicle by USB from there.

| Option | Meaning |
|---|---|
| `--port 8111` | port of the local sensor feed |
| `--cdp 9222` | port of the forwarded Chrome DevTools socket |
| `--page phone.html` | which phone tab to attach to |
| `--no-adb` | never touch adb, assume the port is already forwarded |
| `--demo` | synthetic device, no phone needed |

---

## 4. Flight computer over Web Serial

The ground station can fly a real rocket: plug the flight computer into the
laptop with a USB cable, press **Connect Flight Computer** and the telemetry
arrives over the Web Serial API (Chrome or Edge on a laptop).

The flight computer sends one CSV line per reading:

```
t,alt,vel,pitch,roll,yaw,batt
12.50,148.20,91.70,71.40,-2.60,183.50,97.20
```

| Field | Meaning |
|---|---|
| `t` | mission elapsed time (s) |
| `alt` | altitude above the pad (m) |
| `vel` | speed (m/s) |
| `pitch` | nose elevation above the horizon (deg) |
| `roll` | bank angle (deg) |
| `yaw` | heading (deg) |
| `batt` | battery state of charge (%) |

- **Baud rate** is a drop-down next to the connect button (9600 - 921600).
- **Every reading goes straight into the 3D vehicle** and into the attitude,
  flight data, propulsion, power, navigation and telemetry panels, on every
  screen at once.
- **Bad packets are ignored.** A line with the wrong number of fields, an
  empty field, a value that is not a number or a battery value out of range
  never reaches the simulation - it is counted in the **Bad packets** counter.
- **No data for 1.5 s** and the panel says **Reconnecting** while the link
  tries to open the port again.
- **Test with fake serial data** starts a synthetic flight computer that
  streams the same format, so the whole path can be checked without any
  hardware. **Inject bad line** adds one malformed line to watch the bad
  packet counter work.

If the browser has no Web Serial support the panel says so plainly and points
at the fake data test.

For an ESP32 flight-computer build, the [student setup builder, wiring guide and Arduino sketch](esp32-telemetry.html)
cover BMP280 pressure altitude plus MPU6050 or BNO055 attitude data. Choose
sensor/pins in the page to configure and download the `.ino`, flash it with
Arduino IDE, then choose 115200 baud in the Serial Device panel.

---

## 5. Flight rules

The operator writes his own limits in plain words. A broken rule raises a
banner across the top of the screen and writes an entry into the mission log
(and into the alarm list on the mission control wall).

| Rule | Meaning |
|---|---|
| `tilt > 25` | warning when the vehicle leans past 25 degrees |
| `battery < 20` | critical when the battery drops below 20 % |
| `if packets 1.5 seconds stop then CRITICAL` | critical when the flight computer goes quiet for 1.5 s |
| `phase == flight` | warning while the vehicle is in the flight phase |

- **Two levels** - WARNING (yellow) or CRITICAL (red). Click the badge of a
  rule to switch between them.
- **Every rule can be switched off** with its ON/OFF toggle, without deleting
  it.
- **The rules travel with the vehicle config.** *Save with vehicle config*
  stores them in the browser and the exported JSON file carries the `rules`
  array, so a flown profile is handed over as a single file.
- **Advisory only** - a rule never sends a command to the rocket. It watches
  the published flight state and reports.
- **One click presets** - the four ready made limits sit above the input box
  (`tilt > 25`, `battery < 20`, packet stall, `altitude > 5`). Click one and
  it is added with the right level, no typing needed.
- **Clear feedback** - an empty or misspelled rule never fails silently: the
  box says what is wrong (`Type the rule first - for example: tilt > 25`,
  `Unknown metric "wibble"`), the input takes the focus back and the border
  flashes red. Adding the same rule twice is refused with a message.
- **Typing in the rule box is safe** - the launch (Space) and reset (R)
  shortcuts stay still while the cursor is in a text field.

Metrics a rule can talk about: tilt, roll, pitch, heading, altitude,
velocity, vertical speed, g-load, propellant, battery, apogee, downrange, bad
packets, packet stall, phase and link.

---

## 6. Vehicle configuration

`js/config.js` holds the single source of truth for the rocket. The
**Vehicle Config** panel lets you set the vehicle name, dry mass, propellant
mass, engine thrust, burn time and the safe tilt limit.

Everything downstream follows it:

- mass, thrust and burn duration drive the simulation
- the tilt limit raises a red alarm the moment the vehicle leans past it
- the propulsion, power and thermal panels scale with the configured engine
- the GO/NO-GO checklist and the alarm list re-derive from the same numbers

Derived values are shown live: wet mass, thrust-to-weight ratio, specific
impulse and delta-v.

Two sample configurations ship in `configs/`:

| File | Vehicle | Dry mass | Propellant | Thrust | Burn |
|---|---|---|---|---|---|
| `student-model-rocket.json` | Student Model Rocket | 12 kg | 4 kg | 220 N | 4 s |
| `jesko-ii.json` | JESKO-II | 120 kg | 60 kg | 3200 N | 13.95 s |

---

## 7. How it is built

```
index.html · console.html · phone.html · panel.html
        │
        ├── js/main.js      flight dashboard: scene, control, telemetry, charts
        ├── js/console.js   mission control wall: panels, config, predicted flight
        ├── js/phone.js     sensor page: attitude ball, pairing, commands
        ├── js/panel.js     mission panel: mirrors the flight state, sends commands
        ├── js/serial.js    Web Serial flight computer link and CSV parser
        ├── js/serial-panel.js  connect / baud / fake data controls
        ├── js/rules.js      flight rules: parser, metrics, warning engine
        ├── js/rules-panel.js  rule editor, level switches and banner
        ├── js/flight-report.js  one page flight report, charts and print layout
        │
        ├── js/adapters/       device adapter system
        │   ├── model.js      the common data model
        │   ├── adapter.js    transports + parsers + model, the box that ties them
        │   ├── index.js      one line per parser registration
        │   ├── panel.js     the Data Source list and the model, shared by all screens
        │   ├── serial-panel.js  the Serial Device panel of the ground station
        │   ├── parsers/      one parser per flight computer
        │   └── transports/   phone, simulator, serial device, CSV replay
        │
        ├── js/sim.js       flight dynamics (mass, thrust, drag, phases, tilt limit)
        ├── js/systems.js   propulsion, power, thermal, comms, nav, weather, range safety
        ├── js/panels.js    DOM rendering for every subsystem panel
        ├── js/predicted.js CSV parsing, column detection, overlay charts, comparison
        ├── js/config.js    vehicle configuration and JSON import / export
        ├── js/shared.js    cross-screen state bus
        ├── js/link.js      phone link: WebRTC plus BroadcastChannel
        ├── js/scene.js     three.js scene, rocket, plume, trail, cameras
        └── js/hud.js       artificial horizon, strip charts, QR code
```

| File | Purpose |
|---|---|
| `css/app.css` | Dashboard and console theme |
| `css/console.css` | Mission control wall layout |
| `css/phone.css` | Phone page layout |
| `css/panel.css` | NASA-panel colour theme for the mission panel |
| `css/report.css` | The one page flight report sheet, on screen and in print |
| `js/flight-report.js` | Builds the flight report: numbers, phase timeline, alarms, graphs |
| `js/adapters/` | Device Adapter System: transports, parsers and the common data model |
| `tools/usb-bridge.mjs` | USB / ADB bridge that republishes the phone sensors locally |
| `js/serial.js` | Web Serial flight computer link, CSV parser, bad packet counter |
| `js/rules.js` | Flight rules: rule parser, metrics and the warning engine |
| `js/vendor/three-gz.js` | three.js r160 module build, gzip and base64 encoded, decoded in the browser so the repository stays small and the site runs with no CDN |
| `server.js` | Optional local server with a QR code for the phone on the same Wi-Fi |

---

## 8. Predicted flight

Load a simulation CSV exported from OpenRocket and compare it with the flight
that really happened.

- **Column names are worked out automatically.** Headers may carry units
  (`Altitude (m)`), underscores (`alt_m`) or any word order. The panel shows
  which column was picked for time, altitude, velocity, thrust and mass, and
  which ones it ignored.
- **If a column cannot be found**, the panel says exactly which one is missing
  and what to do about it, in plain language, instead of failing quietly.
- **Two overlay graphs** — altitude and velocity, predicted in cyan and
  recorded in orange, on the same axes.
- **The numbers below** — predicted versus actual apogee, max speed and
  flight duration, each with the difference in percent.

---

## 9. Flight report (one page, printable)

After the flight the operator presses **Generate Flight Report** and gets one
clean sheet that can be printed or saved as a PDF. It is meant to be handed
over to a teacher or a judge, so the wording is kept simple.

The sheet shows:

| Part | What is on it |
|---|---|
| Header | rocket name, date, result of the flight (soft landing / hard impact) |
| Key numbers | max altitude, max speed, max G-load, burn time, max downrange, flight duration |
| Vehicle | name, dry mass, propellant, thrust, planned burn, safe tilt |
| Flight phases | a colour bar with every phase and how long it lasted, plus the plain meaning of each phase |
| Graphs | altitude against time and speed against time |
| Alarms and events | every mission log entry with its time and its level (good / warning / info) |

- **Save as PDF** - press *Print / Save as PDF* on the sheet, then choose
  "Save as PDF" as the printer. The page is A4 and fits on one sheet.
- The button sits on the Flight Telemetry dashboard, on Mission Control and
  on the Mission Panel wall. All three see the same flight, so the report
  can be made from whichever screen is in front of you.
- The data is recorded while the vehicle flies, so the report has to be
  generated *after* the flight.

---

## 10. Device Adapter System

Every device of the ground station speaks its own language. The **Device
Adapter System** puts one shape between them and the panels:

```
transport  ->  raw frame  ->  parser  ->  common data model  ->  panels
```

- **transport** - the way the data arrives: `Phone Sensor`, `Simulator`,
  `Serial Device`, `CSV Replay`
- **parser** - the language of one flight computer
- **common data model** - one sample shape that every panel reads

The ground station has a **Data Source** list (and a **Parser** list next to
it) in the *Device Adapter* panel on the dashboard. If the chosen source is
quiet - no phone, no flight computer - the system falls back to another one
and says so in the status line. The rocket never stops flying because a
cable was pulled.

### The common data model

| Field | Meaning |
|---|---|
| `t` | mission elapsed time (s) |
| `alt_m` | altitude above the pad (m) |
| `vel_ms` | speed (m/s) |
| `accel_x`, `accel_y`, `accel_z` | acceleration on the body axes (m/s^2) |
| `pitch`, `roll`, `yaw` | nose elevation, bank, heading (deg) |
| `pressure_pa` | barometric pressure (Pa) |
| `temp_c` | temperature (deg C) |
| `batt_v` | battery voltage (V) |
| `lat`, `lon` | position (deg) |
| `gps_fix` | GPS fix quality |
| `state` | state of the vehicle |
| `rssi` | signal strength (dBm) |
| `packet_seq` | packet sequence number |

A field the device did not send stays **null**. The panels show it as
**N/A** - never a zero pretending to be a measurement.

### Adding a parser

A parser is a small object and it is registered with one line:

```js
import { registerParser, makeSample } from './js/adapters/index.js';

registerParser('my-flight-computer', {
  label: 'My flight computer',
  detect: line => String(line).startsWith('MYC,'),
  parse: line => {
    const p = String(line).slice(4).split(',').map(Number);
    return { sample: makeSample({ alt_m: p[0], vel_ms: p[1] }) };
  }
});
```

After that it is in the **Parser** list of the ground station and can be
picked for any data source. The parsers that ship with the app are in
`js/adapters/parsers/`:

| Parser | Format |
|---|---|
| `simple-csv` | `t,alt,vel,pitch,roll,yaw,batt` - the flight computer over Web Serial |
| `flightlog-csv` | `t_s,phase,alt_m,vel_ms,...` - the flight log CSV of the ground station |
| `phone-sensor` | the sensor message of the phone page |
| `json-line` | one JSON object per line |
| `keyvalue` | `T=12.5;ALT=148.2;VEL=91.7` |

### The Serial Device panel

The **Serial Device** panel of the dashboard talks to a flight computer over
the Web Serial API (Chrome or Edge on a desktop computer):

- **Connect Device** opens the port, **Disconnect** closes it
- the **baud rate** list has 9600, 57600, 115200 and 230400
- **Packets received**, **Bad packets** and **Rate (Hz)** count the stream
- when no data arrives for 1.5 seconds the panel says **Reconnecting**
- **Test with fake serial data** runs the same format without any hardware

The format is the Simple CSV of the parser registry:

```
t,alt,vel,pitch,roll,yaw,batt
12.50,148.20,91.70,71.40,-2.60,183.50,97.20
```

`t` in seconds, `alt` in metres, `vel` in m/s, `pitch` / `roll` / `yaw` in
degrees and `batt` in percent. A line that is short or that carries
something else than a number is ignored and counted as a bad packet.

---

## 11. Running it locally


```bash
# any static server works
python3 -m http.server 8080

# or the bundled one, which prints the phone URL and a QR code
node server.js
```

Open <http://localhost:8080/index.html> on the computer and scan the QR code
with the phone. For the phone to reach the server it must be on the same
network, and the page must be served over HTTPS — iOS Safari and Android
Chrome block motion sensors on plain `http://` origins.

Run the Device Adapter System checks with Node.js 22.7 or newer:

```bash
node --experimental-default-type=module --test tests/*.test.mjs
```

---

## 12. License

MIT. Do whatever you like with it, but keep the credit.
