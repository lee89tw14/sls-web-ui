// UI: sign-in, a wall of the live pairs, the list of every pair, a drawer with a pair's numbers and
// URLs, create/delete, settings and the language switch (Traditional Chinese default, English).
// Every node is built with createElement/textContent; server strings never reach innerHTML.
import { resolveConfig, legacyUiUrl, pairUrls, newStreamId, pushSample, sparkPoints, assess, fmt, uptimeParts } from './lib.js';
import { createApi } from './api.js';
import { createDemoApi } from './demo.js';
import { LANGS, HTML_LANG, translate } from './i18n.js';

const KEY_STORAGE = 'sls-ui.api-key';
const LANG_STORAGE = 'sls-ui.lang';
const POLL_MS = 5000;
const STATS_PER_MINUTE = 240; // sls allows 300 stats requests per minute per client IP
const RATE_LIMIT_PAUSE_MS = 15000;
const SVG_NS = 'http://www.w3.org/2000/svg';

const rawConfig = window.SLS_UI_CONFIG;
const cfg = resolveConfig(rawConfig ?? {}, location);
const demo = new URLSearchParams(location.search).get('demo') === '1';
const $ = (id) => document.getElementById(id);
const drawer = $('drawer');
const drawerBody = $('drawer-body');
const scrim = $('scrim');
const mqDesk = matchMedia('(min-width: 900px)');

let lang = storedLang();
let api = null;
let pairs = [];
const live = new Map(); // player ID -> { last: stats state, warn: assess() result, hist: bitrate samples, warnSince }
const NO_STATS = { last: null, warn: assess(null, null), hist: [], warnSince: null };
let server = { state: 'wait' };
let lastUpdate = null;
let sel = null; // player ID whose drawer is open
let lastTrigger = null; // { kind, player } of the tile or row that opened the drawer
let drawerParts = null; // nodes of the open drawer that change on every poll

// ---- DOM helpers ----

function setProps(el, props) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
}

// Buttons and tally labels keep their words in a span of their own, so CSS can trim that span to its
// letters (text-box) and the words sit in the middle beside an icon. A bare text node cannot be trimmed.
const LABELLED = '.btn, .tally';
const wrapText = (el, c) => (typeof c === 'string' && el.matches(LABELLED) ? h('span', { class: 't' }, c) : c);

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  setProps(el, props);
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false && c !== '').map((c) => wrapText(el, c)));
  return el;
}

// Set an element's words; a labelled one gets them in its span.t.
function setText(el, s) {
  if (!el.matches(LABELLED)) { el.textContent = s; return; }
  let span = el.querySelector(':scope > span.t');
  if (!span) { span = h('span', { class: 't' }); el.replaceChildren(...[...el.childNodes].filter((n) => n.nodeType === 1 && !n.matches('span.t')), span); }
  span.textContent = s;
}

function svg(tag, props, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  setProps(el, props);
  el.append(...children.filter(Boolean));
  return el;
}

const ICONS = {
  chev: ['0 0 24 24', ['path', { d: 'M9 6l6 6-6 6' }]],
  up: ['0 0 10 10', ['path', { d: 'M5 1.2l4.2 7.3H.8z', fill: 'currentColor' }]],
  tri: ['0 0 12 11', ['path', { d: 'M6 .6l5.6 9.9H.4z', fill: 'currentColor' }]],
  x: ['0 0 24 24', ['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  warn: ['0 0 24 24', ['path', { d: 'M12 3.5l9.5 16.5h-19z' }], ['path', { d: 'M12 10v4.5M12 17.2v.3' }]],
  copy: ['0 0 24 24', ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }], ['path', { d: 'M15 9V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H9' }]],
  check: ['0 0 24 24', ['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  trash: ['0 0 24 24', ['path', { d: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3' }]],
};

function icon(name, cls) {
  const [viewBox, ...parts] = ICONS[name];
  return svg('svg', { viewBox, class: cls, 'aria-hidden': 'true' }, ...parts.map(([tag, attrs]) => svg(tag, attrs)));
}

// ---- Language ----

function storedLang() {
  try {
    const l = localStorage.getItem(LANG_STORAGE);
    if (LANGS.includes(l)) return l;
  } catch { /* storage blocked: use the default */ }
  return 'zh';
}

// Function-valued vars are evaluated at translation time, so a message follows a language switch.
const t = (key, vars) =>
  translate(lang, key, vars && Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === 'function' ? v() : v])));

// Text set with tx() is translated again by applyI18n(); plain() marks text that stays as it is.
const i18nVars = new WeakMap();
function tx(el, key, vars) {
  el.dataset.i18n = key;
  if (vars) i18nVars.set(el, vars);
  else i18nVars.delete(el);
  setText(el, t(key, vars));
  return el;
}

function plain(el, text) {
  delete el.dataset.i18n;
  i18nVars.delete(el);
  el.textContent = text;
  return el;
}

