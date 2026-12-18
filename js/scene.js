import THREE from './three.js';
import { Orbit } from './orbit.js';

function makeGroundTexture() {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#68735d';
  g.fillRect(0, 0, size, size);

  let seed = 42;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 3400; i++) {
    const x = random() * size, y = random() * size;
    const r = 8 + random() * 48;
    g.fillStyle = random() > 0.52 ? 'rgba(153,153,111,0.11)' : 'rgba(35,55,47,0.12)';
    g.beginPath();
    g.ellipse(x, y, r, r * (0.35 + random() * 0.45), random() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }

  // Field boundaries and a winding service road give the terrain a grounded scale.
  g.strokeStyle = 'rgba(41,52,43,0.28)';
  g.lineWidth = 2;
  for (let i = 0; i < 13; i++) {
    const x = 40 + i * 79;
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + 46, 290, x - 38, 680, x + 22, size);
    g.stroke();
  }
  g.beginPath();
  g.moveTo(70, 850);
  g.bezierCurveTo(280, 720, 370, 610, 580, 530);
  g.bezierCurveTo(735, 470, 810, 320, 1024, 260);
  g.strokeStyle = '#4a5148';
  g.lineWidth = 30;
  g.stroke();
  g.strokeStyle = 'rgba(202,194,160,0.55)';
  g.lineWidth = 2;
  g.setLineDash([14, 16]);
  g.stroke();
  g.setLineDash([]);

  // A compact launch-range clearing and runway, centered on the rocket.
  g.fillStyle = '#777967';
  g.fillRect(366, 366, 292, 292);
  g.fillStyle = '#41484a';
  g.fillRect(466, 170, 92, 684);
  g.strokeStyle = 'rgba(229,224,196,0.72)';
  g.lineWidth = 3;
  g.setLineDash([22, 18]);
  g.beginPath();
  g.moveTo(512, 180);
  g.lineTo(512, 844);
  g.stroke();
  g.setLineDash([]);
  g.strokeStyle = 'rgba(227,210,162,0.52)';
  g.lineWidth = 3;
  g.strokeRect(426, 426, 172, 172);
  g.fillStyle = 'rgba(214,218,196,0.85)';
  g.beginPath();
  g.arc(512, 512, 15, 0, Math.PI * 2);
  g.fill();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function makeGridTexture() {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const cx = size / 2, cy = size / 2;
  g.clearRect(0, 0, size, size);
  g.strokeStyle = 'rgba(183,211,225,0.12)';
  g.lineWidth = 1;
  for (let i = 1; i <= 8; i++) {
    g.beginPath();
    g.arc(cx, cy, (size * 0.47 * i) / 8, 0, Math.PI * 2);
    g.stroke();
  }
  g.strokeStyle = 'rgba(183,211,225,0.08)';
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * size * 0.05, cy + Math.sin(a) * size * 0.05);
    g.lineTo(cx + Math.cos(a) * size * 0.47, cy + Math.sin(a) * size * 0.47);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeShadowTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(40,60,85,0.42)');
  grad.addColorStop(0.55, 'rgba(40,60,85,0.16)');
  grad.addColorStop(1, 'rgba(40,60,85,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.00, '#08172b');
  grad.addColorStop(0.32, '#0b2038');
  grad.addColorStop(0.58, '#0e2b46');
  grad.addColorStop(0.80, '#0a1e33');
  grad.addColorStop(1.00, '#050d18');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildRocket() {
  const group = new THREE.Group();
  group.position.y = 0.95;   // model sits on top of the launch pad

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xdde6f0, roughness: 0.38, metalness: 0.28 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x3b4757, roughness: 0.5, metalness: 0.6 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x0d6ba6, roughness: 0.28, metalness: 0.45,
    emissive: 0x0a3d63, emissiveIntensity: 0.35
  });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xc9a15a, roughness: 0.35, metalness: 0.85 });

  const profile = [
    [0.000, 3.40], [0.055, 3.38], [0.115, 3.30], [0.180, 3.12], [0.240, 2.86],
    [0.288, 2.50], [0.320, 2.06], [0.340, 1.50], [0.345, 0.95], [0.345, 0.62],
    [0.340, 0.42], [0.300, 0.26], [0.230, 0.12], [0.140, 0.02], [0.000, -0.02]
  ].map(p => new THREE.Vector2(p[0], p[1]));
  const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 64), bodyMat);
  group.add(body);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.348, 0.348, 0.14, 48, 1, true), accentMat);
  band.position.y = 1.62;
  group.add(band);

  const band2 = new THREE.Mesh(new THREE.CylinderGeometry(0.348, 0.348, 0.05, 48, 1, true), goldMat);
  band2.position.y = 1.44;
  group.add(band2);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.348, 0.022, 10, 48), darkMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.62;
  group.add(ring);

  // fins
  const finShape = new THREE.Shape();
  finShape.moveTo(0.02, 0.18);
  finShape.lineTo(0.84, -0.40);
  finShape.lineTo(0.92, -0.70);
  finShape.lineTo(0.16, -0.70);
  finShape.lineTo(0.02, -0.22);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.05, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 1 });
  finGeo.translate(0, 0, -0.025);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const fin = new THREE.Mesh(finGeo, bodyMat);
    fin.position.set(Math.cos(a) * 0.30, -0.10, Math.sin(a) * 0.30);
    fin.rotation.y = -a;
    group.add(fin);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.05, 0.06), accentMat);
    trim.position.set(Math.cos(a) * 0.60, -0.44, Math.sin(a) * 0.60);
    trim.rotation.y = -a;
    group.add(trim);
  }

  // engine bell
  const bellProfile = [
    [0.085, -0.02], [0.105, -0.10], [0.140, -0.26], [0.185, -0.44],
    [0.230, -0.62], [0.255, -0.76], [0.250, -0.80], [0.200, -0.80], [0.150, -0.62],
    [0.105, -0.34], [0.080, -0.10], [0.070, -0.02]
  ].map(p => new THREE.Vector2(p[0], p[1]));
  const bell = new THREE.Mesh(new THREE.LatheGeometry(bellProfile, 48), darkMat);
  group.add(bell);

  const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 0.16, 32), goldMat);
  throat.position.y = -0.08;
  group.add(throat);

  // avionics pod + antenna
  const pod = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.34, 6, 14), darkMat);
  pod.position.set(0.35, 1.05, 0);
  group.add(pod);
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.5, 8), darkMat);
  ant.position.set(0.35, 1.5, 0);
  group.add(ant);

  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.30, 0.09), accentMat);
  mark.position.set(0, 2.45, 0.30);
  group.add(mark);

  group.scale.setScalar(1);
  return group;
}

