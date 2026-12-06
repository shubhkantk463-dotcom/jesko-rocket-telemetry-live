#!/usr/bin/env node
/*
 * JESKO Ground Station - local server
 *
 *   node server.js            -> http://<your-lan-ip>:8080
 *   node server.js --https    -> also tries to make a self-signed TLS cert
 *
 * Note: mobile browsers only expose the accelerometer on secure (https)
 * origins, so for phone control use the published https link, or open this
 * server over https and accept the certificate warning on the phone.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 8080);
const CERT = path.join(__dirname, 'cert.pem');
const KEY = path.join(__dirname, 'key.pem');
const USE_HTTPS = process.argv.includes('--https') || (fs.existsSync(CERT) && fs.existsSync(KEY));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function lanIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const n of nets[name] || []) {
      if (n.family === 'IPv4' && !n.internal) return n.address;
    }
  }
  return '127.0.0.1';
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(body);
}

const server = USE_HTTPS
  ? https.createServer({ cert: fs.readFileSync(CERT), key: fs.readFileSync(KEY) }, handler)
  : http.createServer(handler);

function handler(req, res) {
  let rel = decodeURIComponent((req.url || '/').split('?')[0]);
  if (rel === '/') rel = '/index.html';
  const file = path.join(ROOT, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found: ' + rel);
    send(res, 200, data, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  });
}

function printQR(url) {
  try {
    const qrcode = require(path.join(__dirname, 'public', 'js', 'vendor', 'qrcode.js'));
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    const n = qr.getModuleCount();
    let out = '\n';
    for (let r = 0; r < n; r += 2) {
      let line = '';
      for (let c = 0; c < n; c++) {
        const top = qr.isDark(r, c);
        const bot = (r + 1 < n) ? qr.isDark(r + 1, c) : false;
        line += top && bot ? ' ' : top ? '\u2588' : bot ? '\u2584' : '\u2580';
      }
      out += line + '\n';
    }
    console.log(out);
  } catch (e) {
    /* QR printing is optional */
  }
}

server.listen(PORT, '0.0.0.0', () => {
  const proto = USE_HTTPS ? 'https' : 'http';
  const url = proto + '://' + lanIP() + ':' + PORT + '/';
  console.log('\n  JESKO Flight Dynamics Ground Station');
  console.log('  ------------------------------------');
  console.log('  Ground station : ' + url);
  console.log('  Phone link     : ' + url + 'phone.html');
  console.log('  Pair code      : shown in the dashboard (QR)');
  if (!USE_HTTPS) {
    console.log('\n  NOTE: plain HTTP works for the desktop dashboard.');
    console.log('        Phone sensors need https - run with --https on a trusted network,');
    console.log('        or use the published https link.');
  }
  printQR(url);
});
