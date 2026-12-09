// UI: sign-in, stream pair list with live stats, create/delete, settings panel.
// Every node is built with createElement/textContent; server strings never reach innerHTML.
import { resolveConfig, pairLinks, newStreamId, pairProblem, fmt } from './lib.js';
import { createApi } from './api.js';
import { createDemoApi } from './demo.js';

const KEY_STORAGE = 'sls-ui.api-key';
const POLL_MS = 2000;
const STATS_PER_MINUTE = 240; // sls allows 300 stats requests per minute per client IP
const RATE_LIMIT_PAUSE_MS = 15000;

const rawConfig = window.SLS_UI_CONFIG;
const cfg = resolveConfig(rawConfig ?? {}, location);
const demo = new URLSearchParams(location.search).get('demo') === '1';
const $ = (id) => document.getElementById(id);
const main = $('main');

let api = null;
let pairs = [];
let createSlot = null;
const cards = new Map(); // player ID -> { root, badge, body }

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);

function demoHref(on) {
  const url = new URL(location.href);
  if (on) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  return url.href;
}

let statusTimer = 0;
function notify(message, kind = 'info') {
  const el = $('status');
  el.textContent = message;
  el.className = `status ${kind}`;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (el.textContent = ''), 6000);
}

function setSignedIn(on) {
  $('btn-refresh').hidden = !on;
  $('btn-logout').hidden = !on;
}

// ---- Sign-in and connection problems ----

function showSignIn(message = '') {
  stopPolling();
  setSignedIn(false);
  const key = h('input', { type: 'password', name: 'api-key', autocomplete: 'current-password', spellcheck: 'false', required: true });
  const submit = h('button', { class: 'primary', type: 'submit' }, 'Sign in');
  const reach = h('div');
  const onsubmit = (e) => {
    e.preventDefault();
    submit.disabled = true;
    signIn(key.value.trim());
  };
  main.replaceChildren(
    h('form', { class: 'card narrow', id: 'sign-in', onsubmit },
      h('h2', {}, 'Sign in'),
      field('API key', key),
      h('p', { class: 'hint' }, 'sls prints the admin key once, in its first-start log ("Generated default admin API key: …"). This browser keeps it in localStorage until you log out.'),
      h('p', { class: 'error', role: 'alert' }, message),
      submit,
      reach));
  key.focus();
  createApi(cfg.apiBase, '').health().catch((e) => {
    if (e.status === 0) reach.replaceChildren(unreachableNote());
  });
}

const unreachableNote = () =>
  h('p', { class: 'note' }, 'No answer from the API at ', h('code', {}, cfg.apiBase), '. ',
    h('a', { href: demoHref(true) }, 'Preview with demo data'), ' or check Settings.');

function showUnreachable(error, retry) {
  stopPolling();
  setSignedIn(false);
  main.replaceChildren(
    h('section', { class: 'card narrow', id: 'unreachable' },
      h('h2', {}, 'API not reachable'),
      h('p', {}, 'No answer from the sls API at ', h('code', {}, cfg.apiBase), ` (${error.message}).`),
      h('p', { class: 'hint' }, 'The server may be down or the address wrong (see Settings). Browsers also block an HTTPS page from calling a plain-HTTP API.'),
      h('div', { class: 'row' },
        h('button', { class: 'primary', type: 'button', onclick: retry }, 'Retry'),
        h('a', { class: 'button', href: demoHref(true) }, 'Preview with demo data'),
        h('button', { type: 'button', onclick: () => toggleSettings(true) }, 'Settings'))));
}

async function signIn(key) {
  const client = createApi(cfg.apiBase, key);
  try {
    pairs = await client.list();
  } catch (e) {
    if (e.status === 401) {
      localStorage.removeItem(KEY_STORAGE);
      return showSignIn('The server rejected this API key.');
    }
    if (e.status === 0) return showUnreachable(e, () => signIn(key));
    return showSignIn(`Sign-in failed: ${e.message}`);
  }
  localStorage.setItem(KEY_STORAGE, key);
  api = client;
  showPairs();
  client.health().then((r) => ($('version').textContent = `${r.service} ${r.version}`), () => {});
}