function buildPlume() {
  const g = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.ConeGeometry(0.19, 1.5, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff8a3d, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  outer.rotation.x = Math.PI;
  outer.position.y = -0.78;
  g.add(outer);
  const core = new THREE.Mesh(
    new THREE.ConeGeometry(0.085, 0.9, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfff2c8, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  core.rotation.x = Math.PI;
  core.position.y = -0.48;
  g.add(core);
  const light = new THREE.PointLight(0xff9a4d, 0, 14, 2);
  light.position.y = -0.6;
  g.add(light);
  g.userData = { outer, core, light };
  return g;
}

function buildChute() {
  const g = new THREE.Group();
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xff7a4d, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.05 })
  );
  canopy.position.y = 3.35;
  const tether = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.014, 1.1, 6),
    new THREE.MeshBasicMaterial({ color: 0xe8eef6 })
  );
  tether.position.y = 2.75;
  g.add(canopy, tether);
  g.visible = false;
  return g;
}

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  const MAX_PR = Math.min(window.devicePixelRatio || 1, 1.5);
  let curPR = MAX_PR;
  renderer.setPixelRatio(curPR);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  scene.background = makeSkyTexture();
  scene.fog = new THREE.Fog(0x0f3a5c, 70, 320);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 1200);
  camera.position.set(7, 3.5, 9);


  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshStandardMaterial({ map: makeGroundTexture(), roughness: 1, metalness: 0 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.04;
  scene.add(ground);

  const grid = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshBasicMaterial({ map: makeGridTexture(), transparent: true, depthWrite: false })
  );
  grid.rotation.x = -Math.PI / 2;
  grid.position.y = -0.01;
  scene.add(grid);

  // launch pad (ground state)
  const pad = new THREE.Group();
  const slab = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.68, 0.14, 48),
    new THREE.MeshStandardMaterial({ color: 0xd2dae3, roughness: 0.88, metalness: 0.04 })
  );
  slab.position.y = 0.07;
  const padRing = new THREE.Mesh(
    new THREE.TorusGeometry(1.5, 0.045, 8, 56),
    new THREE.MeshStandardMaterial({ color: 0x8b9db1, roughness: 0.55, metalness: 0.35 })
  );
  padRing.rotation.x = Math.PI / 2;
  padRing.position.y = 0.15;
  pad.add(slab, padRing);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const block = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.24, 0.46),
      new THREE.MeshStandardMaterial({ color: 0xb5c1cf, roughness: 0.82, metalness: 0.08 })
    );
    block.position.set(Math.cos(a) * 2.0, 0.12, Math.sin(a) * 2.0);
    block.rotation.y = -a;
    pad.add(block);
  }
  scene.add(pad);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.4, 3.4),
    new THREE.MeshBasicMaterial({ map: makeShadowTexture(), transparent: true, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.155;
  scene.add(shadow);

  scene.add(new THREE.HemisphereLight(0xd6e8fb, 0x2a3f57, 0.95));
  scene.add(new THREE.AmbientLight(0xbcd4f2, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 1.7);
  key.position.set(7, 12, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x86c9f2, 0.8);
  rim.position.set(-9, 4, -7);
  scene.add(rim);

  const rocket = buildRocket();
  scene.add(rocket);
  const chute = buildChute();
  const plume = buildPlume();
  rocket.add(plume);

  rocket.add(chute);

  const ghost = new THREE.Group();
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0x6effc0, wireframe: true, transparent: true, opacity: 0.34, depthWrite: false });
  const gNose = new THREE.Mesh(new THREE.ConeGeometry(0.30, 1.05, 18), ghostMat);
  gNose.position.y = 2.87;
  const gTube = new THREE.Mesh(new THREE.CylinderGeometry(0.345, 0.30, 2.3, 18), ghostMat);
  gTube.position.y = 0.95;
  ghost.add(gNose, gTube);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const gFin = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.72, 0.05), ghostMat);
    gFin.position.set(Math.cos(a) * 0.55, -0.36, Math.sin(a) * 0.55);
    gFin.rotation.y = -a;
    ghost.add(gFin);
  }
  scene.add(ghost);

  // trail
  const trailGeo = new THREE.BufferGeometry();
  const TRAIL_MAX = 3000;
  trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xff9d4d, transparent: true, opacity: 0.9 }));
  trail.frustumCulled = false;
  scene.add(trail);

  const controls = new Orbit(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enabled = false;
  controls.target.set(0, 1, 0);

  let mode = 'chase';
  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const curTarget = new THREE.Vector3(0, 1, 0);
  const tmp = new THREE.Vector3();
  let first = true;

  function setCamera(m) {
    mode = m;
    controls.enabled = (m === 'orbit');
    if (m === 'orbit') {
      controls.target.copy(rocket.position).add(new THREE.Vector3(0, 1, 0));
      const d = 9;
      camera.position.set(rocket.position.x + d, rocket.position.y + d * 0.5, rocket.position.z + d * 0.8);
      controls.update();
    }
    first = true;
  }

  function resize() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function updateCamera(dt) {
    const rp = rocket.position;
    const rq = rocket.quaternion;
    if (mode === 'chase') {
      desiredPos.copy(new THREE.Vector3(0, 3.2, 14.5).applyQuaternion(rq)).add(rp);
      desiredTarget.copy(rp).add(new THREE.Vector3(0, 1.8, 0).applyQuaternion(rq));
    } else if (mode === 'ground') {
      desiredPos.set(rp.x + 13, rp.y + 15, rp.z + 13);
      desiredTarget.copy(rp);
    } else if (mode === 'cockpit') {
      desiredPos.copy(new THREE.Vector3(0, 2.9, 0).applyQuaternion(rq)).add(rp);
      desiredTarget.copy(new THREE.Vector3(0, 6.0, 0).applyQuaternion(rq)).add(rp);
    } else if (mode === 'top') {
      desiredPos.set(rp.x, rp.y + 26, rp.z + 0.01);
      desiredTarget.copy(rp);
    } else if (mode === 'side') {
      desiredPos.set(rp.x + 22, rp.y + 4, rp.z + 0.001);
      desiredTarget.copy(rp);
    } else {
      controls.target.lerp(rp, 0.08);
      controls.update();
      return;
    }
    if (first) {
      camera.position.copy(desiredPos);
      curTarget.copy(desiredTarget);
      first = false;
    } else {
      const kp = 1 - Math.exp(-6.0 * dt);
      const kt = 1 - Math.exp(-11.0 * dt);
      camera.position.lerp(desiredPos, kp);
      curTarget.lerp(desiredTarget, kt);
    }
    camera.lookAt(curTarget);
  }

  function updateTrail(path) {
    const n = Math.min(path.length / 3, TRAIL_MAX);
    const arr = trailGeo.attributes.position.array;
    for (let i = 0; i < n * 3; i++) arr[i] = path[i];
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.setDrawRange(0, n);
  }

  const proj = new THREE.Vector3();
  function project(v) {
    proj.copy(v).project(camera);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    return { x: (proj.x * 0.5 + 0.5) * w, y: (-proj.y * 0.5 + 0.5) * h, visible: proj.z < 1 };
  }

  let flame = 0;
  let qAcc = 0, qFrames = 0;
  function adaptQuality(dt) {
    qAcc += dt; qFrames++;
    if (qAcc < 1.1) return;
    const fps = qFrames / qAcc;
    qAcc = 0; qFrames = 0;
    let want = curPR;
    if (fps < 26 && curPR > 0.75) want = Math.max(0.75, curPR - 0.25);
    else if (fps > 52 && curPR < MAX_PR) want = Math.min(MAX_PR, curPR + 0.25);
    if (want !== curPR) { curPR = want; renderer.setPixelRatio(curPR); resize(); }
  }

  function render(dt, state) {
    resize();
    adaptQuality(dt);
    rocket.position.copy(state.pos);
    rocket.quaternion.copy(state.quat);
    ghost.position.copy(state.pos);
    ghost.quaternion.copy(state.cmdQuat);
    const align = Math.abs(rocket.quaternion.dot(state.cmdQuat));
    ghost.visible = state.showGhost && align < 0.995;
    shadow.position.x = rocket.position.x;
    shadow.position.z = rocket.position.z;
    shadow.material.opacity = Math.max(0, 1 - Math.abs(rocket.position.y) / 22);
    shadow.visible = shadow.material.opacity > 0.02;
    trail.visible = state.showTrail;
    grid.visible = state.showGrid;
    chute.visible = !!state.chute;

    const target = state.thrustN > 0 ? 1 : 0;
    flame += (target - flame) * Math.min(1, dt * 8);
    const flick = 0.82 + Math.random() * 0.28;
    plume.userData.outer.scale.set(0.9 + flame * 0.25, flick * (0.55 + flame * 0.9), 0.9 + flame * 0.25);
    plume.userData.outer.visible = flame > 0.02;
    plume.userData.core.scale.set(1, flick * (0.5 + flame * 1.0), 1);
    plume.userData.core.visible = flame > 0.02;
    plume.userData.light.intensity = flame * 26 * flick;

    if (state.trailDirty) { updateTrail(state.path); state.trailDirty = false; }
    updateCamera(dt);
    renderer.render(scene, camera);
  }

  return { scene, camera, renderer, rocket, ghost, render, setCamera, project, resize, controls,
    get mode() { return mode; } };
}
