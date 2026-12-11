/*
 * Transport: the simulator.
 *
 * The ground station is a flight computer too - it runs the internal
 * flight model. The simulator transport hands that state over as a raw
 * frame, so the simulator travels the same road as any other device:
 * raw frame -> parser -> common model.
 */
export class SimulatorTransport {
  constructor(opts) {
    opts = opts || {};
    this.id = 'simulator';
    this.label = 'Simulator';
    this.onFrame = opts.onFrame || function () {};
    this.provide = opts.provide || function () { return {}; };
  }

  /** the simulator always has data */
  hasData() { return true; }

  read() {
    try { return JSON.stringify(this.provide()); } catch (e) { return null; }
  }

  /* the simulator is not a device stream - the rate stays at zero */
  rate() { return 0; }

  status() { return 'internal flight model'; }
}
