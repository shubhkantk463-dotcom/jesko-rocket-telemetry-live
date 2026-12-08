# JESKO - Rocket Attitude & Flight Telemetry (Ground Station + Phone Sensor Link)

Aapke video wale project ka full rebuild: 3D rocket attitude simulator + live flight
telemetry dashboard, jise phone ke accelerometer se control kiya jaata hai.
Pehle wale version se zyada features, clean UI, aur real flight dynamics.

---

## 1. Kya-kya naya hai (vs. video wala version)

| Area | Video wala | Is version |
|---|---|---|
| 3D model | Simple white rocket | Procedural rocket: ogive nose, gold ring, blue band, 4 swept fins, engine bell, avionics pod, antenna |
| Flight | Static tilt demo | Real flight dynamics: thrust, mass loss, drag, g-load, dynamic pressure, apogee, drag-chute descent, touchdown |
| Cameras | 6 buttons | 6 cameras + time-based smooth transitions (Chase / Ground / Cockpit / Top / Side / Orbit) |
| Telemetry | Static numbers | Live readouts + 3 rolling strip charts (attitude, altitude, g-load) + sensor chart |
| Phone page | Basic | Own ADI ball, elevation/heading/bank tiles, calibration, invert-lean, wake-lock, fullscreen, live ground-station status |
| Link | One path | PeerJS (WebRTC - internet se koi bhi device) + BroadcastChannel (same device/tabs, offline) |
| Extras | - | Ghost attitude marker, velocity-vector marker, mission log, CSV recorder, manual sliders, sim-rate, engine sound, chute deployment |

---

## 2. Chalane ka tarika

### A) Apne laptop par (local)

~~~bash
node server.js          # http://<lan-ip>:8080
node server.js --https  # https version (self-signed cert warning aayega)
~~~

Terminal me QR code print hota hai - usi ko phone se scan karo.

### B) Public link (recommended for phone control)

Mobile browsers sirf secure (https) page par accelerometer dete hain.
http://192.168.x.x par iOS Safari aur Android Chrome dono motion sensors block karte hain.
Isliye phone control ke liye https URL use karo (published link ya trusted https server).

---

## 3. Phone se connect karna

1. Dashboard kholo - right panel me QR code + pairing code dikhega.
2. Phone ka camera se QR scan karo (ya pairing code manually type karo).
3. Phone page me "Enable Accelerometer" dabao.
   - iOS: ek permission popup aayega - Allow.
   - Android: permission dialog - Allow.
4. Phone ko upright (vertical) pakdo - rocket seedha khada rahega (90 deg).
5. Phone ko jeeche/daayein tilta karo - rocket tilt hoga, ground station turant follow karega.
6. Launch dabao (phone ya dashboard dono se).

| Phone gesture | Rocket response |
|---|---|
| Phone ko jeeche/daayein tilt karna | Rocket ka nose wahi direction me jhukta hai (rocket ka top = phone ka top) |
| Phone ka ghoomna (twist) | Tilted state me nose ka direction badalta hai |
| Phone ko bilkul vertical rakhna | Rocket bilkul khada, zero spin (gyro-lock safe) |

Control mapping **gravity-vector** se calculate hota hai (Euler gimbal-lock nahi), isliye phone
upright hone par rocket kabhi apne aap ghoomta nahi - na hi alpha/gamma ke noise se.

"Calibrate Upright" = current pose ko "90 deg upright + zero heading" bana deta hai.
"Reset True Gravity" = default reference pose wapas (90 deg upright, zero offsets).

---

## 4. File structure

~~~
public/
  index.html          dashboard (ground station)
  phone.html          phone sensor controller
  css/app.css         dashboard theme
  css/phone.css       phone theme
  js/main.js          app wiring: loop, UI, charts, commands
  js/sim.js           flight dynamics (thrust, drag, mass, apogee, chute)
  js/scene.js         three.js scene, rocket model, cameras, trail, chute
  js/link.js          PeerJS + BroadcastChannel transport
  js/hud.js           artificial horizon, strip charts, QR
  js/phone.js         sensor capture + calibration + streaming
  js/vendor/          three.js, peerjs, qrcode (local, offline-safe)
server.js             optional local static server
~~~

No build step, no npm install. Sab vendor libs locally hain, isliye bina internet ke bhi
chalta hai (sirf cross-device link ke liye internet chahiye).

---

## 5. White "ground state" look + performance

- Scene ab white/light engineering look me hai: white sky, light ground grid, launch pad
  (slab + ring + 4 tie-down blocks), aur rocket ke niche soft contact shadow.
