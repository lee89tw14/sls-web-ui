// Drives the UI in headless Chrome over the DevTools protocol (Node 22, no dependencies).
// Usage: npm run verify -- <phase>   (tsx runs it, because it imports the TypeScript sources)
//   demo         ?demo=1: wall of live pairs, warning frame, the five URLs, copy, language switch,
//                create and delete
//   quality      ?demo=1 from 320 to 1366 px: no horizontal scroll, header items apart (Old UI link shown), tap targets of 44 px, contrast,
//                visible focus, reduced motion, no request to another origin
//   stress       stand-in sls with the widest numbers and long names, 280 to 1920 px: no text overlaps
//                or is cut off, no text under 11 px, list numbers line up, tap targets, header apart
//   live         real sls: sign-in, a pair created here goes live, its sparkline grows, drawer numbers
//                and URLs, copy, language switch, delete, log out. Needs ffmpeg.
//   special      real sls: HTML in a description and IDs that need URL encoding
//   cadence      real sls: one /stats request per pair and one /health every 5 s
//   ratelimit    real sls: use up the stats budget of this IP, then watch the page pause and recover
//   lan          UI_URL on a non-loopback address (no Clipboard API): copy falls back to a selection copy
//   screens      real sls: README screenshots into docs/screens/ (needs two live pairs)
//   oldui        IMAGE: the Old UI link with and without the legacy-ui compose profile
//   unreachable  IMAGE pointed at a closed port: sign-in note, retry view, demo link
// Env: UI_URL (default http://127.0.0.1:28124/), API_URL (default http://127.0.0.1:8080),
//   KEY_FILE (default verify/.key, never printed), IMAGE (container image for oldui and unreachable).
// Results go to $VERIFY_OUT (default verify/) as results-<phase>.json; the exit code is 1 when a check fails.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const VERIFY = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.join(VERIFY, '..');
const SHOTS = path.join(ROOT, 'docs/screens');
const BASE = process.env.UI_URL ?? 'http://127.0.0.1:28124/';
const API = process.env.API_URL ?? 'http://127.0.0.1:8080';
const KEY_FILE = process.env.KEY_FILE ?? path.join(VERIFY, '.key');
const IMAGE = process.env.IMAGE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = JSON.stringify;
const load = (file) => import(pathToFileURL(path.join(ROOT, file)));
const { resolveConfig, pairUrls } = await load('src/lib.ts');
const { STRINGS } = await load('src/i18n.ts');
const { createDemoApi } = await load('src/demo.ts');

async function launch() {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'sls-web-ui-chrome-'));
  const proc = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--disable-extensions', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('Chrome did not start')), 20000);
    proc.stderr.on('data', (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
  });
  const port = new URL(wsUrl).port;
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const consoleLines = [];
  const requests = new Map(); // requestId -> method and URL, to name failed requests
  const listeners = new Map(); // CDP event name -> handler, for phases that answer requests themselves
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method && listeners.has(msg.method)) listeners.get(msg.method)(msg.params);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') consoleLines.push(`console.${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    else if (msg.method === 'Runtime.exceptionThrown') consoleLines.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`);
    else if (msg.method === 'Log.entryAdded') consoleLines.push(`log.${msg.params.entry.level}: ${msg.params.entry.text} ${msg.params.entry.url ?? ''}`.trim());
    else if (msg.method === 'Network.requestWillBeSent') requests.set(msg.params.requestId, `${msg.params.request.method} ${msg.params.request.url}`);
    else if (msg.method === 'Network.loadingFailed' && msg.params.type !== 'Preflight') {
      consoleLines.push(`network: ${requests.get(msg.params.requestId) ?? msg.params.requestId} failed: ${msg.params.errorText}${msg.params.canceled ? ' (canceled)' : ''} at ${new Date().toISOString().slice(11, 23)}`);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // clipboard access needs a focused page
  // Page errors, unhandled rejections and visibility changes land in window.__events for the results.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__events = [];
    addEventListener('error', (e) => __events.push('error: ' + e.message));
    addEventListener('unhandledrejection', (e) => __events.push('rejection: ' + (e.reason?.stack ?? e.reason)));
    document.addEventListener('visibilitychange', () => __events.push('visibility: ' + document.visibilityState));` });

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`eval: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  };
  const waitFor = async (expression, timeout = 15000) => {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      try { last = await evaluate(expression); if (last) return last; } catch (e) { last = e.message; }
      await sleep(200);
    }
    throw new Error(`timeout waiting for ${expression} (last: ${q(last)})`);
  };
  const viewport = (width, height, mobile = false, dpr = 1) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  return {
    consoleLines, evaluate, waitFor, viewport, send,
    on: (method, fn) => listeners.set(method, fn),
    async close() {
      try { ws.close(); } catch { /* gone */ }
      const exited = new Promise((resolve) => proc.once('exit', resolve));
      proc.kill('SIGKILL');
      await exited;
      await sleep(300);
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
    async goto(url) {
      await send('Page.navigate', { url });
      await sleep(300);
      await waitFor('document.readyState === "complete"');
    },
    media: (features) => send('Emulation.setEmulatedMedia', { features }),
    // A trusted mouse click at the element's centre: what a user does, and what the clipboard needs.
    async click(expr) {
      const box = await evaluate(`(() => { const el = ${expr}; if (!el) return null; el.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!box) throw new Error(`click: nothing matches ${expr}`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    },
    async press(key, code = key, keyCode = 0) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
    },
    async type(sel, text) {
      await evaluate(`(() => { const el = document.querySelector(${q(sel)}); el.focus(); el.select(); return true; })()`);
      await send('Input.insertText', { text });
    },
    grantClipboard: (url) => send('Browser.grantPermissions', { origin: new URL(url).origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] }),
    clipboard: () => evaluate('navigator.clipboard.readText()'),
    // Viewport-sized screenshot into docs/screens/.
    async shot(name, { width, height, mobile = false, dpr = 1, settle = 800 }) {
      await viewport(width, height, mobile, dpr);
      await sleep(settle);
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(data, 'base64'));
      return `docs/screens/${name} (${width}x${height} css px, dpr ${dpr})`;
    },
  };
}

const key = () => (fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, 'utf8').trim() : '\u0000no key file');
const apiCall = async (method, p, body) => {
  const res = await fetch(`${API}${p}`, { method, headers: { Authorization: `Bearer ${key()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && q(body) });
  return { status: res.status, body: await res.json() };
};
const apiList = async () => (await apiCall('GET', '/api/stream-ids')).body.data;

function publish(url, secs = 240) {
  const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'warning', '-nostdin', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', String(secs),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-b:v', '1500k', '-maxrate', '1500k', '-bufsize', '3000k', '-g', '30',
    '-c:a', 'aac', '-b:a', '96k', '-f', 'mpegts', url], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let log = '';
  proc.stderr.on('data', (d) => (log += d));
  return { stop: () => { try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* ended */ } }, log: () => log.slice(0, 600) };
}