function apiFailed(e) {
  if (e.status === 401) {
    localStorage.removeItem(KEY_STORAGE);
    return showSignIn('The server no longer accepts the stored API key. Sign in again.');
  }
  if (e.status === 0) return showUnreachable(e, () => reloadPairs());
  notify(e.status === 429 ? 'sls rate limit reached (30 API requests per minute). Wait a moment, then retry.' : e.message, 'error');
}

// ---- Pair list ----

async function reloadPairs(note) {
  try {
    pairs = await api.list();
  } catch (e) {
    return apiFailed(e);
  }
  showPairs();
  if (note) notify(note);
}

function showPairs() {
  stopPolling();
  setSignedIn(true);
  cards.clear();
  createSlot = h('div');
  main.replaceChildren(
    h('div', { class: 'list-head' },
      h('h2', {}, 'Stream pairs ', h('span', { class: 'count' }, String(pairs.length))),
      h('button', { class: 'primary', type: 'button', onclick: openCreate }, 'New pair')),
    createSlot,
    pairs.length
      ? h('div', { class: 'pairs' }, pairs.map(pairCard))
      : h('p', { class: 'hint' }, 'No stream pairs yet. Create one to get publish and play URLs.'));
  if (!pairs.length) openCreate();
  startPolling();
}

function openCreate() {
  if (createSlot.firstChild) return createSlot.querySelector('input').focus();
  const description = h('input', { name: 'description', maxlength: '200', placeholder: 'e.g. Backpack, Moblin on the phone' });
  const publisher = h('input', { name: 'publisher', value: newStreamId('live'), spellcheck: 'false', autocomplete: 'off' });
  const player = h('input', { name: 'player', value: newStreamId('play'), spellcheck: 'false', autocomplete: 'off' });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary', type: 'submit' }, 'Create pair');
  const onsubmit = async (e) => {
    e.preventDefault();
    const pair = { publisher: publisher.value.trim(), player: player.value.trim(), description: description.value.trim() };
    error.textContent = pairProblem(pair) ?? '';
    if (error.textContent) return;
    submit.disabled = true;
    try {
      await api.create(pair);
    } catch (err) {
      submit.disabled = false;
      if (err.status === 401 || err.status === 0) return apiFailed(err);
      error.textContent = err.message;
      return;
    }
    await reloadPairs(`Created pair "${pair.description || pair.player}".`);
  };
  createSlot.replaceChildren(
    h('form', { class: 'card create', id: 'create', onsubmit },
      h('h2', {}, 'New stream pair'),
      field('Description (optional)', description),
      field('Publisher ID: the publish key for your encoder, keep it secret', publisher),
      field('Player ID: for playback and the stats URL', player),
      error,
      h('div', { class: 'row' },
        submit,
        h('button', { type: 'button', onclick: () => { publisher.value = newStreamId('live'); player.value = newStreamId('play'); } }, 'New random IDs'),
        h('button', { type: 'button', onclick: () => createSlot.replaceChildren() }, 'Cancel'))));
  description.focus();
}

