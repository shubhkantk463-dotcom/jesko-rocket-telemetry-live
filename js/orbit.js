import THREE from './three.js';

/*
 * Compact orbit controller (no external dependency).
 * Left drag = rotate, right/shift drag = pan, wheel = zoom.
 */
export class Orbit {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new THREE.Vector3();
    this.enabled = false;
    this.minDistance = 2;
    this.maxDistance = 600;
    this.spherical = new THREE.Spherical();
    this.sphericalDelta = new THREE.Spherical();
    this.panOffset = new THREE.Vector3();
    this.scale = 1;
    this.state = 0;
    this.prev = new THREE.Vector2();
    this._offset = new THREE.Vector3();
    this._col = new THREE.Vector3();
    this._bind();
    this.update();
  }

  _bind() {
    const dom = this.dom;
    this._onDown = (e) => {
      if (!this.enabled) return;
      if (e.target !== dom) return;
      this.state = (e.button === 2 || e.shiftKey) ? 2 : 1;
      this.prev.set(e.clientX, e.clientY);
      if (dom.setPointerCapture) { try { dom.setPointerCapture(e.pointerId); } catch (err) { } }
      e.preventDefault();
    };
    this._onMove = (e) => {
      if (!this.enabled || !this.state) return;
      const dx = e.clientX - this.prev.x;
      const dy = e.clientY - this.prev.y;
      this.prev.set(e.clientX, e.clientY);
      if (this.state === 1) {
        this.sphericalDelta.theta -= 2 * Math.PI * dx / Math.max(1, dom.clientHeight);
        this.sphericalDelta.phi -= 2 * Math.PI * dy / Math.max(1, dom.clientHeight);
      } else {
        const dist = this.camera.position.distanceTo(this.target);
        const m = dist * 0.0016;
        this._col.setFromMatrixColumn(this.camera.matrix, 0);
        this.panOffset.addScaledVector(this._col, -dx * m);
        this._col.setFromMatrixColumn(this.camera.matrix, 1);
        this.panOffset.addScaledVector(this._col, dy * m);
      }
    };
    this._onUp = () => { this.state = 0; };
    this._onWheel = (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.scale *= Math.pow(0.95, e.deltaY * 0.01);
    };
    dom.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    dom.addEventListener('contextmenu', (e) => { if (this.enabled) e.preventDefault(); });
  }

  update() {
    this._offset.copy(this.camera.position).sub(this.target);
    this.spherical.setFromVector3(this._offset);
    this.spherical.theta += this.sphericalDelta.theta;
    this.spherical.phi += this.sphericalDelta.phi;
    this.spherical.phi = Math.max(0.05, Math.min(Math.PI - 0.05, this.spherical.phi));
    this.spherical.radius = Math.max(this.minDistance, Math.min(this.maxDistance, this.spherical.radius * this.scale));
    this.sphericalDelta.set(0, 0, 0);
    this.scale = 1;
    this.target.add(this.panOffset);
    this.panOffset.set(0, 0, 0);
    this._offset.setFromSpherical(this.spherical);
    this.camera.position.copy(this.target).add(this._offset);
    this.camera.lookAt(this.target);
  }
}