function docker(...args) {
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

// ---- What the page shows, read in the page ----

const ROWS = `[...document.querySelectorAll('#list .row')].map((r) => ({ player: r.dataset.player, state: r.querySelector('.r-state').textContent,
  name: r.querySelector('.r-name').textContent, cells: [...r.querySelectorAll('.c-n')].map((c) => c.querySelector('.v')?.textContent ?? ''),
  over: [...r.querySelectorAll('.c-n.over')].map((c) => c.classList[1]) }))`;
const TILES = `[...document.querySelectorAll('#wall .tile')].map((t) => ({ player: t.dataset.player, name: t.querySelector('.name').textContent,
  warn: t.classList.contains('is-warn'), big: t.querySelector('.big').textContent,
  metrics: [...t.querySelectorAll('.m')].map((m) => [m.querySelector('.k').textContent, m.querySelector('.v').textContent, m.classList.contains('over')]),
  points: t.querySelector('polyline') ? t.querySelector('polyline').getAttribute('points').trim().split(/\\s+/).length : (t.querySelector('.spark-dot:not([hidden])') ? 1 : 0) }))`;
const DRAWER = `(() => { const d = document.getElementById('drawer'); return { open: d.classList.contains('open'),
  title: d.querySelector('#drawer-title')?.textContent ?? null, sub: d.querySelector('.d-sub')?.textContent ?? null,
  warn: !!d.querySelector('.readout-panel.is-warn'), alarm: d.querySelector('.alarm')?.textContent ?? null,
  readout: [...d.querySelectorAll('.readout-panel [data-k]')].map((x) => [x.dataset.k, x.querySelector('dd').textContent, x.classList.contains('over')]),
  rows: [...d.querySelectorAll('.crow')].map((r) => ({ key: r.dataset.row, label: r.querySelector('.clabel').textContent,
    shown: r.querySelector('.url').textContent, copies: r.querySelector('.copy').dataset.copy })),
  headings: [...d.querySelectorAll('h3, h4, h5, h6, legend, summary')].filter((h) => !h.classList.contains('vh')).map((h) => h.textContent) }; })()`;
const visible = (sel) => `[...document.querySelectorAll(${q(sel)})].find((el) => el.offsetParent !== null)`;
const rowOf = (player) => `[...document.querySelectorAll('#list .row')].find((r) => r.dataset.player === ${q(player)})`;
const tileOf = (player) => `[...document.querySelectorAll('#wall .tile')].find((t) => t.dataset.player === ${q(player)})`;
// The DOM of each page region in a canonical form: attributes sorted (their order never shows), text nodes and
// the whitespace between elements kept (it does show), comments dropped, the page's own origin written as ORIGIN
// (it carries the port the page is served on). Used by the parity phase.
const REGIONS = `(() => { const ser = (n) => { if (n.nodeType === 3) return JSON.stringify(n.data); if (n.nodeType !== 1) return '';
    const attrs = [...n.attributes].map((a) => a.name + '=' + JSON.stringify(a.value)).sort().join(' ');
    return '<' + n.localName + (attrs ? ' ' + attrs : '') + (n.localName === 'dialog' ? ' (open=' + n.open + ')' : '') + '>' + [...n.childNodes].map(ser).join('') + '</' + n.localName + '>'; };
  const out = {}; for (const id of ['rack', 'banner', 'view', 'board', 'dock', 'scrim', 'drawer', 'dlg-new', 'dlg-settings', 'toast', 'announce']) {
    const el = document.getElementById(id); out[id] = el ? ser(el).split(location.origin).join('ORIGIN') : null; }
  out.html = document.documentElement.getAttribute('lang') + ' ' + document.body.className + ' ' + document.title;
  return out; })()`;

// Every text, aria-label, title and placeholder the page shows. Pair names are user data and are cut out;
// the language buttons name their own language; toasts are transient.
const SHOWN_TEXT = `(() => {
  const names = [...new Set([...document.querySelectorAll('.r-name, .umd .name, .d-name')].map((e) => e.textContent))].filter(Boolean).sort((a, b) => b.length - a.length);
  const strip = (s) => names.reduce((acc, nm) => acc.split(nm).join(''), s);
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden], noscript, script, style, .toast, #announce, [data-lang]');
  const texts = [document.title];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const s = strip(n.textContent).trim();
    if (s && n.parentElement && shown(n.parentElement)) texts.push(s);
  }
  for (const el of document.querySelectorAll('[aria-label], [title], [placeholder]')) {
    if (el.closest('[hidden], [data-lang]')) continue;
    for (const a of ['aria-label', 'title', 'placeholder']) { const v = el.getAttribute(a); if (v) texts.push(strip(v).trim()); }
  }
  return texts.filter(Boolean);
})()`;
const CJK = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;
const ENGLISH_ONLY = Object.keys(STRINGS.en).filter((k) => STRINGS.en[k] !== STRINGS.zh[k]).map((k) => STRINGS.en[k]).filter((s) => s.length >= 4 && !s.includes('{'));
const leftovers = (texts, lang) => (lang === 'en' ? texts.filter((s) => CJK.test(s)) : texts.filter((s) => ENGLISH_ONLY.some((w) => s.includes(w))));

const OVERFLOW = `(() => { const vw = document.documentElement.clientWidth;
  const over = [...document.querySelectorAll('body *')].filter((el) => { if (el.closest('.vh') || getComputedStyle(el).visibility === 'hidden') return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 0.5 || r.left < -0.5); })
    .map((el) => el.tagName.toLowerCase() + '.' + String(el.className.baseVal ?? el.className).split(' ').join('.') + ' ' + Math.round(el.getBoundingClientRect().left) + '..' + Math.round(el.getBoundingClientRect().right));
  return { scrollWidth: document.documentElement.scrollWidth, vw, over: over.slice(0, 8) }; })()`;
// Header items that overlap, or sit closer than 4 px side by side: the title, server status and every tool.
const HEADER_CLASH = `(() => {
  const items = [...document.querySelectorAll('#rack .app, #rack .srv, #rack .tools > *')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
    .map((e) => { const r = e.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(e); const t = range.getBoundingClientRect();
      // text that spills out of its box counts too, unless the box clips it (an ellipsis)
      const clips = /hidden|clip/.test(getComputedStyle(e).overflowX); const spill = t.width > 0 && !clips;
      return { k: e.id || String(e.className).split(' ')[0], l: spill ? Math.min(r.left, t.left) : r.left, r: spill ? Math.max(r.right, t.right) : r.right, t: r.top, b: r.bottom }; });
  const out = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = items[i], c = items[j];
    if (Math.max(c.t - a.b, a.t - c.b) < 0 && Math.max(c.l - a.r, a.l - c.r) < 4) out.push(a.k + ' / ' + c.k + ' ' + Math.round(Math.max(c.l - a.r, a.l - c.r)) + ' px'); }
  // the controls of the tool row (language switch, buttons) share top and bottom edges
  const ctl = [...document.querySelectorAll('#rack .tools > .btn, #rack .tools > .lang')].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect());
  if (ctl.length > 1 && (new Set(ctl.map((r) => Math.round(r.top))).size > 1 || new Set(ctl.map((r) => Math.round(r.bottom))).size > 1)) out.push('tool row edges ' + ctl.map((r) => Math.round(r.top) + '-' + Math.round(r.bottom)).join(' '));
  return out; })()`;
// Show the Old UI link whatever the config says, so the header is measured at its fullest.
const SHOW_OLD_UI = `(() => { const a = document.getElementById('old-ui'); a.hidden = false; a.href = 'http://127.0.0.1:8124/'; })()`;
// Text that collides or is cut off. Every visible text node is measured line by line; a node hidden
// behind another layer (header, dock, drawer, dialog) is skipped. Clipped: text runs past an ancestor
// that hides overflow, unless that ancestor ends the text with an ellipsis. Also: text under 11 px.
const LAYOUT = `(() => {
  // a layer: the nearest fixed or sticky box, or an open dialog; anything in another layer may cover text on purpose
  const layerOf = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { if (e.tagName === 'DIALOG' || /fixed|sticky/.test(getComputedStyle(e).position)) return e; } return document.body; };
  const owner = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + String(el.className.baseVal ?? el.className).trim().split(/\\s+/).join('.')).slice(0, 40);
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement; const s = n.textContent.trim();
    if (!s || !el || el.closest('.vh, [hidden], noscript, template, .toast:not(.show)')) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const range = document.createRange(); range.selectNodeContents(n);
    // a font's content area can be taller than its line; measure the line box, which is what the layout spaces
    const lh = parseFloat(cs.lineHeight);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5)
      .map((r) => (lh && lh < r.height ? new DOMRect(r.left, r.top + (r.height - lh) / 2, r.width, lh) : r));
    if (!rects.length) continue;
    const layer = layerOf(el);
    const seen = rects.filter((r) => { const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1), y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
      if (r.bottom < 0 || r.top > innerHeight) return true; const hit = document.elementFromPoint(x, y); return !hit || layerOf(hit) === layer; });
    if (!seen.length) continue;
    texts.push({ n, el, layer, s: s.slice(0, 24), rects: seen, size: parseFloat(cs.fontSize) });
  }
  const onScreen = (r) => r.bottom > 0 && r.top < innerHeight;
  // the part of a text line that can be seen: cut to every ancestor that hides overflow (an ellipsis ends there)
  const visiblePart = (el, r) => { let { left, right, top, bottom } = r;
    for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e);
      if (/hidden|clip/.test(cs.overflowX)) { const b = e.getBoundingClientRect(); left = Math.max(left, b.left); right = Math.min(right, b.right); }
      if (/hidden|clip/.test(cs.overflowY)) { const b = e.getBoundingClientRect(); top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); } }
    return { left, right, top, bottom }; };
  for (const t of texts) t.vis = t.rects.map((r) => visiblePart(t.el, r));
  const clash = [];
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j];
    if (a.layer !== b.layer) continue; // the header, dock, drawer and dialogs sit over the page on purpose
    for (const r of a.vis) for (const o of b.vis) {
      const w = Math.min(r.right, o.right) - Math.max(r.left, o.left), h = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top);
      if (w > 1 && h > 2) clash.push(a.s + ' [' + owner(a.el) + '] x ' + b.s + ' [' + owner(b.el) + ']');
    }
  }
  const clipped = [];
  for (const t of texts) {
    for (let e = t.el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e); const cx = /hidden|clip|auto|scroll/.test(cs.overflowX), cy = /hidden|clip|auto|scroll/.test(cs.overflowY);
      if (!cx && !cy) continue;
      if (/auto|scroll/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1) continue; // a scroller: text below the fold is fine
      const box = e.getBoundingClientRect(); const clamp = (cs.webkitLineClamp ?? 'none') !== 'none'; const ell = cs.textOverflow === 'ellipsis' || clamp;
      const out = t.rects.some((r) => (cx && !ell && (r.right > box.right + 1 || r.left < box.left - 1)) || (cy && !clamp && (r.bottom > box.bottom + 1 || r.top < box.top - 1)));
      if (out) { clipped.push(t.s + ' [' + owner(t.el) + '] in ' + owner(e)); break; }
    }
  }
  const tiny = [...new Set(texts.filter((t) => t.size < 11).map((t) => t.s + ' ' + t.size + 'px'))];
  return { clash: [...new Set(clash)].slice(0, 10), clipped: [...new Set(clipped)].slice(0, 10), tiny: tiny.slice(0, 10) };
})()`;
// Phone list: the numbers of every live row line up in the same columns.
const ROW_ALIGN = `(() => {
  const rows = [...document.querySelectorAll('#list .row:not(.is-off)')];
  if (getComputedStyle(document.querySelector('.cols') ?? document.body).display !== 'none' || rows.length < 2) return [];
  const edge = (sel, side) => rows.map((r) => { const e = r.querySelector(sel); return e && e.getClientRects().length ? Math.round(e.getBoundingClientRect()[side]) : null; });
  const out = [];
  for (const [sel, side] of [['.c-br .v', 'left'], ['.c-up .cap', 'left'], ['.c-rtt .cap', 'left'], ['.c-drop .cap', 'left'], ['.c-up .v', 'right'], ['.c-rtt .v', 'right'], ['.c-drop .v', 'right']]) {
    const xs = edge(sel, side).filter((x) => x != null); if (new Set(xs).size > 1) out.push(sel + ' ' + side + ' ' + xs.join('/'));
  }
  return out; })()`;
// Stand-in sls answers with numbers at their widest: five- and seven-digit counts, RTT over a second,
// 277 hours of uptime, a long CJK name and a long name with no space to break at.
function stressApi() {
  const pairs = [
    { description: '手機 IRL（SRTLA）超長名稱：東京都新宿區西新宿四丁目八番四十一號前', publisher: 'live_aaaaaaaaaaaaaaa1', player: 'play_aaaaaaaaaaaaaaa1' },
    { description: 'OBS-main-machine-with-a-very-long-unbroken-name-0123456789', publisher: 'live_bbbbbbbbbbbbbbb2', player: 'play_bbbbbbbbbbbbbbb2' },
    { description: '三位數', publisher: 'live_ccccccccccccccc3', player: 'play_ccccccccccccccc3' },
    { description: '備用', publisher: 'live_ddddddddddddddd4', player: 'play_ddddddddddddddd4' },
    { description: '', publisher: 'live_eeeeeeeeeeeeeee5', player: 'play_eeeeeeeeeeeeeee5' },
  ];
  let dropped = 9876543;
  const stats = {
    play_aaaaaaaaaaaaaaa1: () => ({ bitrate: 48765, throughput: 51234, rtt: 1234.5, dropped_pkts: (dropped += 7), uptime: 999999, latency: 2000, buffer: 12345,
      peers: [1, 2, 3, 4].map((i) => ({ connection_id: `c0ffee0${i}`, bitrate: 12191, throughput: 12808, jitter: 123.4, uptime: 999999 })) }),
    play_bbbbbbbbbbbbbbb2: () => ({ bitrate: 12345, throughput: 12720, rtt: 0.2, dropped_pkts: 0, uptime: 59, latency: 500, buffer: 470 }),
    play_ccccccccccccccc3: () => ({ bitrate: 999, throughput: 1029, rtt: 99.9, dropped_pkts: 999, uptime: 3599, latency: 120, buffer: 999 }),
  };
  return (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/health')) return { service: 'srt-live-server', status: 'ok', version: '1.5.4' };
    if (u.pathname.endsWith('/api/stream-ids')) return { status: 'success', data: pairs };
    const player = decodeURIComponent(u.pathname.split('/stats/')[1] ?? '');
    if (stats[player]) return { status: 'ok', publisher: stats[player]() };
    if (pairs.some((p) => p.player === player)) return { status: 'ok', message: 'Publisher is currently not streaming' };
    return null;
  };
}
// Text sits in the vertical middle of its box: the URL in its frame, the row label and Copy against that frame.
const VCENTER = `(() => { const out = []; const mid = (r) => (r.top + r.bottom) / 2;
  const textBox = (e) => { const g = document.createRange(); g.selectNodeContents(e); const rs = [...g.getClientRects()].filter((r) => r.width > 0);
    return { top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) }; };
  const off = (what, a, b) => { const d = mid(a) - mid(b); if (Math.abs(d) > 1.5) out.push(what + ' ' + (d > 0 ? 'low ' : 'high ') + Math.abs(d).toFixed(1) + ' px'); };
  for (const row of document.querySelectorAll('#drawer.open .crow')) { const url = row.querySelector('.url'); if (!url.offsetParent) continue;
    const box = url.getBoundingClientRect(); const k = row.dataset.row;
    off(k + ' URL text', textBox(url), box);
    // the label and Copy count only where they sit beside the URL (narrow panels put them on a line above)
    const beside = (r) => r.top < box.bottom - 2 && r.bottom > box.top + 2;
    const label = row.querySelector('.clabel'); if (beside(label.getBoundingClientRect())) off(k + ' label', textBox(label), box);
    const copy = row.querySelector('.copy').getBoundingClientRect(); if (beside(copy)) off(k + ' Copy', copy, box); }
  // the name under each monitor is measured by its ink (INK_ITEMS): its box is trimmed to the letters
  return out; })()`;
// PNG screenshots decoded with node:zlib only (8-bit RGB/RGBA, not interlaced: what Chrome writes).
function decodePng(buf) {
  let p = 8; const idat = []; let w, h, type;
  while (p < buf.length) { const len = buf.readUInt32BE(p); const kind = buf.toString('latin1', p + 4, p + 8); const data = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; if (data[8] !== 8 || data[12] !== 0) throw new Error('unsupported PNG'); }
    if (kind === 'IDAT') idat.push(data); p += 12 + len; }
  const ch = type === 6 ? 4 : 3; const raw = zlib.inflateSync(Buffer.concat(idat)); const stride = w * ch; const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)]; const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) { const a = x >= ch ? px[y * stride + x - ch] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= ch && y ? px[(y - 1) * stride + x - ch] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      px[y * stride + x] = (src[x] + pred) & 255; } }
  return { w, h, ch, px };
}
// Where a text sits inside its box: the top of its ink (rows holding pixels of its colour, inside the box
// minus `inset` css px, as borders and outlines share the colour) down to its baseline. Returns css px
// from the box's middle (+ = low), or null when no ink is found.
function inkOffset(img, dpr, item, inset = item.inset ?? 2.5) {
  const x0 = Math.ceil((item.l + inset) * dpr), x1 = Math.floor((item.r - inset) * dpr), y0 = Math.ceil((item.t + inset) * dpr), y1 = Math.floor((item.b - inset) * dpr);
  let top = -1, bottom = -1;
  for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(img.w, x1); x++) {
    const i = (y * img.w + x) * img.ch; if (Math.abs(img.px[i] - item.rgb[0]) + Math.abs(img.px[i + 1] - item.rgb[1]) + Math.abs(img.px[i + 2] - item.rgb[2]) < 90) { if (top < 0) top = y; bottom = y; break; } }
  if (top < 0) return null;
  // with a baseline, the letters span from the top of their ink down to the baseline: descenders
  // (p, y, g, commas) do not count, as a reader levels text by its capitals and its baseline
  if (item.base != null) return (top / dpr + item.base) / 2 - (item.t + item.b) / 2;
  return ((top / dpr - item.t) - (item.b - (bottom + 1) / dpr)) / 2;
}
// Ink centre (css px, page y) of a text in its colour, searched across its box and `pad` css px above and below
// (letters trimmed to cap height reach outside their box).
function inkCentre(img, dpr, item, pad = 4) {
  const x0 = Math.ceil(item.l * dpr), x1 = Math.floor(item.r * dpr), y0 = Math.ceil((item.t - pad) * dpr), y1 = Math.floor((item.b + pad) * dpr);
  let top = -1, bottom = -1;
  for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++) for (let x = Math.max(0, x0); x < Math.min(img.w, x1); x++) {
    const i = (y * img.w + x) * img.ch; if (Math.abs(img.px[i] - item.rgb[0]) + Math.abs(img.px[i + 1] - item.rgb[1]) + Math.abs(img.px[i + 2] - item.rgb[2]) < 90) { if (top < 0) top = y; bottom = y; break; } }
  return top < 0 ? null : (top + bottom + 1) / 2 / dpr;
}
// Things that share a line and should look level. Texts: their baselines, found with a zero-size probe
// set on the baseline inside each, must match within 1 css px. An icon (status lamp or triangle): its ink
// centre must sit on the middle of the letters beside it (baseline minus 0.36 em) within 1.25 px.
const LINE_ITEMS = `(() => { const groups = []; const rgb = (c) => c.match(/\\d+/g).slice(0, 3).map(Number);
  const shown = (e) => { if (!e || !e.getClientRects().length) return false; const b = e.getBoundingClientRect(); if (b.top < 4 || b.bottom > innerHeight - 4) return false;
    const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return !hit || e.contains(hit) || hit.contains(e) || !!e.closest('.tile, .row')?.contains(hit); };
  const text = (e) => { if (!shown(e)) return null; const probe = document.createElement('span'); probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    e.appendChild(probe); const y = probe.getBoundingClientRect().top; probe.remove(); const b = e.getBoundingClientRect(); return { kind: 'text', baseline: y, mid: y - 0.36 * parseFloat(getComputedStyle(e).fontSize), t: b.top, b: b.bottom }; };
  const icon = (e, color) => { if (!shown(e)) return null; const b = e.getBoundingClientRect(); return { kind: 'icon', l: b.left, r: b.right, t: b.top, b: b.bottom, rgb: rgb(color) }; };
  // a group counts only while its items share a line (a wrapped note under the tally is not on its line)
  const group = (what, ...items) => { const g = items.filter(Boolean); if (g.length > 1 && g.every((a) => g.every((c) => a.t < c.b && c.t < a.b))) groups.push({ what, items: g }); };
  document.querySelectorAll('#wall .tile-live').forEach((t) => { const ic = t.querySelector('.health svg, .health .lamp');
    group('tile status ' + t.querySelector('.name').textContent.slice(0, 10), ic && icon(ic, ic.tagName === 'svg' ? getComputedStyle(ic).color : getComputedStyle(ic).backgroundColor), text(t.querySelector('.health-text')));
    group('tile name strip ' + t.querySelector('.name').textContent.slice(0, 10), text(t.querySelector('.umd .tally > .t') ?? t.querySelector('.umd .tally')), text(t.querySelector('.umd .name')));
    const hs = t.querySelector('.health').getBoundingClientRect(), up = t.querySelector('.osd-top .up');
    if (up && Math.abs(up.getBoundingClientRect().top - hs.top) < 8) group('tile top line ' + t.querySelector('.name').textContent.slice(0, 10), text(t.querySelector('.health-text')), text(up));
    t.querySelectorAll('.m').forEach((m) => group('tile metric ' + m.querySelector('.k').textContent, text(m.querySelector('.k')), text(m.querySelector('.v')))); });
  const ds = document.querySelector('#drawer.open .d-sub'); // the panel's state tally and the note beside it
  if (ds) group('panel state line', text(ds.querySelector('.tally > .t') ?? ds.querySelector('.tally')), text(ds.querySelector(':scope > span:not(.tally)')));
  if (getComputedStyle(document.querySelector('.cols')).display === 'none') document.querySelectorAll('#list .row:not(.is-off)').forEach((r) => { const n = r.querySelector('.r-name').textContent.slice(0, 10);
    group('state line ' + n, text(r.querySelector('.r-state')), text(r.querySelector('.c-up .cap')), text(r.querySelector('.c-up .v')));
    for (const c of ['.c-rtt', '.c-drop']) group(c + ' line ' + n, text(r.querySelector(c + ' .cap')), text(r.querySelector(c + ' .v'))); });
  return groups; })()`;