function pairCard(pair) {
  const badge = h('span', { class: 'badge' }, 'Checking');
  const body = h('div', { class: 'stats' });
  const remove = h('button', { class: 'danger', type: 'button' }, 'Delete');
  let armed = 0;
  const disarm = () => {
    armed = 0;
    remove.textContent = 'Delete';
    remove.classList.remove('armed');
  };
  remove.addEventListener('click', async () => {
    if (!armed) {
      remove.textContent = 'Click again to delete';
      remove.classList.add('armed');
      armed = setTimeout(disarm, 4000);
      return;
    }
    clearTimeout(armed);
    remove.disabled = true;
    try {
      await api.remove(pair.player);
    } catch (e) {
      remove.disabled = false;
      disarm();
      return apiFailed(e);
    }
    await reloadPairs(`Deleted pair "${pair.description || pair.player}".`);
  });
  const links = pairLinks(cfg, pair).map(([label, value]) => {
    const code = h('code', {}, value);
    return h('div', { class: 'link' }, h('span', { class: 'label' }, label), code, copyButton(value, code, label));
  });
  const root = h('article', { class: 'pair' },
    h('header', {}, h('h3', { class: pair.description ? null : 'untitled' }, pair.description || 'Untitled pair'), badge),
    body,
    h('details', { class: 'links', open: true }, h('summary', {}, 'IDs and URLs'), links),
    h('footer', {}, remove));
  cards.set(pair.player, { root, badge, body });
  return root;
}

function copyButton(text, code, label) {
  const button = h('button', { class: 'copy', type: 'button', 'aria-label': `Copy ${label}` }, 'Copy');
  button.addEventListener('click', async () => {
    const ok = await copy(text);
    if (!ok) getSelection().selectAllChildren(code); // let the user press Ctrl+C
    button.textContent = ok ? 'Copied' : 'Press Ctrl+C';
    setTimeout(() => (button.textContent = 'Copy'), 1500);
  });
  return button;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text); // exists only in secure contexts (HTTPS, localhost)
    return true;
  } catch {
    // Plain-HTTP pages have no Clipboard API; selection-based copy still works there.
    const area = h('textarea', { class: 'offscreen', readonly: true });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

// ---- Live stats ----

function renderStats({ badge, body }, s) {
  const show = (kind, label, title = '') => {
    badge.className = `badge ${kind}`;
    badge.textContent = label;
    badge.title = title;
  };
  if (s.kind === 'limited') return show('warn', 'Rate limited', 'sls answered 429; polling pauses for 15 s');
  if (s.kind === 'offline') {
    show('off', 'Offline');
    return body.replaceChildren(h('p', { class: 'hint' }, 'No publisher connected.'));
  }
  if (s.kind !== 'live') {
    show('warn', s.kind === 'unknown' ? 'Unknown ID' : 'No stats', s.message);
    return body.replaceChildren(h('p', { class: 'hint' }, `Stats unavailable: ${s.message}`));
  }
  show('live', 'Live');
  const p = s.pub;
  const tiles = [
    ['Bitrate', fmt.kbps(p.bitrate)],
    ['Throughput', fmt.kbps(p.throughput)],
    ['RTT', fmt.ms(p.rtt)],
    ['Dropped pkts', fmt.count(p.dropped)],
    p.lost != null && ['Lost pkts', fmt.count(p.lost)],
    ['Uptime', fmt.duration(p.uptime)],
    ['Latency', fmt.ms(p.latency)],
    ['Buffer', fmt.ms(p.buffer)],
  ].filter(Boolean);
  body.replaceChildren(
    h('dl', { class: 'metrics' }, tiles.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
    p.peers ? peerTable(p.peers) : '');
}

function peerTable(peers) {
  const cell = (v) => h('td', {}, v);
  return h('div', { class: 'peers' },
    h('h4', {}, `SRTLA links: ${peers.length}`),
    h('div', { class: 'scroll' },
      h('table', {},
        h('thead', {}, h('tr', {}, ['Link', 'Bitrate', 'Throughput', 'Jitter', 'Uptime'].map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, peers.map((p) =>
          h('tr', {}, cell(h('code', {}, p.id)), cell(fmt.kbps(p.bitrate)), cell(fmt.kbps(p.throughput)), cell(fmt.ms(p.jitter)), cell(fmt.duration(p.uptime))))))));
}

// Poll only cards on screen, only while the tab is visible, and stay under the sls stats rate limit.
const visible = new Set();
const inFlight = new Set();
const playerOf = new WeakMap();
let pollTimer = 0;
let pausedUntil = 0;

const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    const player = playerOf.get(target);
    if (!isIntersecting) visible.delete(player);
    else if (!visible.has(player)) {
      visible.add(player);
      poll(player);
    }
  }
}, { rootMargin: '200px 0px' });

