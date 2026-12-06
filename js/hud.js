/* HUD rendering: artificial horizon, strip charts, QR code. */

export function makeQR(text) {
  const host = document.getElementById('qr');
  if (!host || typeof qrcode === 'undefined') return;
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    host.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 1, scalable: true });
  } catch (e) { host.textContent = 'QR error'; }
}

export function drawADI(canvas, pitchDeg, rollDeg) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.42;
  ctx.clearRect(0, 0, W, H);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-rollDeg * Math.PI / 180);
  const pxPerDeg = R / 45;
  const off = pitchDeg * pxPerDeg;

  const sky = ctx.createLinearGradient(0, -R * 2, 0, off);
  sky.addColorStop(0, '#1d5fa8');
  sky.addColorStop(1, '#2f7fc4');
  ctx.fillStyle = sky;
  ctx.fillRect(-R * 2, -R * 2.2, R * 4, off + R * 2.2);

  const gnd = ctx.createLinearGradient(0, off, 0, R * 2);
  gnd.addColorStop(0, '#8a6231');
  gnd.addColorStop(1, '#4a331a');
  ctx.fillStyle = gnd;
  ctx.fillRect(-R * 2, off, R * 4, R * 2.2);

  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-R * 1.6, off);
  ctx.lineTo(R * 1.6, off);
  ctx.stroke();

  ctx.font = '600 ' + Math.round(R * 0.1) + 'px ui-monospace, monospace';
  ctx.textAlign = 'center';
  for (let p = -30; p <= 30; p += 10) {
    if (p === 0) continue;
    const y = off - p * pxPerDeg;
    if (y < -R * 1.6 || y > R * 1.6) continue;
    const len = p % 20 === 0 ? R * 0.28 : R * 0.16;
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-len, y); ctx.lineTo(len, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText(String(Math.abs(p)), len + R * 0.08, y + R * 0.035);
  }
  ctx.restore();

  // bezel
  ctx.strokeStyle = 'rgba(79,216,255,0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(79,216,255,0.22)';
  ctx.lineWidth = 1.5;
  for (let a = -60; a <= 60; a += 10) {
    const rad = (a - 90) * Math.PI / 180;
    const r1 = R, r2 = R + (a % 30 === 0 ? 16 : 9);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * r1, cy + Math.sin(rad) * r1);
    ctx.lineTo(cx + Math.cos(rad) * r2, cy + Math.sin(rad) * r2);
    ctx.stroke();
  }
  // roll pointer
  const rr = (rollDeg - 90) * Math.PI / 180;
  ctx.fillStyle = '#ffb648';
  ctx.beginPath();
  ctx.moveTo(cx + Math.cos(rr) * (R - 4), cy + Math.sin(rr) * (R - 4));
  const a1 = rr - 0.05, a2 = rr + 0.05;
  ctx.lineTo(cx + Math.cos(a1) * (R - 18), cy + Math.sin(a1) * (R - 18));
  ctx.lineTo(cx + Math.cos(a2) * (R - 18), cy + Math.sin(a2) * (R - 18));
  ctx.closePath();
  ctx.fill();

  // fixed aircraft symbol
  ctx.strokeStyle = '#ffb648';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - R * 0.45, cy); ctx.lineTo(cx - R * 0.16, cy);
  ctx.moveTo(cx + R * 0.16, cy); ctx.lineTo(cx + R * 0.45, cy);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.stroke();

  // labels
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = '600 ' + Math.round(R * 0.1) + 'px ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('SKY', cx - R * 0.85, cy - R * 0.72);
  ctx.fillText('GND', cx - R * 0.85, cy + R * 0.82);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffb648';
  ctx.fillText(Math.abs(Math.round(rollDeg)) + '\u00b0', cx + R * 0.86, cy + R * 0.86);
}

export class Chart {
  constructor(canvas, opts) {
    opts = opts || {};
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.data = [];
    this.max = opts.max || 100;
    this.min = opts.min || 0;
    this.color = opts.color || '#4fd8ff';
    this.fill = opts.fill || 'rgba(79,216,255,0.15)';
    this.autoMax = !!opts.autoMax;
    this.label = opts.label || '';
    this.count = opts.count || 180;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || 320;
    const h = this.canvas.clientHeight || 70;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w; this.h = h;
  }

  push(v) {
    this.data.push(v);
    if (this.data.length > this.count) this.data.shift();
  }

  reset() { this.data.length = 0; }

  draw() {
    if (!this.data.length) return;
    if (this.canvas.clientWidth && Math.abs(this.canvas.clientWidth - this.w) > 2) this.resize();
    const ctx = this.ctx, w = this.w, h = this.h;
    ctx.clearRect(0, 0, w, h);
    let min = this.min, max = this.max;
    if (this.autoMax) {
      max = -Infinity; min = Infinity;
      for (const v of this.data) { if (v > max) max = v; if (v < min) min = v; }
      if (max - min < 1e-3) { max += 1; min -= 1; }
      const pad = (max - min) * 0.18;
      max += pad; min -= pad;
    }
    ctx.strokeStyle = 'rgba(120,170,220,0.12)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    const n = this.data.length;
    const X = i => (i / Math.max(1, this.count - 1)) * w;
    const Y = v => h - ((v - min) / (max - min)) * h;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = X(this.count - n + i), y = Y(this.data[i]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = this.color;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineTo(X(this.count - 1), h);
    ctx.lineTo(X(this.count - n), h);
    ctx.closePath();
    ctx.fillStyle = this.fill;
    ctx.fill();
    const last = this.data[n - 1];
    ctx.fillStyle = this.color;
    ctx.font = '600 9px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(last.toFixed(1) + (this.label ? ' ' + this.label : ''), w - 4, 11);
  }
}