function applyI18n() {
  document.documentElement.lang = HTML_LANG[lang];
  document.title = t('docTitle');
  for (const el of document.querySelectorAll('[data-i18n]')) setText(el, t(el.dataset.i18n, i18nVars.get(el)));
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of document.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
}

function setLang(l) {
  if (!LANGS.includes(l) || l === lang) return;
  lang = l;
  try {
    localStorage.setItem(LANG_STORAGE, l);
  } catch { /* storage blocked: the choice lasts for this page only */ }
  applyI18n();
  if (sel) buildDrawer({ keepScroll: true, confirm: drawerParts?.confirm });
  if (document.body.classList.contains('signed-in')) renderBoard();
  if ($('dlg-settings').open) fillSettings();
}

// ---- Words and numbers ----

const n = fmt.num;
const nameOf = (p) => p.description || t('untitled');
const nameSpan = (cls, p) => h('span', { class: p.description ? cls : `${cls} untitled` }, nameOf(p));

function upText(seconds) {
  const { h: hours, m, s } = uptimeParts(seconds);
  return hours ? t('upHM', { h: hours, m }) : m ? t('upM', { m }) : t('upS', { s });
}

// Uptime for the list: digits in the readout face, units small.
function upCell(seconds) {
  const { h: hours, m, s } = uptimeParts(seconds);
  const d = (v) => h('span', { class: 'num' }, String(v));
  const u = (k) => h('small', {}, t(k));
  return hours ? [d(hours), u('unitH'), d(m), u('unitM')] : m ? [d(m), u('unitM')] : [d(s), u('unitS')];
}

// Text for an ApiError or a failed stats state: what sls said, or the page's own words for it.
function errText(e) {
  if (e?.message && !e.code) return e.message;
  return t(`err_${e?.code ?? 'http'}`, { status: e?.status });
}

const statsErrText = (s) => s.message ?? (s.kind === 'unknown' ? t('statsUnknown') : errText(s));

// ---- Messages ----

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 3200);
}

function announce(message) {
  const el = $('announce');
  el.textContent = '';
  setTimeout(() => (el.textContent = message), 30);
}

// ---- Server status in the header ----

function setServer(health) {
  // health: the /health answer, or null when the server did not answer
  server = health?.status === 'ok'
    ? { state: 'ok', text: `${health.service ?? 'sls'} ${health.version ?? ''}`.trim() }
    : { state: 'down' };
  renderServer();
}

function renderServer() {
  $('srv').dataset.state = server.state;
  tx($('srv-text'), { ok: 'srvOk', down: 'srvDown', wait: 'srvWait' }[server.state]);
  const ver = $('srv-ver');
  if (server.state !== 'ok') plain(ver, '');
  else if (demo) tx(ver, 'demoData');
  else plain(ver, server.text);
}

async function checkHealth() {
  try {
    setServer(await (api ?? createApi(cfg.apiBase, '')).health());
    return true;
  } catch {
    setServer(null);
    return false;
  }
}

// ---- Views before the board: sign-in, connecting, API not reachable ----

function demoHref(on) {
  const url = new URL(location.href);
  if (on) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  return url.href;
}

function setSignedIn(on) {
  document.body.classList.toggle('signed-in', on);
}

function showView(node) {
  $('board').hidden = true;
  $('view').hidden = false;
  $('view').replaceChildren(node);
}

function showBoard() {
  $('view').hidden = true;
  $('view').replaceChildren();
  $('board').hidden = false;
}

const showConnecting = () => showView(tx(h('p', { class: 'wait' }), 'connecting', { url: cfg.apiBase }));

function storedKey() {
  try {
    return localStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
}

function forgetKey() {
  try {
    localStorage.removeItem(KEY_STORAGE);
  } catch { /* nothing stored */ }
  api = null;
}

function showSignIn(errorKey = null, errorVars = null) {
  stopPolling();
  setSignedIn(false);
  closeDrawer({ restore: false });
  const key = h('input', { id: 'api-key', type: 'password', name: 'api-key', autocomplete: 'current-password', spellcheck: 'false', required: true });
  const submit = tx(h('button', { class: 'btn btn-primary', type: 'submit' }), 'signIn');
  const error = h('p', { class: 'form-error', role: 'alert' });
  if (errorKey) tx(error, errorKey, errorVars);
  const reach = h('div');
  const form = h('form', { class: 'sheet', id: 'sign-in', novalidate: true },
    tx(h('h2'), 'signInTitle'),
    h('div', { class: 'field' },
      tx(h('label', { for: 'api-key' }), 'keyLabel'),
      key,
      tx(h('p', { class: 'help' }), 'keyHint')),
    error,
    h('div', { class: 'acts' }, submit),
    reach);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!key.value.trim()) return key.focus();
    submit.disabled = true;
    signIn(key.value.trim(), false);
  });
  showView(form);
  key.focus();
  checkHealth().then((ok) => {
    if (!ok && form.isConnected) reach.replaceChildren(unreachableNote());
  });
}

