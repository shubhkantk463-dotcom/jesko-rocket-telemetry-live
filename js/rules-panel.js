/*
 * JESKO Flight Dynamics - flight rules panel
 *
 * A small editor where the operator writes his own limits, switches them
 * on or off and picks the level (yellow = WARNING, red = CRITICAL). The
 * panel also draws the banner that appears when a rule breaks.
 *
 * Advisory only: a broken rule never sends a command to the vehicle.
 */
import { RulesEngine, parseRule, saveRules, loadRules, LEVELS, ruleLabel, describeRule, PRESET_RULES } from './rules.js';
import { store, KEYS } from './shared.js';

const $ = id => document.getElementById(id);

export function mountRulesPanel(opts) {
  opts = opts || {};
  const listEl = $('ruleList');
  const inputEl = $('ruleInput');
  const levelEl = $('ruleLevel');
  const msgEl = $('ruleMsg');
  const bannerEl = $('ruleBanner');
  const quickEl = $('ruleQuick');

  const engine = new RulesEngine({
    onBreak: v => {
      if (opts.onBreak) opts.onBreak(v);
      renderBanner();
    },
    onClear: v => {
      if (opts.onClear) opts.onClear(v);
      renderBanner();
    }
  });

  function rules() { return engine.listRules(); }

  function persist(list) {
    saveRules(list);
    engine.setRules(list);
    renderList();
    renderBanner();
  }

  function renderList() {
    if (!listEl) return;
    const list = rules();
    listEl.innerHTML = '';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'rule-empty';
      empty.textContent = 'No rules yet - add one below.';
      listEl.appendChild(empty);
      return;
    }
    list.forEach(function (rule) {
      const row = document.createElement('div');
      row.className = 'rule-row' + (rule.enabled ? '' : ' off');

      const dot = document.createElement('span');
      dot.className = 'rule-dot ' + (LEVELS[rule.level] || 'yellow');
      row.appendChild(dot);

      const text = document.createElement('span');
      text.className = 'rule-text';
      text.textContent = ruleLabel(rule);
      text.title = rule.text || ruleLabel(rule);
      row.appendChild(text);

      const badge = document.createElement('button');
      badge.className = 'rule-badge ' + (LEVELS[rule.level] || 'yellow');
      badge.textContent = rule.level;
      badge.title = 'Switch between WARNING and CRITICAL';
      badge.addEventListener('click', function () {
        const next = rule.level === 'WARNING' ? 'CRITICAL' : 'WARNING';
        const list2 = rules().map(r => r.id === rule.id ? Object.assign({}, r, { level: next }) : r);
        persist(list2);
      });
      row.appendChild(badge);

      const tog = document.createElement('label');
      tog.className = 'tog rule-tog';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!rule.enabled;
      cb.addEventListener('change', function () {
        const list2 = rules().map(r => r.id === rule.id ? Object.assign({}, r, { enabled: cb.checked }) : r);
        persist(list2);
      });
      const sp = document.createElement('span');
      sp.textContent = rule.enabled ? 'ON' : 'OFF';
      tog.appendChild(cb);
      tog.appendChild(sp);
      row.appendChild(tog);

      const del = document.createElement('button');
      del.className = 'rule-del';
      del.textContent = 'x';
      del.title = 'Remove this rule';
      del.addEventListener('click', function () {
        persist(rules().filter(r => r.id !== rule.id));
      });
      row.appendChild(del);

      listEl.appendChild(row);
    });
  }

  function renderBanner() {
    if (!bannerEl) return;
    const active = engine.list();
    active.sort(function (a, b) {
      if (a.level === b.level) return 0;
      return a.level === 'CRITICAL' ? -1 : 1;
    });
    bannerEl.innerHTML = '';
    bannerEl.classList.remove('show', 'warn', 'crit');
    if (!active.length) return;
    const worst = active[0];
    bannerEl.classList.add('show', worst.level === 'CRITICAL' ? 'crit' : 'warn');
    const head = document.createElement('span');
    head.className = 'rule-banner-head';
    head.textContent = active.length === 1 ? 'FLIGHT RULE BROKEN' : active.length + ' FLIGHT RULES BROKEN';
    bannerEl.appendChild(head);
    active.forEach(function (v) {
      const item = document.createElement('span');
      item.className = 'rule-banner-item ' + v.color;
      const val = typeof v.value === 'number' ? formatValue(v.value, v.rule) : v.value;
      item.textContent = v.level + ' - ' + v.text + ' (now ' + val + ')';
      bannerEl.appendChild(item);
    });
    const note = document.createElement('span');
    note.className = 'rule-banner-note';
    note.textContent = 'advisory only - no command sent';
    bannerEl.appendChild(note);
  }

  function formatValue(value, rule) {
    if (value === undefined || value === null) return '-';
    if (typeof value !== 'number') return String(value);
    if (rule && rule.metric === 'stall') return value.toFixed(1) + ' s';
    if (rule && rule.metric === 'battery') return value.toFixed(0) + ' %';
    if (rule && rule.metric === 'badpackets') return value.toFixed(0);
    return value.toFixed(1);
  }

  function flashInput() {
    if (!inputEl) return;
    inputEl.classList.add('bad');
    setTimeout(function () { inputEl.classList.remove('bad'); }, 1400);
  }

  /* one click rules for the operator who does not want to type */
  function renderQuick() {
    if (!quickEl) return;
    quickEl.innerHTML = '';
    PRESET_RULES.forEach(function (p) {
      const b = document.createElement('button');
      b.className = 'rule-quick-btn ' + (LEVELS[p.level] || 'yellow');
      b.textContent = p.text;
      b.title = 'Add this rule';
      b.addEventListener('click', function () {
        const exists = rules().some(function (r) { return (r.text || '').toLowerCase() === p.text.toLowerCase(); });
        if (exists) {
          if (msgEl) { msgEl.textContent = 'That rule is already on the list.'; msgEl.className = 'rule-msg'; }
          return;
        }
        const res = parseRule(p.text, p.level);
        if (!res.ok) return;
        persist(rules().concat([res.rule]));
        if (msgEl) { msgEl.textContent = 'Rule added: ' + p.text; msgEl.className = 'rule-msg'; }
      });
      quickEl.appendChild(b);
    });
  }
  function addRule() {
    if (!inputEl) return;
    const text = inputEl.value.trim();
    const level = levelEl ? levelEl.value : 'WARNING';
    if (!text) {
      if (msgEl) { msgEl.textContent = 'Type the rule first - for example: tilt > 25'; msgEl.className = 'rule-msg err'; }
      if (inputEl) { inputEl.focus(); flashInput(); }
      return;
    }
    const res = parseRule(text, level);
    if (!res.ok) {
      if (msgEl) { msgEl.textContent = res.error; msgEl.className = 'rule-msg err'; }
      if (inputEl) { inputEl.focus(); flashInput(); }
      return;
    }
    const dup = rules().some(function (r) { return String(r.text || '').toLowerCase() === String(res.rule.text || '').toLowerCase(); });
    if (dup) {
      if (msgEl) { msgEl.textContent = 'That rule is already on the list.'; msgEl.className = 'rule-msg'; }
      if (inputEl) { inputEl.focus(); flashInput(); }
      return;
    }
    persist(rules().concat([res.rule]));
    inputEl.value = '';
    if (msgEl) { msgEl.textContent = 'Rule added - advisory only, no command is sent to the vehicle.'; msgEl.className = 'rule-msg'; }
  }

  if ($('ruleAdd')) $('ruleAdd').addEventListener('click', addRule);
  if (inputEl) {
    inputEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addRule(); } });
  }
  if ($('ruleSave')) {
    $('ruleSave').addEventListener('click', function () {
      if (opts.onSave) opts.onSave(rules());
    });
  }
  if ($('ruleClear')) {
    $('ruleClear').addEventListener('click', function () {
      persist([]);
      if (msgEl) { msgEl.textContent = 'All rules removed.'; msgEl.className = 'rule-msg'; }
    });
  }

  // a rule set changed on another screen
  store.subscribe(KEYS.rules, function (value, origin) {
    if (origin === 'local') return;
    engine.setRules(loadRules());
    renderList();
    renderBanner();
  });

  // the rules are checked against every published flight state
  store.subscribe(KEYS.flight, function (st) {
    if (!st) return;
    engine.update(st);
    store.set(KEYS.violations, engine.list(), { persist: false });
  });

  engine.setRules(loadRules());
  renderQuick();
  renderList();
  renderBanner();

  return { engine: engine, render: renderList, banner: renderBanner };
}