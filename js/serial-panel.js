/*
 * Flight computer panel (Web Serial).
 * Wires the Connect / Baud / Fake-data controls of the dashboard and of the
 * mission panel to the serial link. The link itself lives in js/serial.js.
 */
import { SerialLink, BAUD_RATES, SERIAL_HEADER, SERIAL_EXAMPLE, STALE_MS } from './serial.js';
import { store, KEYS } from './shared.js';

const $ = id => document.getElementById(id);

const LABEL = {
  idle: 'Ready - no flight computer connected',
  connecting: 'Connecting...',
  connected: 'Connected',
  reconnecting: 'Reconnecting...',
  disconnected: 'Disconnected',
  unsupported: 'Web Serial not supported in this browser',
  error: 'Connection error'
};

export function mountSerialPanel() {
  const link = new SerialLink({});

  const baudSel = $('fcBaud');
  if (baudSel && !baudSel.options.length) {
    BAUD_RATES.forEach(function (b) {
      const o = document.createElement('option');
      o.value = String(b);
      o.textContent = b + ' baud';
      if (b === 115200) o.selected = true;
      baudSel.appendChild(o);
    });
  }

  const ex = $('fcExample');
  if (ex) {
    ex.innerHTML = '<span class="fc-hdr">' + SERIAL_HEADER + '</span>' +
      '<span class="fc-row">' + SERIAL_EXAMPLE + '</span>' +
      '<span class="fc-note">t (s) - alt (m) - vel (m/s) - pitch (deg) - roll (deg) - yaw (deg) - batt (%)</span>';
  }

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function render(s) {
    if (!s) return;
    const state = s.state || 'idle';
    setText('fcState', LABEL[state] || state);
    setText('fcMsg', s.message || (state === 'connected' ? (s.baud + ' baud - ' + (s.fake ? 'fake device' : 'USB serial')) : ''));
    setText('fcGood', String(s.good || 0));
    setText('fcBad', String(s.bad || 0));
    setText('fcLast', s.lastLine || '-');
    setText('fcChip', state === 'connected' ? 'CONNECTED' : state === 'reconnecting' ? 'RECONNECTING' : state.toUpperCase());
    const chip = $('fcChip');
    if (chip) {
      chip.className = 'v ' + (state === 'connected' ? 'accent' : (state === 'reconnecting' || state === 'error' ? 'warn' : ''));
    }
    const st = $('fcState');
    if (st) {
      st.className = 'fc-state ' + (state === 'connected' ? 'good' : (state === 'reconnecting' || state === 'error' ? 'warn' : (state === 'unsupported' ? 'bad' : '')));
    }
    const btn = $('fcConnect');
    if (btn) {
      btn.textContent = (state === 'connected' || state === 'connecting' || state === 'reconnecting') ? 'Disconnect Flight Computer' : 'Connect Flight Computer';
      btn.disabled = !s.supported;
    }
    const fakeBtn = $('fcFake');
    if (fakeBtn) fakeBtn.textContent = s.fake ? 'Stop fake data' : 'Test with fake serial data';
  }

  store.subscribe(KEYS.serialStatus, render);

  const connect = $('fcConnect');
  if (connect) {
    connect.addEventListener('click', async function () {
      const state = link.state;
      if (state === 'connected' || state === 'connecting' || state === 'reconnecting') {
        await link.disconnect();
        link.stopFake();
        return;
      }
      const baud = baudSel ? parseInt(baudSel.value, 10) : 115200;
      await link.connect(baud);
    });
  }

  if (baudSel) {
    baudSel.addEventListener('change', async function () {
      const baud = parseInt(baudSel.value, 10);
      link.baud = baud;
      if (link.state === 'connected') {
        await link.disconnect();
        await link.connect(baud);
      } else {
        link.status('idle', { message: 'Baud rate set to ' + baud });
      }
    });
  }

  const fake = $('fcFake');
  if (fake) {
    fake.addEventListener('click', function () {
      if (link.fake) {
        // the port stays open - the watchdog shows Reconnecting after 1.5 s
        link.stopFake();
      } else {
        link.startFake();
      }
    });
  }

  const bad = $('fcBadLine');
  if (bad) {
    bad.addEventListener('click', function () {
      link.handleLine('1,2,3');
    });
  }

  const dis = $('fcDisconnect');
  if (dis) {
    dis.addEventListener('click', async function () {
      link.stopFake();
      await link.disconnect();
    });
  }

  if (!link.supported) {
    render({
      state: 'unsupported', supported: false,
      message: 'Use Chrome or Edge on a laptop for Web Serial, or press "Test with fake serial data" to run without hardware.',
      good: 0, bad: 0
    });
  } else {
    render({ state: link.state, supported: true, good: 0, bad: 0, baud: link.baud, message: 'Chrome or Edge on a laptop can open a real port - the fake data test needs no hardware.' });
  }

  return { link: link, render: render };
}

export { STALE_MS };