const unreachableNote = () =>
  h('div', { class: 'note' },
    tx(h('p'), 'noAnswer', { url: cfg.apiBase }),
    h('div', { class: 'acts' },
      tx(h('a', { class: 'btn', href: demoHref(true) }), 'demoLink'),
      tx(h('button', { class: 'btn', type: 'button', onclick: openSettings }), 'settings')));

function showUnreachable(error, retry) {
  stopPolling();
  setSignedIn(false);
  closeDrawer({ restore: false });
  setServer(null);
  showView(h('section', { class: 'sheet', id: 'unreachable' },
    tx(h('h2'), 'unreachTitle'),
    tx(h('p'), 'unreachText', { url: cfg.apiBase, msg: () => errText(error) }),
    tx(h('p', { class: 'help' }), 'unreachHint'),
    h('div', { class: 'acts' },
      tx(h('button', { class: 'btn btn-primary', type: 'button', onclick: retry }), 'retry'),
      tx(h('a', { class: 'btn', href: demoHref(true) }), 'demoLink'),
      tx(h('button', { class: 'btn', type: 'button', onclick: openSettings }), 'settings'))));
}

async function signIn(key, stored) {
  const client = createApi(cfg.apiBase, key);
  let list;
  try {
    list = await client.list();
  } catch (e) {
    if (e.status === 401) {
      forgetKey();
      return showSignIn(stored ? 'errExpired' : 'errRejected');
    }
    if (e.status === 0) return showUnreachable(e, () => { showConnecting(); signIn(key, stored); });
    return showSignIn('errSignIn', { msg: () => errText(e) });
  }
  try {
    localStorage.setItem(KEY_STORAGE, key);
  } catch { /* storage blocked: signed in for this page only */ }
  api = client;
  setPairs(list);
  showPairs();
}

function apiFailed(e) {
  if (e.status === 401) {
    forgetKey();
    return showSignIn('errExpired');
  }
  if (e.status === 0) return showUnreachable(e, () => { showConnecting(); resume(); });
  toast(e.status === 429 ? t('rateApi') : errText(e));
}

async function resume() {
  if (await reloadPairs()) showPairs();
}

function logout() {
  if (demo) return location.assign(demoHref(false));
  forgetKey();
  showSignIn();
  toast(t('loggedOut'));
}

// ---- Pairs and stats ----

async function reloadPairs() {
  const client = api;
  if (!client) return false;
  let list;
  try {
    list = await client.list();
  } catch (e) {
    if (client === api) apiFailed(e);
    return false;
  }
  if (client !== api) return false;
  setPairs(list);
  if (document.body.classList.contains('signed-in')) renderBoard();
  return true;
}

function setPairs(list) {
  pairs = list;
  for (const player of [...live.keys()]) if (!pairs.some((p) => p.player === player)) live.delete(player);
  if (sel && !pairs.some((p) => p.player === sel)) closeDrawer({ restore: false });
}

function showPairs() {
  setSignedIn(true);
  showBoard();
  renderBoard();
  startPolling();
}

// One poll: /health plus /stats/<player> for every pair. The page keeps the bitrate of the last
// two minutes per pair for the sparkline, and compares dropped packets with the previous poll.
let polling = false;
let pollTimer = 0;
let inFlight = false;
let again = false;
let pausedUntil = 0;

function startPolling() {
  polling = true;
  tick();
}

function stopPolling() {
  polling = false;
  clearTimeout(pollTimer);
}

async function tick() {
  clearTimeout(pollTimer);
  const client = api;
  if (!polling || !client || document.hidden) return; // visibilitychange starts it again
  if (inFlight) {
    again = true;
    return;
  }
  const wait = pausedUntil - Date.now();
  if (wait > 0) {
    pollTimer = setTimeout(tick, wait);
    return;
  }
  inFlight = true;
  const list = pairs;
  const [health, ...states] = await Promise.all([
    client.health().catch(() => null),
    ...list.map((p) => client.stats(p.player)),
  ]);
  inFlight = false;
  if (!polling || client !== api) return;
  setServer(health);
  const now = Date.now();
  let limited = false;
  let answered = false;
  list.forEach((p, i) => {
    const s = states[i];
    if (s.kind === 'limited') limited = true;
    else if (s.kind === 'error' && s.status === 0) return; // no answer: keep the last numbers
    else {
      answered = true;
      record(p.player, s, now);
    }
  });
  if (limited) {
    if (now >= pausedUntil) toast(t('rateStats'));
    pausedUntil = now + RATE_LIMIT_PAUSE_MS;
  }
  // "Updated at" means the numbers on screen are fresh: stats answers count; /health alone only when
  // there are no pairs to ask about.
  if (answered || (health && !list.length)) lastUpdate = new Date(now);
  renderBoard();
  if (again) {
    again = false;
    tick();
    return;
  }
  pollTimer = setTimeout(tick, Math.max(POLL_MS, Math.ceil((pairs.length * 60000) / STATS_PER_MINUTE)));
}