- Rocket ko launch pad ke upar proper baithaya gaya hai (fins pad ke upar).
- HUD overlay ka text white background ke liye dark kar diya gaya hai.
- Performance: sky sphere/stars hata diye, ground grid chhota kiya, aur **adaptive pixel
  ratio** - agar FPS girta hai to renderer apne aap resolution kam karta hai (1.5 -> 1.0 -> 0.75)
  aur wapas uthata hai. Ground station ab software-rendering par bhi smooth chalta hai.

---

## 6. Live links

- GitHub repo (source of truth): https://github.com/shubhkantk463-dotcom/jesko-rocket-telemetry
- Live preview build (public, no login, abhi chal raha hai): https://nufce8int32bi.space.mcode.io
- GitHub Pages (free, permanent, baad me free me chalega): https://shubhkantk463-dotcom.github.io/jesko-rocket-telemetry/

### GitHub Pages ko ek baar enable karna hai

1. Repo kholo: https://github.com/shubhkantk463-dotcom/jesko-rocket-telemetry/settings/pages
2. **Build and deployment -> Source: Deploy from a branch**
3. Branch: **main**, folder: **/ (root)** -> **Save**
4. 1-2 minute me live ho jayega:
   https://shubhkantk463-dotcom.github.io/jesko-rocket-telemetry/

Site ka root hi repo root hai (index.html, phone.html, css/, js/), isliye koi build step nahi hai -
GitHub Pages seedha static files serve karta hai. Har push ke baad auto-update ho jayega.

Agar tum Actions wala route prefer karte ho, to `.github/workflows/static.yml` ko manually
add kar dena (is file ko API se push nahi kiya ja sakta, GitHub workflow files ko API se block
karta hai) aur Pages source me **GitHub Actions** chun lena.

Note: `js/three.js` local vendored three.js use karta hai aur agar wo file na mile to
automatically jsDelivr CDN pe switch kar deta hai - isliye repo halka rehta hai aur phir bhi
har jagah chalta hai.

## Vehicle Config (JSON driven dashboard)

`js/config.js` holds the single source of truth for the rocket. The **Vehicle Config**
panel (bottom of the left column, open it with *Configure*) lets you set:

| Field | Meaning |
|---|---|
| Vehicle Name | label shown in the console and on the flight pages |
| Dry Mass (kg) | mass of the vehicle without propellant |
| Propellant (kg) | loaded propellant mass |
| Thrust (N) | engine thrust at ignition |
| Burn Time (s) | how long the engine burns |
| Safe Tilt (deg) | tilt limit - crossing it raises a red alarm |

* **Apply** - pushes the config into the simulator: mass, thrust, burn duration,
  propellant fraction, phase timings, drag area and the alarm limits all follow it.
* **Save / Load** - keeps the config in the browser (localStorage).
* **Export JSON / Import JSON** - file in / file out. Sample files live in `configs/`.
* **Sample Config** - `Student Model Rocket` (12 kg dry, 4 kg propellant, 220 N,
  4 s burn, 25 deg tilt limit) and `JESKO-II` (the default).

Derived values (wet mass, T/W ratio, specific impulse, delta-v) are shown live, and
the dashboard reads mass, thrust, phases and alarms from this config.

## Mission Control console

The **Mission Control** button in the top bar opens the full console as an extra
dashboard column (the normal 3-column view is untouched): trajectory/orbit map,
telemetry, propulsion, power, thermal, communication, navigation & guidance,
weather, range safety, GO/NO-GO checklist with alarms and command history, plus the
ground-segment hardware, software stack and the team roles behind every panel.

## Predicted Flight (simulation CSV vs actual)

The **Predicted Flight** panel in the Mission Control console compares a simulation
file with the flight that really happened.

* **Load Simulation CSV** - take the CSV that OpenRocket exports (File > Export Simulation
  Data) and load it here. **Load Recorded Flight CSV** does the same for a flight CSV
  recorded by this ground station.
* **Column names are worked out automatically.** The header row may carry units
  ("Altitude (m)"), underscores ("alt_m") or any word order. The panel shows which
  column was picked for time, altitude, velocity, thrust and mass, and which columns
  it ignored.
* **If a column cannot be found**, the panel says exactly which one is missing and
  what to do about it - for example: *"could not find an Altitude column in this file.
  Open the CSV in a text editor and make sure the first row contains column names such
  as time, altitude, velocity, thrust and mass."* No silent failures.
* **Two graphs** - altitude and velocity, with the predicted track in cyan and the
  recorded flight in orange, on the same axes.
* **The numbers below** - predicted vs actual apogee, max speed and flight duration,
  each with the difference in percent.

The recorded side is captured live from the simulator, so fly the vehicle and the
comparison fills itself in.
