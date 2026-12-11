/*
 * Transport: a serial flight computer.
 *
 * The Web Serial link hands over every raw line it reads. The line is not
 * decoded here - the parser for the selected flight computer does that.
 */
export class SerialTransport {
  constructor(opts) {
    opts = opts || {};
    this.id = 'serial';
    this.label = 'Serial Device';
    this.onFrame = opts.onFrame || function () {};
    this.last = null;
    this.lastAt = 0;
    this.staleMs = opts.staleMs || 1500;
  }

  /** one raw line arrived */
  push(line) {
    const raw = String(line == null ? '' : line).trim();
    if (!raw) return;
    this.last = raw;
    this.lastAt = Date.now();
    this.onFrame(raw);
  }

  hasData() {
    return this.last !== null && (Date.now() - this.lastAt) < this.staleMs;
  }

  read() { return this.hasData() ? this.last : null; }

  rate() { return 0; }

  status() {
    return this.hasData() ? 'reading' : 'waiting for the flight computer';
  }
}