// How far apart a line's items are: text baselines against each other, icons against the letters' middle.
function lineSpread(img, g) {
  const texts = g.items.filter((i) => i.kind === 'text'); const icons = g.items.filter((i) => i.kind === 'icon');
  const base = texts.map((i) => i.baseline); let spread = base.length > 1 ? Math.max(...base) - Math.min(...base) : 0;
  for (const ic of icons) { const c = inkCentre(img, 2, ic, 0); if (c == null) return null; for (const tx of texts) spread = Math.max(spread, Math.abs(c - tx.mid)); }
  return spread;
}
// Boxes whose text should sit in their middle, with the text colour: list state pills, amber badges,
// Copy and Delete buttons, the name under each monitor (in the dark band).
const INK_ITEMS = `(() => { const out = []; const rgb = (c) => c.match(/\\d+/g).slice(0, 3).map(Number);
  const add = (what, e, box = e.getBoundingClientRect(), color = getComputedStyle(e).color) => { if (!e.offsetParent || !box.width || box.top < 0 || box.bottom > innerHeight) return;
    const hit = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2); if (!hit || !(e.contains(hit) || hit.contains(e) || e.closest('.tile, .btn, .tally')?.contains(hit))) return; // covered by a panel, header or dock
    const probe = document.createElement('span'); probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; e.appendChild(probe); const base = probe.getBoundingClientRect().top; probe.remove();
    out.push({ what: what + ' ' + e.textContent.trim().slice(0, 14), l: box.left, r: box.right, t: box.top, b: box.bottom, base, rgb: rgb(color) }); };
  document.querySelectorAll('#list .row').forEach((r) => { const s = r.querySelector('.r-state'); if (getComputedStyle(s).borderRadius !== '0px') add('pill', s); });
  document.querySelectorAll('#list .c-n.over .v').forEach((e) => add('badge', e));
  // a button's words against the full height of the button: the icon beside them is not measured
  document.querySelectorAll('.btn > span:not(.vh)').forEach((s) => { const b = s.parentElement.getBoundingClientRect(), r = s.getBoundingClientRect();
    if (s.parentElement.matches('.icon-btn') || !r.width) return;
    if (getComputedStyle(s.parentElement).flexDirection === 'column') { // icon stacked above the words: icon and words together sit in the middle
      if (!out.some((o) => o.el === s.parentElement)) { const n = out.length; add('stacked button', s.parentElement, b, getComputedStyle(s.parentElement).color); if (out.length > n) Object.assign(out[n], { el: s.parentElement, base: null, inset: 4 }); } return; }
    add('button', s, { left: r.left, right: r.right, top: b.top, bottom: b.bottom, width: r.width }); });
  document.querySelectorAll('#wall .tile-live:not(.is-selected)').forEach((t) => { const n = t.querySelector('.name'); const s = t.querySelector('.screen').getBoundingClientRect(), tb = t.getBoundingClientRect(), nb = n.getBoundingClientRect();
    add('strip', n, { left: nb.left, right: nb.right, top: s.bottom, bottom: tb.bottom, width: nb.width }); });
  return out.map(({ el, ...o }) => o); })()`;