function record(player, s, now) {
  if (!pairs.some((p) => p.player === player)) return;
  const prev = live.get(player);
  const warn = assess(prev?.last ?? null, s);
  const hist = s.kind !== 'live' ? [] : s.pub.bitrate == null ? prev?.hist ?? [] : pushSample(prev?.hist ?? [], now, s.pub.bitrate);
  const warnSince = warn.warn ? (prev?.warn.warn ? prev.warnSince : now) : null;
  live.set(player, { last: s, warn, hist, warnSince });
}

async function refresh() {
  for (const b of document.querySelectorAll('.act-refresh')) {
    b.classList.remove('spin');
    void b.offsetWidth; // restart the animation
    b.classList.add('spin');
  }
  if (await reloadPairs()) await tick();
  if (lastUpdate) announce(t('updated', { t: fmt.clock(lastUpdate) }));
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) tick();
});

// ---- Board: the wall of live pairs and the list of all pairs ----

const tiles = new Map(); // player ID -> tile button
const rows = new Map(); // player ID -> list item
let emptyWall = null;
let emptyList = null;
const entry = (player) => live.get(player) ?? NO_STATS;
const isLive = (e) => e.last?.kind === 'live';

function rowState(e) {
  const k = e.last?.kind;
  return k === 'live' ? 'live' : k === 'offline' ? 'offline' : k == null ? 'checking' : 'noStats';
}

function renderBoard() {
  renderWall();
  renderList();
  tx($('count'), 'count', { n: pairs.length });
  if (lastUpdate) tx($('updated'), 'updated', { t: fmt.clock(lastUpdate) });
  if (sel) updateDrawer();
}

// Replace the children only when the set or order changed, so a focused tile or row keeps focus.
function syncChildren(parent, nodes) {
  const cur = parent.children;
  if (cur.length === nodes.length && nodes.every((node, i) => cur[i] === node)) return;
  const focused = document.activeElement;
  parent.replaceChildren(...nodes);
  if (focused && focused !== document.activeElement && focused.isConnected) focused.focus({ preventScroll: true });
}

function renderWall() {
  const shown = pairs.filter((p) => isLive(entry(p.player)));
  const nodes = shown.map((p) => {
    let tile = tiles.get(p.player);
    if (!tile) {
      tile = h('button', { type: 'button', class: 'tile tile-live', 'aria-controls': 'drawer', 'data-kind': 'tile' });
      tile.dataset.player = p.player;
      tiles.set(p.player, tile);
    }
    fillTile(tile, p, entry(p.player));
    return tile;
  });
  for (const player of [...tiles.keys()]) if (!shown.some((p) => p.player === player)) tiles.delete(player);
  if (!nodes.length && lastUpdate) nodes.push(tx((emptyWall ??= h('p', { class: 'empty' })), 'emptyLive'));
  syncChildren($('wall'), nodes);
}

function fillTile(tile, p, e) {
  const { pub } = e.last;
  const w = e.warn;
  const on = sel === p.player;
  const blink = e.warnSince != null && Date.now() - e.warnSince < 1500; // only when the warning starts
  tile.classList.toggle('is-warn', w.warn);
  tile.classList.toggle('is-selected', on);
  tile.setAttribute('aria-expanded', String(on));
  tile.setAttribute('aria-label', pairLabel(p, e, false));
  tile.replaceChildren(
    h('span', { class: 'screen' },
      h('span', { class: 'osd-top' },
        h('span', { class: 'health' },
          w.warn ? icon('tri', blink ? 'tri blink' : 'tri') : h('span', { class: 'lamp lamp-ok' }),
          h('span', { class: 'health-text' }, t(w.warn ? 'unstable' : 'stable'))),
        pub.uptime != null ? h('span', { class: 'up' }, h('span', { class: 'k' }, t('uptimeK')), h('span', { class: 'num' }, upText(pub.uptime))) : null),
      h('span', { class: 'mid' },
        h('span', { class: 'readout' }, h('span', { class: 'big num' }, n(pub.bitrate)), h('span', { class: 'unit' }, 'kb/s')),
        sparkline(e.hist)),
      h('span', { class: 'osd-bottom' },
        pub.rtt != null ? metric('rtt', `${n(pub.rtt)} ms`, w.rtt) : null,
        pub.dropped != null ? metric('drop', n(pub.dropped), w.drop) : null)),
    h('span', { class: 'umd' },
      h('span', { class: 'tally' }, t('live')),
      nameSpan('name', p),
      h('span', { class: 'hint' }, h('span', { class: 'hint-text' }, t('openHint')), icon('chev'))));
}

const metric = (k, v, over) =>
  h('span', { class: over ? 'm over' : 'm' }, h('span', { class: 'k' }, t(k)), h('span', { class: 'v num' }, v), over ? icon('up') : null);

