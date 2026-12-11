/*
 * JESKO Flight Dynamics - Device Adapter System
 * The adapter panel, shared by every screen
 * ----------------------------------------------------
 * The dashboard owns the simulation, so it fills the common model itself.
 * The other screens read the same model from the shared bus, which means
 * the Data Source and the Parser list work everywhere: change the source on
 * the mission control wall and the dashboard follows.
 */
import { store, KEYS } from '../shared.js';
import { MODEL_FIELDS, MODEL_FIELD_LABELS, hasValue } from './model.js';
import { SOURCES } from './adapter.js';
import { listParsers } from './parsers/registry.js';
import './index.js';

export function mountAdapterPanel(opts) {
  opts = opts || {};
  const adapter = opts.adapter || null;
  const getSample = opts.getSample || function () { return null; };
  const onPick = opts.onPick || function () {};

  const srcEl = document.getElementById('daSource');
  const parEl = document.getElementById('daParser');
  const statusEl = document.getElementById('daStatus');
  const boxEl = document.getElementById('daFields');

  const current = {
    source: opts.source || 'phone',
    parser: opts.parser || 'auto'
  };

  let lastParserSig = '';

  function sourceLabel(id) {
    const s = SOURCES.filter(function (x) { return x.id === id; })[0];
    return s ? s.label : id;
  }

  function fillSources() {
    if (!srcEl) return;
    srcEl.innerHTML = '';
    SOURCES.forEach(function (s) {
      const o = document.createElement('option');
      o.value = s.id;
      o.textContent = s.label;
      if (s.id === current.source) o.selected = true;
      srcEl.appendChild(o);
    });
  }

  function fillParsers() {
    if (!parEl) return;
    const list = [{ name: 'auto', label: 'Auto detect' }];
    listParsers().forEach(function (p) { list.push({ name: p.name, label: p.label || p.name }); });
    const sig = list.map(function (p) { return p.name; }).join(',');
    if (sig === lastParserSig) return;
    lastParserSig = sig;
    const keep = current.parser;
    parEl.innerHTML = '';
    list.forEach(function (p) {
      const o = document.createElement('option');
      o.value = p.name;
      o.textContent = p.label;
      if (p.name === keep) o.selected = true;
      parEl.appendChild(o);
    });
    if (keep && !parEl.value) parEl.value = keep;
  }

  function renderFields(sample) {
    if (!boxEl || !sample) return;
    boxEl.innerHTML = '';
    MODEL_FIELDS.forEach(function (f) {
      const row = document.createElement('div');
      row.className = 'da-row';
      const k = document.createElement('span');
      k.className = 'da-k';
      k.textContent = MODEL_FIELD_LABELS[f] + ' (' + f + ')';
      const v = document.createElement('b');
      const val = sample[f];
      if (hasValue(val)) {
        v.className = 'da-v';
        v.textContent = typeof val === 'number' ? val.toFixed(2) : String(val);
      } else {
        v.className = 'da-v na';
        v.textContent = 'N/A';
      }
      row.appendChild(k);
      row.appendChild(v);
      boxEl.appendChild(row);
    });
  }

  function renderStatus(text) {
    if (!statusEl || !text) return;
    statusEl.textContent = text;
  }

  if (srcEl) {
    fillSources();
    srcEl.addEventListener('change', function () {
      current.source = this.value;
      if (adapter) adapter.setSource(current.source);
      onPick(current.source, current.parser);
    });
  }
  if (parEl) {
    fillParsers();
    parEl.addEventListener('change', function () {
      current.parser = this.value;
      if (adapter) adapter.setParser(current.parser);
      onPick(current.source, current.parser);
    });
  }

  /* another screen changed the source or the parser */
  store.subscribe(KEYS.source, function (v) {
    if (!v) return;
    let changed = false;
    if (v.source && v.source !== current.source) {
      current.source = v.source;
      if (adapter) adapter.setSource(v.source);
      if (srcEl) srcEl.value = v.source;
      changed = true;
    }
    if (v.parser && v.parser !== current.parser) {
      current.parser = v.parser;
      if (adapter) adapter.setParser(v.parser);
      if (parEl) parEl.value = v.parser;
      changed = true;
    }
    if (changed) onPick(current.source, current.parser);
  });

  /* the common model of the screen that runs the flight */
  store.subscribe(KEYS.telemetry, function (v) {
    if (!v) return;
    if (v.sample) renderFields(v.sample);
    if (v.status) renderStatus(v.status);
  });

  return {
    refresh: function () {
      fillParsers();
      const s = getSample();
      if (s) renderFields(s);
      if (adapter) renderStatus(adapter.status());
    },
    selection: current
  };
}