// Live tiles of one width have the same lines, whatever their numbers: equal top and bottom line heights.
const TILE_SAME = `(() => { const tiles = [...document.querySelectorAll('#wall .tile-live')]; const out = [];
  for (const sel of ['.osd-top', '.osd-bottom']) { const hs = tiles.map((t) => Math.round(t.querySelector(sel).getBoundingClientRect().height));
    if (new Set(hs).size > 1) out.push(sel + ' ' + hs.join('/')); }
  return out; })()`;
const STRESS_WIDTHS = [280, 320, 360, 375, 390, 412, 430, 540, 600, 768, 811, 900, 1024, 1180, 1366, 1920];
const SMALL_TARGETS = `(() => { const out = [];
  for (const el of document.querySelectorAll('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')) {
    if (el.closest('[hidden], .vh') || el.disabled) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if (r.width < 43.5 || r.height < 43.5) out.push((el.id || el.className || el.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + el.textContent.trim().slice(0, 20));
  } return out; })()`;
// WCAG contrast of every visible text node against the backgrounds behind it (4.5:1, large text 3:1).
const CONTRAST = `(() => {
  const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const v = m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const lum = ({ r, g, b }) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a === 1) break; } }
    return layers.reverse().reduce((acc, l) => over(l, acc), { r: 255, g: 255, b: 255, a: 1 }); };
  const out = []; const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement; const text = n.textContent.trim();
    if (!text || !el || el.closest('.vh, [hidden], noscript, [disabled], .toast:not(.show)') || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue;
    let faded = false; for (let e = el; e; e = e.parentElement) if (parseFloat(getComputedStyle(e).opacity) < 1) faded = true; if (faded) continue;
    const bg = bgOf(el); const fg = over(parse(cs.color), bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x); const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(cs.fontSize); const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const k = text.slice(0, 24) + cs.color + JSON.stringify(bg);
    if (ratio < need && !seen.has(k)) { seen.add(k); out.push(text.slice(0, 24) + ' ' + ratio.toFixed(2) + ' < ' + need + ' (' + cs.color + ' on rgb(' + [bg.r, bg.g, bg.b].map(Math.round).join(',') + '))'); }
  } return out; })()`;

async function expectedUrls(p, pair, lang) {
  const { raw, page } = await p.evaluate('({ raw: window.SLS_UI_CONFIG ?? {}, page: { protocol: location.protocol, hostname: location.hostname, origin: location.origin } })');
  return pairUrls(resolveConfig(raw, page), pair).map((r) => ({ key: r.key, label: r.label + (r.sub ? STRINGS[lang][r.sub] : ''), url: r.url }));
}

const sameRows = (shown, want) => shown.length === want.length
  && shown.every((r, i) => r.key === want[i].key && r.label === want[i].label && r.shown === want[i].url && r.copies === want[i].url);

async function signIn(p, base = BASE) {
  await p.goto(base);
  await p.waitFor('!!document.querySelector("#sign-in")');
  await p.type('#api-key', key());
  await p.click('document.querySelector("#sign-in button[type=submit]")');
  await p.waitFor('document.body.classList.contains("signed-in") && !document.getElementById("board").hidden');
}

async function setLang(p, lang) {
  await p.click(`document.querySelector('[data-lang=${lang}]')`);
  await p.waitFor(`document.documentElement.lang === ${q(lang === 'zh' ? 'zh-Hant' : 'en')}`);
  await sleep(200);
}

async function openDrawerOf(p, expr) {
  await p.click(expr);
  await p.waitFor('document.getElementById("drawer").classList.contains("open")');
  await sleep(450); // slide-in
}

async function closeDrawer(p) {
  await p.press('Escape', 'Escape', 27);
  await p.waitFor('!document.getElementById("drawer").classList.contains("open")');
  await sleep(300);
}

async function deleteInDrawer(p, player) {
  await p.click('document.querySelector("[data-del]")');
  await p.waitFor('!!document.querySelector(".confirm")');
  await p.click('document.querySelector("[data-del-yes]")');
  await p.waitFor(`!${rowOf(player)} && !document.getElementById("drawer").classList.contains("open")`, 15000);
}

