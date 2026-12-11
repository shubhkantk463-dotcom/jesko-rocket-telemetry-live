/*
 * Transport: the phone.
 *
 * The wireless link and the USB bridge both deliver the same sensor
 * message, so both go through this transport. The transport only carries
 * the raw message - turning it into the common model is the parser's job.
 */
export class PhoneTransport {
  constructor(opts) {
    opts = opts || {};
    this.id = 'phone';
    this.label = 'Phone Sensor';
    this.onFrame = opts.onFrame || function () {};
    this.last = null;
    this.lastAt = 0;
    this.hz = 0;
    this.count = 0;
    this.rateStart = 0;
    this.device = '';
  }

  /** a sensor message arrived (object from the link) */
  push(msg) {
    let raw;
    try { raw = JSON.stringify(msg); } catch (e) { return; }
    this.last = raw;
    this.lastAt = Date.now();
    this.device = msg && msg.src ? msg.src : 'Phone';
    this.count++;
    const now = performance.now();
    if (!this.rateStart) this.rateStart = now;
    if (now - this.rateStart >= 1000) {
      this.hz = this.count * 1000 / (now - this.rateStart);
      this.count = 0;
      this.rateStart = now;
    }
    this.onFrame(raw);
  }

  hasData() {
    return this.last !== null && (Date.now() - this.lastAt) < 2000;
  }

  read() { return this.hasData() ? this.last : null; }

  rate() { return this.hz; }

  status() {
    if (!this.hasData()) return 'no phone data';
    return this.device + ' - ' + Math.round(this.hz) + ' Hz';
  }
}
