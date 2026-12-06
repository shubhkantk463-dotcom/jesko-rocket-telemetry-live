/*
 * Link layer: carries sensor data from the phone to the ground station.
 *  - BroadcastChannel : same browser / same device (instant, works offline)
 *  - PeerJS (WebRTC)   : phone <-> laptop over the internet, no server needed
 */

const CHANNEL = 'jesko-rocket-link-v2';
const PEER_PREFIX = 'jesko-';

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

export class Link {
  constructor(opts) {
    this.role = opts.role || 'ground';
    this.code = opts.code || (this.role === 'ground' ? randomCode() : '');
    this.onSensor = opts.onSensor || function () {};
    this.onState = opts.onState || function () {};
    this.onCommand = opts.onCommand || function () {};
    this.onStatus = opts.onStatus || function () {};
    this.peer = null;
    this.conn = null;
    this.cloud = 'off';
    this.local = false;
    this.peers = [];
    this._initLocal();
    this._initCloud();
  }

  _initLocal() {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.bc = new BroadcastChannel(CHANNEL);
      this.bc.onmessage = (ev) => this._handle(ev.data, 'local');
      this.local = true;
    } catch (e) { this.local = false; }
  }

  _initCloud() {
    if (typeof Peer === 'undefined') {
      this._status('local', 'Browser link ready (WebRTC unavailable)');
      return;
    }
    const opts = { debug: 0 };
    try {
      if (this.role === 'ground') {
        this.peer = new Peer(PEER_PREFIX + this.code, opts);
        this.peer.on('open', () => this._status('cloud', 'Cloud relay ready - code ' + this.code));
        this.peer.on('connection', (conn) => this._attach(conn));
        this.peer.on('error', (err) => this._peerError(err));
      } else {
        if (!this.code) { this._status('local', 'Enter the pairing code to connect'); return; }
        this.peer = new Peer(opts);
        this.peer.on('open', () => {
          this._status('cloud', 'Cloud relay ready - pairing');
          this._connectCloud();
        });
        this.peer.on('error', (err) => this._peerError(err));
      }
    } catch (e) {
      this._status('local', 'Local link only');
    }
  }

  setCode(code) {
    this.code = (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || randomCode();
    if (this.peer) { try { this.peer.destroy(); } catch (e) {} this.peer = null; }
    this.peers.forEach(p => { try { p.close(); } catch (e) {} });
    this.peers = [];
    this.conn = null;
    this._status('local', 'Pairing with code ' + this.code);
    this._initCloud();
  }

  _connectCloud() {
    if (!this.peer || this.conn) return;
    try {
      const conn = this.peer.connect(PEER_PREFIX + this.code, { reliable: true, serialization: 'json' });
      this._attach(conn);
    } catch (e) { /* handled by error event */ }
  }

  _peerError(err) {
    const type = err && err.type;
    if (type === 'unavailable-id' && this.role === 'ground') {
      this.code = randomCode();
      try { this.peer.destroy(); } catch (e) {}
      this.peer = new Peer(PEER_PREFIX + this.code, { debug: 0 });
      this.peer.on('open', () => this._status('cloud', 'Cloud relay ready - code ' + this.code));
      this.peer.on('connection', (conn) => this._attach(conn));
      this.peer.on('error', (e2) => this._peerError(e2));
      this.onStatus({ state: 'code', code: this.code, text: 'New pairing code ' + this.code });
      return;
    }
    if (type === 'peer-unavailable') {
      this._status('error', 'Pairing code not found - check the code on the ground station');
      return;
    }
    if (type === 'network' || type === 'server-error' || type === 'socket-error') {
      this._status('local', 'Cloud relay unreachable - local link still active');
      return;
    }
    this._status('warn', 'Relay warning: ' + (type || 'unknown'));
  }

  _attach(conn) {
    this.conn = conn;
    this.peers.push(conn);
    conn.on('open', () => {
      this._status('connected', 'Phone linked - streaming sensor data');
      if (this.role === 'ground') this.send({ t: 'hello', code: this.code });
    });
    conn.on('data', (d) => this._handle(d, 'cloud'));
    conn.on('close', () => {
      this.conn = null;
      this.peers = this.peers.filter(p => p !== conn);
      this._status(this.peers.length ? 'cloud' : 'local', 'Phone disconnected');
    });
    conn.on('error', () => { this._status('warn', 'Link error'); });
  }

  _handle(msg, via) {
    if (!msg || !msg.t) return;
    if (msg.t === 'sensor') this.onSensor(msg, via);
    else if (msg.t === 'state') this.onState(msg, via);
    else if (msg.t === 'cmd') this.onCommand(msg, via);
    else if (msg.t === 'hello') this.onState({ t: 'state', hello: true }, via);
  }

  _status(state, text) {
    this.state = state;
    this.onStatus({ state: state, text: text, code: this.code });
  }

  send(msg) {
    if (this.bc) { try { this.bc.postMessage(msg); } catch (e) {} }
    this.peers.forEach(p => { try { p.send(msg); } catch (e) {} });
  }
}

export { randomCode };