const phases = {
  async demo(p, out, check) {
    const demoPairs = await createDemoApi().list();
    await p.viewport(1366, 900);
    await p.goto(`${BASE}?demo=1`);
    await p.waitFor('document.querySelectorAll("#list .row").length === 4 && document.querySelectorAll("#wall .tile").length === 2', 15000);
    out.htmlLang = await p.evaluate('document.documentElement.lang');
    check('Traditional Chinese is the default language', out.htmlLang === 'zh-Hant', out.htmlLang);
    out.rows = await p.evaluate(ROWS);
    out.tiles = await p.evaluate(TILES);
    check('the wall shows the live pairs only', q(out.tiles.map((t) => t.player)) === q(demoPairs.slice(0, 2).map((x) => x.player)), out.tiles.map((t) => t.name));
    check('the list shows every pair; offline rows have empty number cells', out.rows.length === 4 && out.rows.slice(2).every((r) => r.state === '離線' && r.cells.every((c) => c === '')), out.rows);
    check('RTT 86 ms puts the amber frame on the SRTLA tile', out.tiles[0].warn && out.tiles[0].metrics.some(([k, , o]) => k === '往返延遲' && o), out.tiles[0]);
    check('the healthy OBS tile has no frame', !out.tiles[1].warn, out.tiles[1]);

    await openDrawerOf(p, 'document.querySelector("#list .row")');
    out.drawer = await p.evaluate(DRAWER);
    const want = await expectedUrls(p, demoPairs[0], 'zh');
    check('the drawer has exactly five URL rows: label, shown text and copied text exact', sameRows(out.drawer.rows, want), { shown: out.drawer.rows, want });
    check('no grouping headings in the drawer', out.drawer.headings.length === 0, out.drawer.headings);
    check('six-number readout', q(out.drawer.readout.map((r) => r[0])) === q(['bitrate', 'rtt', 'drop', 'uptime', 'latency', 'buffer']), out.drawer.readout);
    check('warning line in the readout', out.drawer.warn && out.drawer.alarm?.startsWith('往返延遲'), out.drawer.alarm);

    await p.grantClipboard(BASE);
    for (const k of ['srtla', 'legacy']) {
      await p.click(`document.querySelector('.crow[data-row=${k}] .copy')`);
      const label = await p.waitFor(`document.querySelector('.crow[data-row=${k}] .copy-label').textContent === '已複製' && '已複製'`, 5000).catch(() => 'not copied');
      const clip = await p.clipboard();
      check(`copy ${k}: clipboard holds the exact URL, the button says 已複製`, label === '已複製' && clip === want.find((w) => w.key === k).url, { label, clip });
    }

    await setLang(p, 'en');
    out.drawerEn = await p.evaluate(DRAWER);
    check('the drawer switches to English', out.drawerEn.rows[4]?.label === 'NOALBSbefore 2.14' && out.drawerEn.sub.startsWith('Live'), out.drawerEn.sub);
    out.leftoverEnDrawer = leftovers(await p.evaluate(SHOWN_TEXT), 'en');
    check('English, drawer open: no Chinese UI text left', out.leftoverEnDrawer.length === 0, out.leftoverEnDrawer);
    await p.click('document.querySelector(".crow[data-row=srt] .copy")');
    out.copiedEn = await p.waitFor('document.querySelector(".crow[data-row=srt] .copy-label").textContent === "Copied" && "Copied"', 5000).catch(() => 'not copied');
    check('copy in English says Copied', out.copiedEn === 'Copied', out.copiedEn);
    await closeDrawer(p);
    await p.goto(`${BASE}?demo=1`);
    await p.waitFor('document.querySelectorAll("#wall .tile").length === 2', 15000);
    out.afterReload = await p.evaluate('({ lang: document.documentElement.lang, stored: localStorage.getItem("sls-ui.lang"), pressed: document.querySelector("[data-lang=en]").getAttribute("aria-pressed") })');
    check('the language choice survives a reload', out.afterReload.lang === 'en' && out.afterReload.stored === 'en' && out.afterReload.pressed === 'true', out.afterReload);
    out.leftoverEnBoard = leftovers(await p.evaluate(SHOWN_TEXT), 'en');
    check('English board: no Chinese UI text left', out.leftoverEnBoard.length === 0, out.leftoverEnBoard);
    await setLang(p, 'zh');
    out.leftoverZhBoard = leftovers(await p.evaluate(SHOWN_TEXT), 'zh');
    check('back in Chinese: no English UI text left', out.leftoverZhBoard.length === 0, out.leftoverZhBoard);

    await p.click(visible('.act-new'));
    await p.waitFor('document.getElementById("dlg-new").open');
    await p.type('#new-desc', '測試 drive.mjs');
    await p.click('document.getElementById("new-submit")');
    await p.waitFor('document.getElementById("drawer").classList.contains("open") && document.getElementById("drawer-title").textContent === "測試 drive.mjs"');
    await sleep(450);
    out.created = await p.evaluate(DRAWER);
    out.rowsAfterCreate = await p.evaluate('document.querySelectorAll("#list .row").length');
    check('a new pair opens its drawer with five URLs', out.created.rows.length === 5 && out.rowsAfterCreate === 5, { rows: out.created.rows.map((r) => r.key), list: out.rowsAfterCreate });
    const createdPlayer = await p.evaluate('[...document.querySelectorAll("#list .row")].find((r) => r.querySelector(".r-name").textContent === "測試 drive.mjs").dataset.player');
    await p.click('document.querySelector("[data-del]")');
    out.confirm = await p.waitFor('document.querySelector(".confirm")?.textContent');
    check('delete asks inline, naming the pair', out.confirm.includes('「測試 drive.mjs」'), out.confirm);
    await p.click('document.querySelector("[data-del-yes]")');
    await p.waitFor(`!${rowOf(createdPlayer)} && document.querySelectorAll("#list .row").length === 4`);
    check('the deleted pair is gone from the list', true);

    // Demo data only: delete the demo pairs to reach the empty wall and the empty list.
    for (const [i, pair] of demoPairs.entries()) {
      await openDrawerOf(p, rowOf(pair.player));
      await deleteInDrawer(p, pair.player);
      if (i === 1) {
        out.emptyWall = await p.waitFor('document.querySelector("#wall .empty")?.textContent', 5000).catch(() => null);
        check('with no live pair, the wall says so', out.emptyWall === STRINGS.zh.emptyLive && (await p.evaluate('document.querySelectorAll("#wall .tile").length')) === 0, out.emptyWall);
      }
    }
    out.emptyList = await p.waitFor('document.querySelector("#list .empty")?.textContent', 5000).catch(() => null);
    check('with no pair at all, the list says how to create one', out.emptyList === STRINGS.zh.emptyList, out.emptyList);
    out.oldUi = await p.evaluate('({ hidden: document.getElementById("old-ui").hidden, legacyUiPort: window.SLS_UI_CONFIG?.legacyUiPort ?? null })');
    check('no Old UI link without legacyUiPort', out.oldUi.hidden === true || !!out.oldUi.legacyUiPort, out.oldUi);
  },

  async stress(p, out, check) {
    // sls answers come from stressApi(): the page runs its real code on the widest numbers
    const answer = stressApi();
    const cors = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
      { name: 'Access-Control-Allow-Methods', value: 'GET, POST, DELETE, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];
    // a request the page dropped meanwhile (navigation) has no interception left to answer: ignore that
    const reply = (method, params) => p.send(method, params).catch((e) => { if (!/Invalid InterceptionId/.test(e.message)) throw e; });
    p.on('Fetch.requestPaused', ({ requestId, request }) => {
      if (request.method === 'OPTIONS') return reply('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors });
      const body = answer(request.url);
      if (!body) return reply('Fetch.continueRequest', { requestId });
      reply('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: cors, body: Buffer.from(JSON.stringify(body)).toString('base64') });
    });
    await p.send('Fetch.enable', { patterns: ['*/health', '*/api/stream-ids*', '*/stats/*'].map((urlPattern) => ({ urlPattern, requestStage: 'Request' })) });
    await p.goto(BASE);
    await p.evaluate(`localStorage.setItem('sls-ui.api-key', 'stress')`);
    out.views = {};
    const measure = async (name) => {
      const v = { layout: await p.evaluate(LAYOUT), overflow: await p.evaluate(OVERFLOW), header: await p.evaluate(HEADER_CLASH), align: await p.evaluate(ROW_ALIGN), tiles: await p.evaluate(TILE_SAME), vcenter: await p.evaluate(VCENTER), small: await p.evaluate(SMALL_TARGETS) };
      out.views[name] = v;
      if (process.env.STRESS_SHOTS) {
        const { data } = await p.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !name.includes('drawer') });
        fs.writeFileSync(path.join(process.env.STRESS_SHOTS, name.replace(/\s+/g, '-') + '.png'), Buffer.from(data, 'base64'));
      }
      check(`${name}: no text overlaps other text`, v.layout.clash.length === 0, v.layout.clash);
      check(`${name}: no text is cut off`, v.layout.clipped.length === 0, v.layout.clipped);
      check(`${name}: no text under 11 px`, v.layout.tiny.length === 0, v.layout.tiny);
      check(`${name}: no horizontal scroll`, v.overflow.scrollWidth <= v.overflow.vw && v.overflow.over.length === 0, v.overflow);
      check(`${name}: header items do not touch`, v.header.length === 0, v.header);
      check(`${name}: list numbers line up across rows`, v.align.length === 0, v.align);
      check(`${name}: live tiles have the same lines`, v.tiles.length === 0, v.tiles);
      check(`${name}: text sits in the vertical middle of its box`, v.vcenter.length === 0, v.vcenter);
      check(`${name}: tap targets at least 44 px`, v.small.length === 0, v.small);
    };
    for (const w of STRESS_WIDTHS) {
      await p.viewport(w, w < 600 ? 800 : 900, w < 900);
      await p.goto(BASE);
      await p.waitFor('document.querySelectorAll("#wall .tile").length === 3 && document.querySelectorAll("#list .row").length === 5', 15000);
      await p.evaluate(SHOW_OLD_UI);
      await sleep(5500); // a second poll: the drop counter grew, so dropped is flagged too
      for (const lang of ['zh', 'en']) {
        await setLang(p, lang);
        await measure(`${w}px ${lang} board`);
        for (const [i, who] of [[0, 'widest'], [1, 'long name']]) {
          await openDrawerOf(p, `document.querySelectorAll("#list .row")[${i}]`);
          await measure(`${w}px ${lang} drawer ${who}`);
          await closeDrawer(p);
        }
      }
      // Settings: the Old UI link is there at every width (the header drops it on narrow phones)
      await p.click(visible('.act-settings'));
      await p.waitFor(`document.getElementById('dlg-settings').open`);
      await sleep(200);
      await measure(`${w}px en settings`);
      const link = await p.evaluate(`(() => { const a = document.getElementById('set-oldui-link'); const r = a.getBoundingClientRect(); return { shown: !!a.offsetParent, href: a.href, h: Math.round(r.height) }; })()`);
      const header = await p.evaluate(`!!document.getElementById('old-ui').offsetParent`);
      const close = await p.evaluate(`(() => { const r = document.getElementById('set-close').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; })()`);
      check(`${w}px: the Settings close button is on screen without scrolling`, close.top >= 0 && close.bottom <= close.vh, close);
      check(`${w}px: Settings links to the old UI`, link.shown && link.href === 'http://127.0.0.1:8124/' && link.h >= 44, link);
      check(`${w}px: the header shows Old UI from 420 px up`, header === (w >= 420), { header });
      await p.press('Escape', 'Escape', 27);
      await p.waitFor(`!document.getElementById('dlg-settings').open`);
    }
    // Ink: in screenshots at 2x, the text of pills, badges, buttons and name strips sits within 1.5 css px of its box's
    // middle (lowercase without descenders sits a little low by nature; more than that is visible)
    out.ink = {};
    const inkCheck = async (name) => {
      const items = await p.evaluate(INK_ITEMS);
      const { data } = await p.send('Page.captureScreenshot', { format: 'png' });
      const img = decodePng(Buffer.from(data, 'base64'));
      const off = items.map((it) => ({ what: it.what, off: inkOffset(img, 2, it) }));
      out.ink[name] = off.map((o) => `${o.what} ${o.off == null ? 'no ink' : o.off.toFixed(2)}`);
      const bad = off.filter((o) => o.off == null || Math.abs(o.off) > 1.5).map((o) => `${o.what} ${o.off == null ? 'no ink found' : (o.off > 0 ? 'low ' : 'high ') + Math.abs(o.off).toFixed(1) + ' px'}`);
      check(`${name}: text ink sits in the middle of pills, badges, buttons and name strips`, (items.length > 0 || name.includes('panel')) && bad.length === 0, bad.length ? bad : 'nothing measured');
      const lines = await p.evaluate(LINE_ITEMS);
      const spreads = lines.map((g) => ({ what: g.what, spread: lineSpread(img, g) }));
      (out.lines ??= {})[name] = spreads.map((g) => `${g.what} ${g.spread == null ? 'no ink' : g.spread.toFixed(2)}`);
      const uneven = spreads.filter((g) => g.spread == null || g.spread > 1.25);
      if (!/settings/.test(name)) check(`${name}: things on one line look level (baselines within 1.25 px, icons on the letters' middle)`, (lines.length > 0 || !name.includes('wall')) && uneven.length === 0, uneven.length ? uneven.map((g) => `${g.what} ${g.spread == null ? 'no ink' : g.spread.toFixed(1) + ' px apart'}`) : 'nothing measured');
    };
    for (const w of [360, 390, 811, 1366]) {
      await p.viewport(w, w < 600 ? 800 : 900, w < 900, 2);
      await p.goto(BASE);
      await p.waitFor('document.querySelectorAll("#wall .tile").length === 3 && document.querySelectorAll("#list .row").length === 5', 15000);
      await sleep(5500);
      for (const lang of ['zh', 'en']) {
        await setLang(p, lang);
        await p.evaluate(`document.querySelector('#list').scrollIntoView()`); await sleep(300);
        await inkCheck(`${w}px ${lang} list ink`);
        await p.evaluate(`window.scrollTo(0, 0)`); await sleep(300);
        await inkCheck(`${w}px ${lang} wall ink`);
        await openDrawerOf(p, `document.querySelectorAll("#list .row")[0]`);
        await inkCheck(`${w}px ${lang} panel ink`);
        await closeDrawer(p);
        await openDrawerOf(p, `document.querySelectorAll("#list .row")[3]`); // offline: the state tally has a note beside it
        await inkCheck(`${w}px ${lang} offline panel ink`);
        await closeDrawer(p);
        await p.click(visible('.act-settings'));
        await p.waitFor(`document.getElementById('dlg-settings').open`);
        await sleep(250);
        await inkCheck(`${w}px ${lang} settings ink`);
        await p.press('Escape', 'Escape', 27);
        await p.waitFor(`!document.getElementById('dlg-settings').open`);
      }
    }
  },

  async quality(p, out, check) {
    out.views = {};
    const measure = async (name) => {
      const v = { overflow: await p.evaluate(OVERFLOW), small: await p.evaluate(SMALL_TARGETS), contrast: await p.evaluate(CONTRAST), header: await p.evaluate(HEADER_CLASH) };
      out.views[name] = v;
      check(`${name}: no horizontal scroll`, v.overflow.scrollWidth <= v.overflow.vw && v.overflow.over.length === 0, v.overflow);
      check(`${name}: header items do not touch`, v.header.length === 0, v.header);
      check(`${name}: tap targets at least 44 px`, v.small.length === 0, v.small);
      check(`${name}: text contrast meets WCAG AA`, v.contrast.length === 0, v.contrast);
    };
    for (const [w, h, mobile] of [[320, 640, true], [360, 800, true], [390, 844, true], [768, 1024, true], [1024, 768, false], [1366, 900, false]]) {
      await p.viewport(w, h, mobile);
      await p.goto(`${BASE}?demo=1`);
      await p.waitFor('document.querySelectorAll("#wall .tile").length === 2', 15000);
      await p.evaluate(SHOW_OLD_UI);
      for (const lang of ['zh', 'en']) {
        await setLang(p, lang);
        await measure(`${w}px ${lang} board`);
        await openDrawerOf(p, 'document.querySelector("#wall .tile")');
        await measure(`${w}px ${lang} drawer`);
        await closeDrawer(p);
      }
      for (const dlg of ['settings', 'new']) {
        await p.click(visible(`.act-${dlg}`));
        await p.waitFor(`document.getElementById('dlg-${dlg}').open`);
        await sleep(200);
        await measure(`${w}px en ${dlg} dialog`);
        await p.press('Escape', 'Escape', 27);
        await p.waitFor(`!document.getElementById('dlg-${dlg}').open`);
      }
    }
    for (const [w, h, mobile] of [[390, 844, true], [1366, 900, false]]) {
      await p.viewport(w, h, mobile);
      await p.goto(BASE);
      await p.waitFor('!!document.querySelector("#sign-in")');
      await measure(`${w}px sign-in`);
    }

    // Keyboard focus is visible on every control the Tab key reaches.
    await p.viewport(1366, 900);
    await p.goto(`${BASE}?demo=1`);
    await p.waitFor('document.querySelectorAll("#wall .tile").length === 2', 15000);
    out.focus = [];
    for (let i = 0; i < 16; i++) {
      await p.press('Tab', 'Tab', 9);
      out.focus.push(await p.evaluate(`(() => { const el = document.activeElement; if (el === document.body) return { el: 'body (end of the tab order)', ring: true }; const cs = getComputedStyle(el);
        return { el: (el.id || el.className || el.tagName).toString().slice(0, 30), outline: cs.outlineStyle + ' ' + cs.outlineWidth, ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; })()`));
    }
    check('every control reached with Tab shows a focus ring', out.focus.every((f) => f.ring), out.focus.filter((f) => !f.ring));

    // Reduced motion: no slide, no blink.
    const motion = () => p.evaluate(`(() => { const tri = document.querySelector('.tri'); tri?.classList.add('blink');
      return { drawer: getComputedStyle(document.getElementById('drawer')).transitionDuration, blink: tri ? getComputedStyle(tri).animationName : 'no warning icon' }; })()`);
    out.motion = await motion();
    await p.media([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    out.reducedMotion = await motion();
    await p.media([]);
    check('animations run by default', out.motion.blink === 'blink' && out.motion.drawer !== '0s', out.motion);
    check('prefers-reduced-motion turns them off', out.reducedMotion.blink === 'none' && out.reducedMotion.drawer.split(',').every((d) => d.trim() === '0s'), out.reducedMotion);

    out.origins = await p.evaluate('[...new Set(performance.getEntriesByType("resource").map((e) => new URL(e.name).origin))]');
    check('demo mode requests nothing outside the page origin', out.origins.every((o) => o === new URL(BASE).origin), out.origins);
  },

  async live(p, out, check) {
    const before = await apiList();
    const health = await (await fetch(`${API}/health`)).json();
    await p.viewport(1366, 900);
    await p.goto(BASE);
    await p.waitFor('!!document.querySelector("#sign-in")');
    out.server = await p.waitFor('document.getElementById("srv").dataset.state !== "wait" && { state: document.getElementById("srv").dataset.state, text: document.getElementById("srv-text").textContent, version: document.getElementById("srv-ver").textContent }');
    check('the header shows the server status and the sls version from /health', out.server.state === 'ok' && out.server.text === '伺服器正常' && out.server.version === `${health.service} ${health.version}`, out.server);
    await p.type('#api-key', 'not-the-key');
    await p.click('document.querySelector("#sign-in button[type=submit]")');
    out.wrongKey = await p.waitFor('document.querySelector("#sign-in .form-error")?.textContent');
    check('a wrong key is refused', out.wrongKey === STRINGS.zh.errRejected, out.wrongKey);
    await p.type('#api-key', key());
    await p.click('document.querySelector("#sign-in button[type=submit]")');
    await p.waitFor('document.body.classList.contains("signed-in") && document.querySelectorAll("#list .row").length > 0');
    check('the key is stored in localStorage', await p.evaluate(`localStorage.getItem('sls-ui.api-key') === ${q(key())}`));

    const description = `drive.mjs ${new Date().toISOString().slice(11, 19)}`;
    await p.click(visible('.act-new'));
    await p.waitFor('document.getElementById("dlg-new").open');
    await p.type('#new-desc', description);
    await p.click('document.getElementById("new-submit")');
    await p.waitFor(`document.getElementById("drawer").classList.contains("open") && document.getElementById("drawer-title").textContent === ${q(description)}`);
    await sleep(450);
    const created = (await apiList()).find((x) => x.description === description && !before.some((b) => b.player === x.player));
    out.created = created && { player: created.player, publisherLength: created.publisher.length };
    check('the API lists the pair created in the dialog', !!created);
    if (!created) return;
    out.drawerNew = await p.evaluate(DRAWER);
    const want = await expectedUrls(p, created, 'zh');
    check('the new pair\'s drawer: five URLs, exact', sameRows(out.drawerNew.rows, want), { shown: out.drawerNew.rows, want });
    check('an idle pair shows no readout', out.drawerNew.readout.length === 0 && /^(離線|檢查中)/.test(out.drawerNew.sub), out.drawerNew.sub);

    const pub = publish(want.find((w) => w.key === 'srt').url);
    try {
      await closeDrawer(p);
      await p.waitFor(`!!${tileOf(created.player)}`, 30000);
      const sparkStart = await p.evaluate('performance.now()');
      const pointsOf = `(${TILES}).find((t) => t.player === ${q(created.player)})?.points ?? -1`;
      const points = [];
      for (let i = 0; i < 4; i++) {
        const n = await p.evaluate(pointsOf);
        points.push(n);
        if (i < 3) await p.waitFor(`(${pointsOf}) > ${n}`, 12000).catch(() => {});
      }
      out.sparkPoints = points;
      // The requests made while waiting: start time (s), HTTP status, path. Explains a sparkline that does not grow.
      out.sparkRequests = await p.evaluate(`performance.getEntriesByType('resource').filter((e) => e.startTime >= ${sparkStart})
        .map((e) => [Math.round((e.startTime - ${sparkStart}) / 100) / 10, e.responseStatus, decodeURIComponent(new URL(e.name).pathname).slice(0, 40)])`);
      out.pageEvents = await p.evaluate('({ hidden: document.hidden, events: window.__events, server: document.getElementById("srv").dataset.state, updated: document.getElementById("updated").textContent })');
      check('the sparkline grows with every poll', points.every((n, i) => i === 0 || n > points[i - 1]), { points, requests: out.sparkRequests, page: out.pageEvents });
      out.tile = (await p.evaluate(TILES)).find((t) => t.player === created.player);
      out.row = (await p.evaluate(ROWS)).find((r) => r.player === created.player);
      check('the list row shows bitrate, RTT, drops and uptime', out.row.state === '直播中' && out.row.cells.every((c) => c !== ''), out.row);

      await openDrawerOf(p, tileOf(created.player));
      out.drawerLive = await p.evaluate(DRAWER);
      const stats = (await (await fetch(want.find((w) => w.key === 'stats').url)).json()).publisher;
      const sent = ['bitrate', 'rtt', 'dropped_pkts', 'uptime', 'latency', 'buffer'].filter((k) => stats?.[k] != null);
      out.statsFields = Object.keys(stats ?? {});
      check('the readout shows each of the six numbers sls sent', out.drawerLive.readout.length === sent.length && sent.length === 6, { readout: out.drawerLive.readout, sent });
      await p.grantClipboard(BASE);
      await p.click('document.querySelector(".crow[data-row=stats] .copy")');
      out.copyLabel = await p.waitFor('document.querySelector(".crow[data-row=stats] .copy-label").textContent === "已複製" && "已複製"', 5000).catch(() => 'not copied');
      out.clipboard = await p.clipboard();
      check('copy NOALBS: the clipboard holds the exact stats URL', out.copyLabel === '已複製' && out.clipboard === want.find((w) => w.key === 'stats').url, { label: out.copyLabel, clip: out.clipboard });
      const copied = await (await fetch(out.clipboard)).json();
      check('the copied stats URL answers with this publisher', copied.status === 'ok' && !!copied.publisher, copied);
      const legacy = await fetch(want.find((w) => w.key === 'legacy').url);
      out.legacy = { deprecation: legacy.headers.get('deprecation'), keys: Object.keys((await legacy.json()).publishers ?? {}) };
      check('the NOALBS before-2.14 URL answers in the legacy format', out.legacy.deprecation === 'true' && out.legacy.keys.includes('live'), out.legacy);
      await setLang(p, 'en');
      out.drawerEn = await p.evaluate(DRAWER);
      out.leftoverEn = leftovers(await p.evaluate(SHOWN_TEXT), 'en');
      check('English on live data', out.drawerEn.sub.startsWith('Live') && out.drawerEn.readout.length === 6 && out.leftoverEn.length === 0, { sub: out.drawerEn.sub, leftover: out.leftoverEn });
      await setLang(p, 'zh');

      // The amber frame follows the rule on every live tile: RTT over 50 ms (rising drops: lib-check).
      out.tiles = await p.evaluate(TILES);
      for (const t of out.tiles) {
        const m = t.metrics.find(([k]) => k === '往返延遲');
        const rtt = Number((m?.[1] ?? '0').replace(/[^0-9.]/g, ''));
        if (rtt > 50) check(`tile ${t.name}: RTT ${rtt} ms has the amber frame`, t.warn && m[2], t);
      }

      await deleteInDrawer(p, created.player);
      out.toast = await p.evaluate('document.getElementById("toast").textContent');
      check('delete removes the pair in sls', !(await apiList()).some((x) => x.player === created.player));
    } finally {
      pub.stop();
      out.publisherLog = pub.log();
    }
    await p.click(visible('.act-logout'));
    await p.waitFor('!!document.querySelector("#sign-in")');
    check('log out removes the key', (await p.evaluate('localStorage.getItem("sls-ui.api-key")')) === null);
  },

  async special(p, out, check) {
    const stamp = Date.now();
    const odd = { description: '<img src=x onerror="window.__xss=1"> & "quotes"', publisher: `live test/#?&=%+é ${stamp}`, player: `play test/#?&=%+é ${stamp}` };
    out.create = (await apiCall('POST', '/api/stream-ids', odd)).status;
    check('pair with odd IDs created over the API', out.create === 200, out.create);
    let pub = null;
    try {
      await p.viewport(1366, 900);
      await signIn(p);
      await p.waitFor(`!!${rowOf(odd.player)}`);
      out.row = (await p.evaluate(ROWS)).find((r) => r.player === odd.player);
      check('the description is shown as text', out.row.name === odd.description, out.row.name);
      check('no markup from the description reached the page', (await p.evaluate('document.querySelectorAll("#list img, #wall img, #drawer img").length')) === 0 && !(await p.evaluate('window.__xss === 1')));
      await openDrawerOf(p, rowOf(odd.player));
      out.drawer = await p.evaluate(DRAWER);
      const want = await expectedUrls(p, odd, 'zh');
      check('IDs are URL-encoded in all five URLs', sameRows(out.drawer.rows, want) && want.every((w) => !w.url.includes(' ') && !w.url.includes('#')), out.drawer.rows);
      pub = publish(want.find((w) => w.key === 'srt').url, 60);
      await closeDrawer(p);
      out.live = await p.waitFor(`!!${tileOf(odd.player)}`, 30000).catch(() => false);
      check('the encoded SRT URL publishes and the tile appears', out.live === true);
      pub.stop();
      await openDrawerOf(p, rowOf(odd.player));
      await deleteInDrawer(p, odd.player);
    } finally {
      pub?.stop();
      if ((await apiList()).some((x) => x.player === odd.player)) await apiCall('DELETE', `/api/stream-ids/${encodeURIComponent(odd.player)}`);
    }
    check('the odd pair was deleted through the drawer', out.live !== undefined && !(await apiList()).some((x) => x.player === odd.player));
  },

  // Poll cadence from the browser's own resource timing.
  async cadence(p, out, check) {
    await p.viewport(1366, 900);
    await signIn(p);
    const players = (await p.evaluate(ROWS)).map((r) => r.player);
    await sleep(2000);
    const t0 = await p.evaluate('performance.now()');
    await sleep(20500);
    out.per = await p.evaluate(`(() => { const per = {}; for (const e of performance.getEntriesByType('resource')) {
      if (e.startTime < ${t0}) continue; const u = new URL(e.name); const k = u.pathname.startsWith('/stats/') ? decodeURIComponent(u.pathname.slice(7)) : u.pathname;
      per[k] = (per[k] ?? 0) + 1; } return per; })()`);
    check('every pair is asked for stats every 5 s (4 or 5 times in 20 s)', players.every((pl) => [4, 5].includes(out.per[pl])), out.per);
    check('/health is asked as often', [4, 5].includes(out.per['/health']), out.per['/health']);
    check('the pair list is not polled', !out.per['/api/stream-ids'], out.per['/api/stream-ids']);
  },

  // Use up the 300/min stats budget of this IP, then watch the page pause and recover.
  async ratelimit(p, out, check) {
    await p.viewport(1366, 900);
    await signIn(p);
    await p.waitFor('document.querySelectorAll("#wall .tile").length > 0', 20000);
    const player = (await p.evaluate(TILES))[0].player;
    const statuses = {};
    const started = Date.now();
    for (let i = 0; i < 330; i++) {
      const r = await fetch(`${API}/stats/${encodeURIComponent(player)}`);
      statuses[r.status] = (statuses[r.status] ?? 0) + 1;
      await r.arrayBuffer();
    }
    out.flood = { statuses, ms: Date.now() - started };
    out.toast = await p.waitFor(`document.getElementById('toast').classList.contains('show') && document.getElementById('toast').textContent === ${q(STRINGS.zh.rateStats)} && document.getElementById('toast').textContent`, 15000).catch(() => null);
    check('the page says the stats limit was reached', out.toast === STRINGS.zh.rateStats, out.toast);
    out.tilesDuring = (await p.evaluate(TILES)).length;
    check('live tiles keep their last numbers while paused', out.tilesDuring > 0, out.tilesDuring);
    const stamp = await p.evaluate('document.getElementById("updated").textContent');
    out.recoveredAfterS = Math.round((await p.waitFor(`document.getElementById("updated").textContent !== ${q(stamp)} && Date.now()`, 90000).catch(() => 0) - started) / 1000);
    check('polling resumes after the limit window', out.recoveredAfterS > 0, out.recoveredAfterS);
  },

  // A plain-HTTP page on a non-loopback address is not a secure context: no Clipboard API.
  async lan(p, out, check) {
    await p.viewport(1366, 900);
    await signIn(p);
    out.secureContext = await p.evaluate('window.isSecureContext');
    check('UI_URL is not a secure context', out.secureContext === false, out.secureContext);
    await openDrawerOf(p, 'document.querySelector("#list .row")');
    await p.evaluate(`window.__copied = null; document.addEventListener('copy', (e) => { const t = e.target; window.__copied = t && 'value' in t ? t.value.slice(t.selectionStart, t.selectionEnd) : String(getSelection()); }, { capture: true, once: true }); true`);
    const url = await p.evaluate('document.querySelector(".crow[data-row=srt] .copy").dataset.copy');
    await p.click('document.querySelector(".crow[data-row=srt] .copy")');
    out.label = await p.waitFor('document.querySelector(".crow[data-row=srt] .copy-label").textContent !== "複製" && document.querySelector(".crow[data-row=srt] .copy-label").textContent', 5000).catch(() => null);
    out.copied = await p.evaluate('window.__copied');
    check('the selection copy carries the exact URL and the button says 已複製', out.label === '已複製' && out.copied === url, { label: out.label, copied: out.copied, url });
  },

  async screens(p, out, check) {
    await signIn(p);
    await setLang(p, 'zh');
    await p.viewport(1366, 900);
    await p.waitFor('document.querySelectorAll("#wall .tile").length >= 2', 30000);
    await p.waitFor(`(${TILES}).every((t) => t.points >= 20)`, 150000); // close to two minutes of history
    out.tiles = await p.evaluate(TILES);
    out.shots = [await p.shot('desktop.png', { width: 1366, height: 900 })];
    out.shots.push(await p.shot('phone.png', { width: 390, height: 844, mobile: true, dpr: 2 }));
    await p.viewport(1366, 900);
    await sleep(500);
    const target = out.tiles.find((t) => t.warn) ?? out.tiles[0];
    await openDrawerOf(p, tileOf(target.player));
    out.drawer = await p.evaluate(DRAWER);
    out.shots.push(await p.shot('drawer.png', { width: 1366, height: 900 }));
    check('screenshots taken with two live pairs and the drawer open', out.tiles.length >= 2 && out.drawer.rows.length === 5, out.tiles.map((t) => t.name));
  },

  async oldui(p, out, check) {
    if (!IMAGE) throw new Error('set IMAGE to the sls-web-ui image to test');
    const cases = [
      { name: 'no profile', env: {}, want: '' },
      { name: 'COMPOSE_PROFILES=legacy-ui', env: { COMPOSE_PROFILES: 'legacy-ui' }, want: '8124' },
      { name: 'profile list and LEGACY_UI_PORT', env: { COMPOSE_PROFILES: 'monitoring, legacy-ui', LEGACY_UI_PORT: '9124' }, want: '9124' },
      { name: 'a different profile', env: { COMPOSE_PROFILES: 'legacy-uix,ui', LEGACY_UI_PORT: '9124' }, want: '' },
      { name: 'bad LEGACY_UI_PORT', env: { COMPOSE_PROFILES: 'legacy-ui', LEGACY_UI_PORT: '81a' }, want: null },
    ];
    out.cases = [];
    await p.viewport(1366, 900);
    for (const [i, c] of cases.entries()) {
      const name = `sls-web-ui-oldui-${process.pid}-${i}`;
      const env = Object.entries({ API_BASE: API, ...c.env }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
      docker('run', '-d', '--name', name, '--read-only', '--tmpfs', '/tmp', '-p', '127.0.0.1::3000', ...env, IMAGE);
      const result = { name: c.name };
      try {
        if (c.want === null) {
          await sleep(1500);
          result.state = docker('inspect', '-f', '{{.State.Status}} {{.State.ExitCode}}', name).out;
          result.log = docker('logs', name).err.slice(0, 200);
          check(`${c.name}: the container refuses to start`, result.state.startsWith('exited') && !result.state.endsWith(' 0') && result.log.includes('LEGACY_UI_PORT'), result);
          continue;
        }
        const ui = `http://127.0.0.1:${docker('port', name, '3000/tcp').out.split('\n')[0].split(':').pop()}/`;
        let config = '';
        for (let t = 0; t < 30 && !config.includes('legacyUiPort'); t++) { await sleep(300); config = await fetch(`${ui}config.js`).then((r) => r.text(), () => ''); }
        result.legacyUiPort = config.match(/"legacyUiPort": "([^"]*)"/)?.[1] ?? null;
        check(`${c.name}: config.js legacyUiPort is "${c.want}"`, result.legacyUiPort === c.want, result);
        await p.goto(ui);
        await p.waitFor('!!document.querySelector("#sign-in")');
        result.link = await p.evaluate('({ shown: !document.getElementById("old-ui").hidden && document.getElementById("old-ui").offsetParent !== null, href: document.getElementById("old-ui").getAttribute("href"), text: document.getElementById("old-ui").textContent })');
        if (c.want) {
          check(`${c.name}: the header links to the old UI on port ${c.want}`, result.link.shown && result.link.href === `http://127.0.0.1:${c.want}/` && result.link.text === '舊版介面', result.link);
          await setLang(p, 'en');
          result.linkEn = await p.evaluate('document.getElementById("old-ui").textContent');
          check(`${c.name}: the link reads Old UI in English`, result.linkEn === 'Old UI', result.linkEn);
          await setLang(p, 'zh');
        } else {
          check(`${c.name}: no Old UI link`, !result.link.shown, result.link);
        }
        await signIn(p, ui);
        await p.click(visible('.act-settings'));
        await p.waitFor('document.getElementById("dlg-settings").open');
        result.settings = await p.evaluate('document.getElementById("set-oldui").textContent');
        check(`${c.name}: Settings lists the old UI port as ${c.want || '關閉'}`, result.settings === (c.want || STRINGS.zh.off), result.settings);
        await p.press('Escape', 'Escape', 27);
      } finally {
        out.cases.push(result);
        docker('rm', '-f', name);
      }
    }
  },

  // Pixel parity: the same states of the page, rendered from fixed data and a frozen clock, saved as PNGs to
  // PARITY_OUT. With PARITY_BASE set, every PNG must equal the one of the same name there, pixel for pixel.
  async parity(p, out, check) {
    const dir = process.env.PARITY_OUT;
    if (!dir) throw new Error('set PARITY_OUT to the directory for the screenshots');
    fs.mkdirSync(dir, { recursive: true });
    const base = process.env.PARITY_BASE;
    const stand = stressApi();
    const first = new Map(); // every URL keeps its first answer, so a later poll changes nothing
    const answer = (url) => { if (!first.has(url)) first.set(url, stand(url)); return first.get(url); };
    let down = false;
    const cors = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
      { name: 'Access-Control-Allow-Methods', value: 'GET, POST, DELETE, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }];
    const reply = (method, params) => p.send(method, params).catch((e) => { if (!/Invalid InterceptionId/.test(e.message)) throw e; });
    p.on('Fetch.requestPaused', ({ requestId, request }) => {
      if (down) return reply('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' });
      if (request.method === 'OPTIONS') return reply('Fetch.fulfillRequest', { requestId, responseCode: 204, responseHeaders: cors });
      const body = answer(request.url);
      if (!body) return reply('Fetch.continueRequest', { requestId });
      reply('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: cors, body: Buffer.from(JSON.stringify(body)).toString('base64') });
    });
    await p.send('Fetch.enable', { patterns: ['*/health', '*/api/stream-ids*', '*/stats/*'].map((urlPattern) => ({ urlPattern, requestStage: 'Request' })) });
    await p.send('Page.setBypassCSP', { enabled: true });
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const T = Date.UTC(2026, 11, 12, 3, 4, 5); const R = Date;
      class D extends R { constructor(...a) { if (a.length) super(...a); else super(T); } static now() { return T; } }
      window.Date = D;
      document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style');
        s.textContent = '*, *::before, *::after { caret-color: transparent !important; }'; document.head.append(s); });
    })();` });
    await p.media([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

    const open = async (w, lang, key) => {
      await p.goto(BASE);
      await p.evaluate(`localStorage.clear(); localStorage.setItem('sls-ui.lang', ${q(lang)}); ${key ? `localStorage.setItem('sls-ui.api-key', 'parity');` : ''} true`);
      await p.goto(BASE);
    };
    // PARITY_PARTIAL=1: a build whose wall and list are not done yet; wait for the first poll only.
    const board = async () => {
      await p.waitFor(process.env.PARITY_PARTIAL ? 'document.getElementById("updated").textContent !== ""'
        : 'document.querySelectorAll("#wall .tile").length === 3 && document.querySelectorAll("#list .row").length === 5'
        + ' && document.getElementById("updated").textContent !== "" && [...document.querySelectorAll("#wall .tile .big")].every((b) => b.textContent.trim() !== "")', 15000);
      await sleep(300);
    };
    const shot = async (name, full = false) => {
      await p.evaluate('document.activeElement?.blur?.(); true');
      await sleep(250);
      // a capture counts once two in a row agree: a first frame can still be mid-raster
      let data = (await p.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full })).data;
      for (let tries = 0; tries < 8; tries++) {
        await sleep(200);
        const again = (await p.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full })).data;
        if (again === data) break;
        data = again;
      }
      const file = `${name}.png`;
      const buf = Buffer.from(data, 'base64');
      fs.writeFileSync(path.join(dir, file), buf);
      const dom = await p.evaluate(REGIONS);
      fs.writeFileSync(path.join(dir, `${name}.dom.json`), JSON.stringify(dom, null, 1));
      if (!base) return;
      const wantDom = path.join(base, `${name}.dom.json`);
      if (fs.existsSync(wantDom)) {
        const was = JSON.parse(fs.readFileSync(wantDom, 'utf8'));
        for (const region of Object.keys(was)) {
          const a = was[region] ?? ''; const b = dom[region] ?? '';
          let i = 0; while (i < a.length && a[i] === b[i]) i++;
          check(`${name}: ${region} has the same DOM`, a === b, a === b ? undefined : { at: i, base: a.slice(Math.max(0, i - 120), i + 200), now: b.slice(Math.max(0, i - 120), i + 200) });
        }
      }
      const want = path.join(base, file);
      if (!fs.existsSync(want)) return check(`${name}: matches the baseline`, false, 'no baseline file');
      const a = decodePng(fs.readFileSync(want)); const b = decodePng(buf);
      if (a.w !== b.w || a.h !== b.h || a.ch !== b.ch) return check(`${name}: matches the baseline`, false, { base: [a.w, a.h], now: [b.w, b.h] });
      // Chrome's raster of an unchanged page is not exact: re-runs on the same build differ on a few edge pixels of
      // rounded shapes by up to 12 levels per channel. A pixel counts as different above 24 levels.
      let diff = 0; let faint = 0;
      for (let i = 0; i < a.px.length; i += a.ch) {
        let d = 0; for (let k = 0; k < a.ch; k++) d = Math.max(d, Math.abs(a.px[i + k] - b.px[i + k]));
        if (d > 24) diff++; else if (d > 0) faint++;
      }
      check(`${name}: matches the baseline`, diff === 0, `${diff} pixels differ (${faint} more within 24 levels)`);
    };

    // PARITY_ONLY=settings,new runs those states only. Every state runs on its own: one that fails to
    // reach its view is recorded and the next state starts from a fresh page.
    const only = process.env.PARITY_ONLY ? process.env.PARITY_ONLY.split(',') : null;
    const state = async (name, steps) => {
      if (only && !only.some((s) => name.endsWith(`-${s}`))) return;
      try { await steps(); out.shots.push(name); } catch (e) { check(`${name}: reached`, false, String(e.message ?? e).slice(0, 300)); }
      down = false;
    };
    const signedIn = async (w, lang) => { await open(w, lang, true); await board(); };
    out.shots = [];
    for (const [w, h, mobile] of [[390, 844, true], [1366, 900, false]]) {
      await p.viewport(w, h, mobile);
      for (const lang of ['zh', 'en']) {
        const at = `${w}-${lang}`;
        await state(`${at}-signin`, async () => {
          await open(w, lang, false);
          await p.waitFor('!!document.querySelector("#sign-in") && document.getElementById("srv").dataset.state !== "wait"');
          await shot(`${at}-signin`);
        });
        await state(`${at}-board`, async () => { await signedIn(w, lang); await shot(`${at}-board`, true); });
        await state(`${at}-drawer`, async () => {
          await signedIn(w, lang);
          await openDrawerOf(p, 'document.querySelectorAll("#list .row")[0]');
          await shot(`${at}-drawer`);
        });
        await state(`${at}-confirm`, async () => {
          await signedIn(w, lang);
          await openDrawerOf(p, 'document.querySelectorAll("#list .row")[0]');
          await p.click('document.querySelector("[data-del]")');
          await p.waitFor('!!document.querySelector(".confirm")');
          await shot(`${at}-confirm`);
        });
        await state(`${at}-settings`, async () => {
          await signedIn(w, lang);
          await p.click(visible('[data-act=settings]'));
          await p.waitFor('document.getElementById("dlg-settings").open');
          await sleep(300);
          await shot(`${at}-settings`);
        });
        await state(`${at}-new`, async () => {
          await signedIn(w, lang);
          await p.click(visible('[data-act=new]'));
          await p.waitFor('document.getElementById("dlg-new").open');
          await sleep(300);
          await shot(`${at}-new`);
        });
        await state(`${at}-unreachable`, async () => {
          down = true;
          await open(w, lang, true);
          await p.waitFor('!!document.querySelector("#unreachable") && document.getElementById("srv").dataset.state !== "wait"', 20000);
          await sleep(300);
          await shot(`${at}-unreachable`);
        });
      }
    }
    if (!only) check('every state was captured', out.shots.length === 28, out.shots);
  },

  async unreachable(p, out, check) {
    if (!IMAGE) throw new Error('set IMAGE to the sls-web-ui image to test');
    // A port that was free a moment ago: connection refused, as for an sls that is down.
    // (Ports like 9 are blocked by Chrome itself with ERR_UNSAFE_PORT, which is a different failure.)
    const closedPort = await new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
    const deadApi = `http://127.0.0.1:${closedPort}`;
    const name = `sls-web-ui-unreachable-${process.pid}`;
    docker('run', '-d', '--name', name, '--read-only', '--tmpfs', '/tmp', '-p', '127.0.0.1::3000', '-e', `API_BASE=${deadApi}`, IMAGE);
    try {
      const ui = `http://127.0.0.1:${docker('port', name, '3000/tcp').out.split('\n')[0].split(':').pop()}/`;
      await sleep(1500);
      await p.viewport(390, 844, true);
      await p.goto(ui);
      out.note = await p.waitFor('document.querySelector("#sign-in .note")?.textContent', 15000);
      out.server = await p.evaluate('document.getElementById("srv").dataset.state');
      check('sign-in says the API does not answer; the header says the server is down', out.note.includes(deadApi) && out.server === 'down', { note: out.note, server: out.server });
      await p.evaluate('localStorage.setItem("sls-ui.api-key", "stored-key-placeholder")');
      await p.goto(ui);
      out.view = await p.waitFor('document.querySelector("#unreachable")?.textContent', 15000);
      check('a stored key with no API shows the not-reachable view', out.view.includes(deadApi), out.view);
      await p.click('document.querySelector("#unreachable .btn-primary")');
      await p.waitFor('!!document.querySelector("#unreachable")', 15000);
      await p.click('document.querySelector("#unreachable a.btn")');
      await p.waitFor('document.querySelectorAll("#list .row").length === 4', 15000);
      out.demoUrl = await p.evaluate('location.search');
      check('the demo link opens demo mode', out.demoUrl === '?demo=1', out.demoUrl);
    } finally {
      docker('rm', '-f', name);
    }
  },
};