function sparkline(hist) {
  const pts = sparkPoints(hist, { width: 100, height: 40 });
  const dot = h('span', { class: 'spark-dot' });
  if (pts.length) dot.style.top = `${((pts[pts.length - 1][1] / 40) * 100).toFixed(1)}%`;
  else dot.hidden = true;
  return h('span', { class: 'spark', 'aria-hidden': 'true' },
    svg('svg', { viewBox: '0 0 100 40', preserveAspectRatio: 'none' },
      svg('line', { class: 'base', x1: 0, x2: 100, y1: 40, y2: 40 }),
      pts.length > 1 ? svg('polyline', { points: pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ') }) : null),
    dot);
}

// Accessible name of a tile or row: the numbers it shows, then what activating it does.
function pairLabel(p, e, withUptime) {
  const st = rowState(e);
  const parts = [nameOf(p), t(st)];
  if (st === 'live') {
    const { pub } = e.last;
    parts.push(t(e.warn.warn ? 'unstable' : 'stable'));
    if (pub.bitrate != null) parts.push(t('aBr', { v: n(pub.bitrate) }));
    if (pub.rtt != null) parts.push(t('aRtt', { v: n(pub.rtt) }));
    if (pub.dropped != null) parts.push(t('aDrop', { v: n(pub.dropped) }));
    if (withUptime && pub.uptime != null) parts.push(t('aUp', { v: upText(pub.uptime) }));
  }
  return parts.join(t('sep')) + t('end') + t('aOpen');
}

function renderList() {
  const nodes = pairs.map((p) => {
    let li = rows.get(p.player);
    if (!li) {
      const button = h('button', { type: 'button', class: 'row', 'aria-controls': 'drawer', 'data-kind': 'row' });
      button.dataset.player = p.player;
      li = h('li', {}, button);
      rows.set(p.player, li);
    }
    fillRow(li.firstChild, p, entry(p.player));
    return li;
  });
  for (const player of [...rows.keys()]) if (!pairs.some((p) => p.player === player)) rows.delete(player);
  if (!nodes.length) nodes.push(tx((emptyList ??= h('li', { class: 'empty' })), 'emptyList'));
  syncChildren($('list'), nodes);
}

function fillRow(button, p, e) {
  const st = rowState(e);
  const on = sel === p.player;
  button.className = `row${st === 'live' ? '' : ' is-off'}${on ? ' is-selected' : ''}`;
  button.setAttribute('aria-expanded', String(on));
  button.setAttribute('aria-label', pairLabel(p, e, true));
  button.replaceChildren(
    h('span', { class: st === 'live' ? 'lmp' : 'lmp is-off', 'aria-hidden': 'true' }),
    h('span', { class: 'r-state' }, t(st)),
    nameSpan('r-name', p),
    ...(st === 'live' ? liveCells(e) : ['c-br', 'c-rtt', 'c-drop', 'c-up'].map((c) => h('span', { class: `c-n ${c}` }))),
    icon('chev', 'r-chev'));
}

function liveCells({ last: { pub }, warn: w }) {
  const cell = (cls, v, parts, cap, over = false) =>
    v == null
      ? h('span', { class: `c-n ${cls}` })
      : h('span', { class: `c-n ${cls}${over ? ' over' : ''}` },
        h('span', { class: 'v' }, parts, over ? icon('up') : null),
        h('span', { class: 'cap' }, t(cap)));
  const num = (v) => h('span', { class: 'num' }, n(v));
  const unit = (u) => h('span', { class: 'u' }, u);
  return [
    cell('c-br', pub.bitrate, [num(pub.bitrate), unit('kb/s')], 'bitrate'),
    cell('c-rtt', pub.rtt, [num(pub.rtt), unit('ms')], 'rtt', w.rtt),
    cell('c-drop', pub.dropped, [num(pub.dropped)], 'drop', w.drop),
    cell('c-up', pub.uptime, pub.uptime == null ? [] : upCell(pub.uptime), 'uptime'),
  ];
}

// ---- Drawer ----

function openDrawer(player, trigger = null) {
  if (!pairs.some((p) => p.player === player)) return;
  const wasOpen = drawer.classList.contains('open');
  sel = player;
  if (trigger) lastTrigger = { kind: trigger.dataset.kind, player };
  buildDrawer();
  drawer.scrollTop = 0;
  markSelection();
  drawer.inert = false;
  drawer.classList.add('open');
  document.body.classList.add('drawer-open');
  syncModal();
  setTimeout(() => $('drawer-title')?.focus({ preventScroll: true }), wasOpen ? 0 : 60);
}

function closeDrawer({ restore = true } = {}) {
  if (!drawer.classList.contains('open')) return;
  sel = null;
  drawerParts = null;
  drawer.classList.remove('open');
  drawer.inert = true;
  drawer.removeAttribute('aria-modal');
  document.body.classList.remove('drawer-open');
  setModal(false);
  markSelection();
  if (restore) triggerElement()?.focus();
}

function triggerElement() {
  if (!lastTrigger) return null;
  const { kind, player } = lastTrigger;
  const tile = tiles.get(player);
  if (kind === 'tile' && tile?.isConnected) return tile;
  return rows.get(player)?.firstChild ?? null;
}

// The phone bottom sheet is modal: scrim, everything behind it inert, Tab kept inside.
function syncModal() {
  const modal = !mqDesk.matches;
  drawer.setAttribute('aria-modal', String(modal));
  setModal(modal);
}

function setModal(modal) {
  for (const el of [$('rack'), $('stage'), $('dock')]) el.inert = modal;
  document.body.style.overflow = modal ? 'hidden' : '';
  if (modal) {
    scrim.hidden = false;
    requestAnimationFrame(() => scrim.classList.add('show'));
  } else {
    scrim.classList.remove('show');
    scrim.hidden = true;
  }
}

function markSelection() {
  const mark = (el, on) => {
    el.classList.toggle('is-selected', on);
    el.setAttribute('aria-expanded', String(on));
  };
  for (const [player, tile] of tiles) mark(tile, player === sel);
  for (const [player, li] of rows) mark(li.firstChild, player === sel);
}

function buildDrawer({ keepScroll = false, confirm = false } = {}) {
  const p = pairs.find((x) => x.player === sel);
  if (!p) return;
  const scroll = drawer.scrollTop;
  drawerParts = { sub: h('p', { class: 'd-sub' }), readout: h('div'), danger: h('div', { class: 'danger-zone' }), confirm: false };
  drawerBody.replaceChildren(
    h('div', { class: 'd-head' },
      h('h2', { id: 'drawer-title', tabindex: '-1' }, nameSpan('d-name', p)),
      h('button', { type: 'button', class: 'btn icon-btn d-close', 'data-close': '', 'aria-label': t('close') }, icon('x')),
      drawerParts.sub),
    drawerParts.readout,
    h('section', { class: 'conn', 'aria-labelledby': 'conn-title' },
      h('h3', { class: 'vh', id: 'conn-title' }, t('connTitle')),
      pairUrls(cfg, p).map(urlRow)),
    drawerParts.danger);
  if (confirm) showDeleteConfirm(false);
  else showDeleteButton(false);
  updateDrawer();
  if (keepScroll) drawer.scrollTop = scroll;
}

// The parts that change with every poll; the URLs and the delete controls stay as they are.
function updateDrawer() {
  const p = pairs.find((x) => x.player === sel);
  if (!p || !drawerParts) return;
  const e = entry(p.player);
  const st = rowState(e);
  const up = e.last?.pub?.uptime;
  const note = st === 'live' ? (up != null ? t('subLive', { u: upText(up) }) : '')
    : st === 'offline' ? t('subOff')
      : st === 'checking' ? t('subCheck')
        : t('subErr', { msg: statsErrText(e.last) });
  drawerParts.sub.replaceChildren(...[h('span', { class: st === 'live' ? 'tally' : 'tally is-off' }, t(st)), note ? h('span', {}, note) : null].filter(Boolean));
  drawerParts.readout.replaceChildren(...(st === 'live' ? [readoutPanel(e)] : []));
}

// Up to six numbers; a field sls did not send is left out.
function readoutPanel({ last: { pub }, warn: w }) {
  const cells = [
    ['bitrate', pub.bitrate, 'kb/s'],
    ['rtt', pub.rtt, 'ms', w.rtt],
    ['drop', pub.dropped, null, w.drop],
    ['uptime', pub.uptime],
    ['latency', pub.latency, 'ms'],
    ['buffer', pub.buffer, 'ms'],
  ].filter(([, v]) => v != null);
  return h('div', { class: w.warn ? 'readout-panel is-warn' : 'readout-panel', role: 'group', 'aria-label': t('readoutLabel') },
    h('dl', {}, cells.map(([k, v, unit, over]) =>
      h('div', { class: over ? 'over' : null, 'data-k': k },
        h('dt', {}, t(k)),
        h('dd', { class: 'num' }, k === 'uptime' ? upText(v) : n(v), unit ? h('small', {}, unit) : null, over ? icon('up') : null)))),
    w.warn ? h('p', { class: 'alarm' }, icon('warn'), h('span', {}, warnText(pub, w))) : null);
}

function warnText(pub, w) {
  if (w.rtt && w.drop) return t('warnBoth', { rtt: n(pub.rtt) });
  if (w.rtt) return t('warnRtt', { rtt: n(pub.rtt) });
  return t('warnDrop', { n: n(w.dropDelta) });
}

// One copyable URL. The visible text is the copied string, split so lines break before ?streamid=.
function urlRow(u) {
  const what = u.sub ? `${u.label} ${t(u.sub)}` : u.label;
  return h('div', { class: 'crow', 'data-row': u.key },
    h('span', { class: 'clabel' }, u.label, u.sub ? h('small', {}, t(u.sub)) : null),
    h('code', { class: 'url', id: `u-${u.key}` },
      h('span', { class: 'seg' }, u.base),
      h('span', { class: 'seg' }, h('span', { class: 'key' }, u.path), h('b', {}, u.id)),
      u.post ? h('span', { class: 'seg' }, u.post) : null),
    h('button', { type: 'button', class: 'btn copy', 'data-copy': u.url, 'data-target': `u-${u.key}`, 'data-what': what },
      icon('copy'), h('span', { class: 'copy-label' }, t('copy')), h('span', { class: 'vh' }, ` ${what} URL`)));
}

async function copyFrom(button) {
  const text = button.dataset.copy;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text); // exists only in secure contexts (HTTPS, localhost)
    ok = true;
  } catch {
    // Plain-HTTP pages have no Clipboard API; a selection copy still works there.
    const area = h('textarea', { readonly: true, 'aria-hidden': 'true' });
    Object.assign(area.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
    area.value = text;
    document.body.append(area);
    area.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    button.focus();
  }
  if (!ok) {
    const target = $(button.dataset.target);
    if (target) getSelection().selectAllChildren(target); // let the user press Ctrl+C
    toast(t('copyFail'));
    return;
  }
  for (const b of drawerBody.querySelectorAll('.copy[data-state="copied"]')) if (b !== button) resetCopy(b);
  button.dataset.state = 'copied';
  button.closest('.crow')?.classList.add('is-copied');
  button.querySelector('svg').replaceWith(icon('check'));
  button.querySelector('.copy-label').textContent = t('copied');
  announce(t('copiedWhat', { what: button.dataset.what }));
  clearTimeout(button.copyTimer);
  button.copyTimer = setTimeout(() => resetCopy(button), 2000);
}

function resetCopy(button) {
  clearTimeout(button.copyTimer);
  if (button.dataset.state !== 'copied') return;
  button.dataset.state = '';
  button.closest('.crow')?.classList.remove('is-copied');
  button.querySelector('svg').replaceWith(icon('copy'));
  button.querySelector('.copy-label').textContent = t('copy');
}

function showDeleteButton(focus = true) {
  const button = h('button', { type: 'button', class: 'btn btn-danger', 'data-del': '' }, icon('trash'), h('span', {}, t('del')));
  drawerParts.danger.replaceChildren(button);
  drawerParts.confirm = false;
  if (focus) button.focus();
}

function showDeleteConfirm(focus = true) {
  const p = pairs.find((x) => x.player === sel);
  const cancel = h('button', { type: 'button', class: 'btn', 'data-del-cancel': '' }, t('cancel'));
  drawerParts.danger.replaceChildren(
    h('div', { class: 'confirm', role: 'group', 'aria-labelledby': 'del-q' },
      h('p', { id: 'del-q' }, t('delQ', { name: nameOf(p) })),
      h('p', { class: 'form-error', id: 'del-error', role: 'alert' }),
      h('div', { class: 'acts' },
        cancel,
        h('button', { type: 'button', class: 'btn btn-danger-solid', 'data-del-yes': '' }, t('delConfirm')))));
  drawerParts.confirm = true;
  if (focus) {
    cancel.focus();
    drawerParts.danger.scrollIntoView({ block: 'nearest' });
  }
}

async function deletePair(button) {
  const p = pairs.find((x) => x.player === sel);
  if (!p) return;
  button.disabled = true;
  try {
    await api.remove(p.player);
  } catch (e) {
    button.disabled = false;
    if (e.status === 401 || e.status === 0) return apiFailed(e);
    plain($('del-error'), e.status === 429 ? t('rateApi') : errText(e));
    return;
  }
  live.delete(p.player);
  lastTrigger = null;
  closeDrawer({ restore: false });
  await reloadPairs();
  (document.querySelector('#list .row') ?? visibleButton('.act-new'))?.focus();
  toast(t('deleted', { name: nameOf(p) }));
}

const visibleButton = (selector) => [...document.querySelectorAll(selector)].find((b) => b.offsetParent !== null);

drawer.addEventListener('click', (e) => {
  const copyButton = e.target.closest('[data-copy]');
  if (copyButton) return void copyFrom(copyButton);
  if (e.target.closest('[data-close]')) return closeDrawer();
  if (e.target.closest('[data-del]')) return showDeleteConfirm();
  if (e.target.closest('[data-del-cancel]')) return showDeleteButton();
  const yes = e.target.closest('[data-del-yes]');
  if (yes) deletePair(yes);
});

scrim.addEventListener('click', () => closeDrawer());

document.addEventListener('keydown', (e) => {
  if (!drawer.classList.contains('open') || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeDrawer();
  } else if (e.key === 'Tab' && !mqDesk.matches) {
    const items = [...drawer.querySelectorAll('button, [href], input, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.offsetParent !== null && !el.disabled);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

mqDesk.addEventListener('change', () => {
  if (drawer.classList.contains('open')) syncModal();
});

// ---- New pair ----

function openNew() {
  $('form-new').reset();
  plain($('new-error'), '');
  $('new-submit').disabled = false;
  $('dlg-new').showModal();
}

$('new-cancel').addEventListener('click', () => $('dlg-new').close());

$('form-new').addEventListener('submit', async (e) => {
  e.preventDefault();
  const submit = $('new-submit');
  const error = $('new-error');
  const description = $('new-desc').value.trim();
  const pair = { publisher: newStreamId('live'), player: newStreamId('play'), description };
  submit.disabled = true;
  plain(error, '');
  try {
    await api.create(pair);
  } catch (err) {
    submit.disabled = false;
    if (err.status === 401 || err.status === 0) {
      $('dlg-new').close();
      return apiFailed(err);
    }
    plain(error, err.status === 429 ? t('rateApi') : errText(err));
    return;
  }
  $('dlg-new').close();
  if (!(await reloadPairs())) return;
  openDrawer(pair.player, rows.get(pair.player)?.firstChild ?? null);
  toast(t('created', { name: description || t('untitled') }));
  tick();
});

// ---- Settings: the values in use, read from config.js ----

function apiPort() {
  try {
    const u = new URL(cfg.apiBase);
    return u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    return '–';
  }
}

function fillSettings() {
  plain($('set-api'), cfg.apiBase);
  tx($('set-api-src'), cfg.apiSource.key, cfg.apiSource.vars);
  plain($('set-host'), cfg.srtHost);
  tx($('set-host-src'), cfg.srtHostSource.key, cfg.srtHostSource.vars);
  const port = (id, v) => (v == null ? tx($(id), 'off') : plain($(id), String(v)));
  port('set-srtla', cfg.srtlaPort);
  port('set-srt-pub', cfg.srtSenderPort);
  port('set-srt-play', cfg.srtPlayerPort);
  plain($('set-http'), apiPort());
  port('set-oldui', cfg.legacyUiPort);
  // on narrow phones the header has no room for the Old UI link; Settings carries it at every width
  const oldUi = legacyUiUrl(cfg, location);
  $('set-oldui-field').hidden = !oldUi;
  if (oldUi) $('set-oldui-link').href = oldUi;
  const warnings = [...cfg.warnings, ...(rawConfig ? [] : [{ key: 'noConfig' }])];
  $('set-warnings').hidden = !warnings.length;
  $('set-warnings').replaceChildren(...warnings.map((w) =>
    tx(h('li'), w.key, { ...w.vars, fallback: () => w.vars?.fallback ?? t('off') })));
}

function openSettings() {
  fillSettings();
  plain($('set-test-result'), '');
  $('dlg-settings').showModal();
}

$('set-close').addEventListener('click', () => $('dlg-settings').close());

$('set-test').addEventListener('click', async () => {
  const result = $('set-test-result');
  tx(result, 'testing');
  try {
    const r = await (demo ? api : createApi(cfg.apiBase, '')).health(); // demo mode sends nothing to sls
    tx(result, 'testOk', { svc: r.service, ver: r.version, url: cfg.apiBase });
    setServer(r);
  } catch (e) {
    tx(result, 'testFail', { msg: () => errText(e) });
  }
});

// ---- Header actions ----

document.addEventListener('click', (e) => {
  const opener = e.target.closest('[data-kind]');
  if (opener) {
    const { player } = opener.dataset;
    if (sel === player && mqDesk.matches) closeDrawer();
    else openDrawer(player, opener);
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'refresh') refresh();
  else if (act === 'new') openNew();
  else if (act === 'settings') openSettings();
  else if (act === 'logout') logout();
  const langButton = e.target.closest('[data-lang]');
  if (langButton) {
    setLang(langButton.dataset.lang);
    // on a phone the pressed button hides; keep focus on the one that is left
    if (document.activeElement === langButton && !langButton.offsetParent) langButton.parentElement.querySelector('[aria-pressed="false"]')?.focus();
  }
});

// ---- Start ----

async function enterDemo() {
  api = createDemoApi();
  setPairs(await api.list());
  showPairs();
}

function start() {
  const oldUi = legacyUiUrl(cfg, location);
  if (oldUi) {
    $('old-ui').href = oldUi;
    $('old-ui').hidden = false;
  }
  if (demo) {
    $('banner').hidden = false;
    $('exit-demo').href = demoHref(false);
    $('logout-label').dataset.i18n = 'exitDemo';
    $('btn-logout').dataset.i18nAria = 'exitDemo';
  }
  applyI18n();
  renderServer();
  if (demo) enterDemo();
  else {
    const key = storedKey();
    if (key) {
      showConnecting();
      signIn(key, true);
    } else showSignIn();
  }
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-anim')));
}

start();