async function poll(player) {
  const client = api;
  if (!client || document.hidden || inFlight.has(player) || Date.now() < pausedUntil) return;
  inFlight.add(player);
  const state = await client.stats(player);
  inFlight.delete(player);
  if (state.kind === 'limited') pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS;
  const card = cards.get(player);
  if (card && client === api) renderStats(card, state);
}

function tick() {
  visible.forEach(poll);
  pollTimer = setTimeout(tick, Math.max(POLL_MS, Math.ceil((visible.size * 60000) / STATS_PER_MINUTE)));
}

function startPolling() {
  for (const [player, card] of cards) {
    playerOf.set(card.root, player);
    observer.observe(card.root);
  }
  pollTimer = setTimeout(tick, POLL_MS);
}

function stopPolling() {
  clearTimeout(pollTimer);
  observer.disconnect();
  visible.clear();
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) visible.forEach(poll);
});

// ---- Settings ----

function renderSettings() {
  const result = h('span', { class: 'hint', role: 'status' });
  const test = async () => {
    result.textContent = 'Testing…';
    try {
      const r = await createApi(cfg.apiBase, '').health();
      result.textContent = `OK: ${r.service} ${r.version} answers at ${cfg.apiBase}`;
    } catch (e) {
      result.textContent = `Failed: ${e.message}`;
    }
  };
  const rows = [
    ['Mode', demo ? 'demo (fake data, no requests to sls)' : 'live'],
    ['API base', cfg.apiBase, cfg.apiSource],
    ['SRT host', cfg.srtHost, cfg.srtHostSource],
    ['SRT publish port', cfg.srtSenderPort],
    ['SRT play port', cfg.srtPlayerPort],
    ['SRTLA port', cfg.srtlaPort ?? 'off'],
    ['config.js', rawConfig ? 'loaded' : 'not loaded, defaults in use'],
  ];
  $('settings').replaceChildren(
    h('h2', {}, 'Settings'),
    h('dl', { class: 'config' }, rows.map(([k, v, source]) => [
      h('dt', {}, k),
      h('dd', {}, h('code', {}, String(v)), source && h('span', { class: 'hint' }, ` ${source}`)),
    ])),
    cfg.warnings.length > 0 && h('ul', { class: 'warnings' }, cfg.warnings.map((w) => h('li', {}, w))),
    h('p', { class: 'hint' }, 'Values come from config.js (window.SLS_UI_CONFIG) or, in the container, from its environment. Change them there and reload; nothing needs a rebuild. Set srtHost when the API sits behind a proxy or tunnel that does not carry UDP.'),
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: test }, 'Test API connection'), result));
}

function toggleSettings(open) {
  const panel = $('settings');
  panel.hidden = open === undefined ? !panel.hidden : !open;
  $('btn-settings').setAttribute('aria-expanded', String(!panel.hidden));
}

// ---- Start ----

function start() {
  if (demo) {
    api = createDemoApi();
    $('banner').hidden = false;
    $('exit-demo').href = demoHref(false);
    $('btn-logout').textContent = 'Exit demo';
    $('version').textContent = 'demo data';
    return reloadPairs();
  }
  const key = localStorage.getItem(KEY_STORAGE);
  if (!key) return showSignIn();
  main.replaceChildren(h('p', { class: 'hint' }, `Connecting to ${cfg.apiBase}…`));
  signIn(key);
}

$('btn-settings').addEventListener('click', () => toggleSettings());
$('btn-refresh').addEventListener('click', () => reloadPairs('List refreshed.'));
$('btn-logout').addEventListener('click', () => {
  if (demo) return location.assign(demoHref(false));
  localStorage.removeItem(KEY_STORAGE);
  api = null;
  $('version').textContent = '';
  showSignIn();
  notify('Logged out. The API key was removed from this browser.');
});
renderSettings();
start();