const phase = process.argv[2];
const OUT_DIR = process.env.VERIFY_OUT ?? VERIFY; // where results-<phase>.json and fail-<phase>.png go
fs.mkdirSync(OUT_DIR, { recursive: true });
if (!phases[phase]) throw new Error(`unknown phase ${phase}; one of ${Object.keys(phases).join(', ')}`);
const page = await launch();
const out = { phase, at: new Date().toISOString(), checks: {} };
const failures = [];
const check = (name, ok, detail) => {
  out.checks[name] = ok ? 'ok' : { fail: detail ?? true };
  if (!ok) failures.push(name);
};
try {
  await phases[phase](page, out, check);
} catch (e) {
  failures.push('exception');
  out.error = String(e.stack ?? e);
  try { await page.send('Page.captureScreenshot', { format: 'png' }).then(({ data }) => fs.writeFileSync(path.join(OUT_DIR, `fail-${phase}.png`), Buffer.from(data, 'base64'))); } catch { /* best effort */ }
} finally {
  try { out.pageEvents ??= await page.evaluate('window.__events ?? []'); } catch { /* page gone */ }
  out.console = page.consoleLines;
  await page.close();
}
out.ok = failures.length === 0;
out.failures = failures;
const text = JSON.stringify(out, null, 2).split(key()).join('<redacted>');
fs.writeFileSync(path.join(OUT_DIR, `results-${phase}.json`), text);
console.log(text);
process.exit(out.ok ? 0 : 1);
