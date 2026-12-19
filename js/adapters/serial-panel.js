/*
 * JESKO Flight Dynamics - Device Adapter System
 * Serial Device panel
 * ----------------------------------------------------
 * The Web Serial link of the ground station shown as its own panel:
 * connect the device, pick the baud rate, watch the packets arrive and
 * see how fast they come in.
 *
 * The line format is the Simple CSV of the parser registry:
 *
 *     t,alt,vel,pitch,roll,yaw,batt
 *
 * A short or broken line is ignored and counted as a bad packet.
 */
import { store, KEYS } from '../shared.js';

const LABEL = {
  idle: 'Ready - no device connected',
  connecting: 'Connecting...',
  connected: 'Connected',
  reconnecting: 'Reconnecting...',
  disconnected: 'Disconnected',
  unsupported: 'Web Serial needs desktop Chrome or Edge on HTTPS or localhost. Use the fake-data test in other browsers.',
  error: 'Connection error'
};

export function mountSerialDevicePanel(opts) {
  opts = opts || {};
  const link = opts.link;
  if (!link) return null;
  const $ = id => document.getElementById(id);

  const connectBtn = $('sdConnect');
  const disconnectBtn = $('sdDisconnect');
  const baudSel = $('sdBaud');
  const statusEl = $('sdStatus');
  const goodEl = $('sdGood');
  const badEl = $('sdBad');
  const rateEl = $('sdRate');
  const fakeBtn = $('sdFake');

  let lastGood = 0;
  let lastAt = Date.now();

  function setStatus(s) {
    if (!s) return;
    const state = s.state || 'idle';
    let text = LABEL[state] || state;
    if (state === 'connected') {
      text = s.fake
        ? 'Connected - fake device, no hardware needed'
        : 'Connected - ' + (s.baud || link.baud) + ' baud';
    }
    if (s.message && (state === 'error' || state === 'reconnecting' || state === 'unsupported')) {
      text += ' - ' + s.message;
    }
    if (statusEl) statusEl.textContent = text;
    if (goodEl) goodEl.textContent = String(s.good || 0);
    if (badEl) {
      badEl.textContent = String(s.bad || 0);
      badEl.className = (s.bad || 0) > 0 ? 'da-v warn' : 'da-v';
    }
    if (connectBtn) connectBtn.disabled = (state === 'connecting' || s.supported === false);
    if (disconnectBtn) disconnectBtn.disabled = (state === 'idle' || state === 'unsupported');
    if (fakeBtn) fakeBtn.textContent = s.fake ? 'Stop fake data' : 'Test with fake serial data';
    if (baudSel && s.baud && baudSel.value !== String(s.baud)) baudSel.value = String(s.baud);
  }

  store.subscribe(KEYS.serialStatus, setStatus);
  setStatus({
    state: link.state, baud: link.baud, good: link.good, bad: link.bad,
    fake: link.fake, supported: link.supported
  });

  /* the rate, counted on the packets that arrive */
  setInterval(function () {
    const now = Date.now();
    const dt = (now - lastAt) / 1000;
    if (dt > 0.2) {
      const rate = Math.max(0, (link.good - lastGood) / dt);
      lastGood = link.good;
      lastAt = now;
      if (rateEl) rateEl.textContent = rate.toFixed(0) + ' Hz';
    }
  }, 500);

  if (connectBtn) {
    connectBtn.addEventListener('click', async function () {
      if (!link.supported) {
        if (statusEl) statusEl.textContent = LABEL.unsupported;
        return;
      }
      const baud = baudSel ? parseInt(baudSel.value, 10) : link.baud;
      await link.connect(baud);
    });
  }

  if (disconnectBtn) {
    disconnectBtn.addEventListener('click', async function () {
      link.stopFake();
      await link.disconnect();
    });
  }

  if (baudSel) {
    baudSel.addEventListener('change', async function () {
      const baud = parseInt(baudSel.value, 10);
      link.baud = baud;
      if (link.fake) {
        /* the fake device just changes its speed, no port to reopen */
        link.status('connected', { message: 'Fake device - ' + baud + ' baud' });
      } else if (link.state === 'connected') {
        await link.disconnect();
        await link.connect(baud);
      } else {
        link.status('idle', { message: 'Baud rate set to ' + baud });
      }
    });
  }

  if (fakeBtn) {
    fakeBtn.addEventListener('click', function () {
      if (link.fake) link.stopFake();
      else link.startFake();
    });
  }

  return { setStatus: setStatus };
}
