/*
 * Transport: CSV replay.
 *
 * A recorded flight (the CSV of the "Record CSV" button, or any other file
 * a flight computer writes) is loaded and played back in the order it was
 * recorded. Every line goes through the same parser as a live device, so
 * the replay behaves like the real thing.
 */
export class CsvReplayTransport {
  constructor(opts) {
    opts = opts || {};
    this.id = 'csv';
    this.label = 'CSV Replay';
    this.onFrame = opts.onFrame || function () {};
    this.readTime = opts.readTime || function () { return null; };
    this.lines = [];
    this.header = null;
    this.pos = 0;
    this.timer = null;
    this.playing = false;
    this.speed = 1;
    this.last = null;
    this.lastAt = 0;
    this.startWall = 0;
    this.t0 = null;
    this.file = '';
  }

  /** the whole file, one line per array entry */
  load(text, fileName) {
    const raw = String(text == null ? '' : text);
    this.lines = raw.split(/\r?\n/).map(function (l) { return l.trim(); })
      .filter(function (l) { return l !== ''; });
    this.file = fileName || 'recording.csv';
    this.header = null;
    this.pos = 0;
    this.last = null;
    this.t0 = null;
    return this.lines.length;
  }

  hasData() { return this.playing && this.pos < this.lines.length; }

  read() { return this.last; }

  rate() { return 0; }

  start() {
    if (!this.lines.length) return false;
    this.playing = true;
    this.pos = 0;
    this.t0 = null;
    this.startWall = Date.now();
    const self = this;
    this.timer = setInterval(function () { self.tick(); }, 25);
    return true;
  }

  stop() {
    this.playing = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  tick() {
    if (!this.playing) return;
    while (this.pos < this.lines.length) {
      const line = this.lines[this.pos];
      const t = this.readTime(line);
      if (t === null || t === undefined) {
        this.emit(line);
        this.pos++;
        continue;
      }
      if (this.t0 === null) this.t0 = t;
      const due = (t - this.t0) * 1000 / this.speed;
      if (Date.now() - this.startWall >= due) {
        this.emit(line);
        this.pos++;
      } else {
        return;
      }
    }
    this.stop();
  }

  emit(line) {
    this.last = line;
    this.lastAt = Date.now();
    this.onFrame(line);
  }

  status() {
    if (!this.lines.length) return 'no file loaded';
    if (!this.playing) return this.file + ' - ' + this.lines.length + ' lines - stopped';
    return this.file + ' - ' + (this.pos + 1) + ' of ' + this.lines.length + ' lines';
  }
}
