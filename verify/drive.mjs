// Drives the UI in headless Chrome over the DevTools protocol (Node 22, no dependencies).
// Usage: node drive.mjs demo|live|srtla|special|finish|unreachable|container
// Reads the admin key from ./.key and never prints it. Results go to results-<phase>.json,
// screenshots to ../docs/screens/.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const VERIFY = path.dirname(new URL(import.meta.url).pathname);
const SHOTS = path.join(VERIFY, '../docs/screens');
const BASE = process.env.UI_URL ?? 'http://127.0.0.1:18123/';
const API = process.env.API_URL ?? 'http://127.0.0.1:8080';
const KEY_FILE = path.join(VERIFY, '.key');
const STATE = path.join(VERIFY, 'state.json'); // IDs created by earlier phases
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = JSON.stringify;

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
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
    } else if (msg.method) listeners.forEach((fn) => fn(msg));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const i = ++id;
    pending.set(i, { resolve, reject });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const close = async () => {
    try { ws.close(); } catch { /* gone */ }
    const exited = new Promise((resolve) => proc.once('exit', resolve));
    proc.kill('SIGKILL');
    await exited;
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const consoleLines = [];
  listeners.push((m) => {
    if (m.method === 'Runtime.consoleAPICalled') consoleLines.push(`console.${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
    if (m.method === 'Runtime.exceptionThrown') consoleLines.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    if (m.method === 'Log.entryAdded') consoleLines.push(`log.${m.params.entry.level}: ${m.params.entry.text} ${m.params.entry.url ?? ''}`.trim());
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');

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
  const page = {
    consoleLines, evaluate, waitFor, viewport, send, close,
    async goto(url) {
      await send('Page.navigate', { url });
      await sleep(300);
      await waitFor('document.readyState === "complete"');
    },
    scheme: (value) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }),
    click: (sel) => evaluate(`(() => { const el = document.querySelector(${q(sel)}); if (!el) throw new Error('missing ' + ${q(sel)}); el.click(); return true; })()`),
    // A click Chrome treats as user-initiated (needed for clipboard writes).
    async gestureClick(expr) {
      const r = await send('Runtime.evaluate', { expression: `(${expr}).click()`, userGesture: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`gestureClick: ${r.exceptionDetails.exception?.description}`);
    },
    async type(sel, text) {
      await evaluate(`(() => { const el = document.querySelector(${q(sel)}); el.focus(); el.select(); return true; })()`);
      await send('Input.insertText', { text });
    },
    // Full-page screenshot: grow the viewport to the page height so every card is on screen and polled.
    async shot(name, { width, mobile = false, dpr = 1, settle = 2600 } = {}) {
      await viewport(width, 800, mobile, dpr);
      await sleep(300);
      let height = await evaluate('document.documentElement.scrollHeight');
      await viewport(width, height, mobile, dpr);
      await sleep(settle);
      const now = await evaluate('document.documentElement.scrollHeight');
      if (now !== height) { height = now; await viewport(width, height, mobile, dpr); await sleep(400); }
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, name), Buffer.from(data, 'base64'));
      return `${name} (${width}x${height} css px, dpr ${dpr})`;
    },
  };
  return page;
}

const key = () => (fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, 'utf8').trim() : '\u0000no key file');
const apiList = async () => (await (await fetch(`${API}/api/stream-ids`, { headers: { Authorization: `Bearer ${key()}` } })).json()).data;
const state = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {});
const saveState = (s) => fs.writeFileSync(STATE, JSON.stringify({ ...state(), ...s }, null, 2));

function publish(url, secs = 150) {
  const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'warning', '-nostdin', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', String(secs),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-b:v', '1500k', '-maxrate', '1500k', '-bufsize', '3000k', '-g', '30',
    '-c:a', 'aac', '-b:a', '96k', '-f', 'mpegts', url], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let log = '';
  proc.stderr.on('data', (d) => (log += d));
  proc.unref();
  return { pid: proc.pid, log: () => log };
}

// Card helpers, evaluated in the page. A card is found by its "Player ID" row.
const cardExpr = (player) => `[...document.querySelectorAll('article.pair')].find((a) => [...a.querySelectorAll('.link')].some((l) => l.querySelector('.label').textContent === 'Player ID' && l.querySelector('code').textContent === ${q(player)}))`;
const cardInfo = (player) => `(() => { const a = ${cardExpr(player)}; if (!a) return null; return {
  title: a.querySelector('h3').textContent, badge: a.querySelector('.badge').textContent,
  links: Object.fromEntries([...a.querySelectorAll('.link')].map((l) => [l.querySelector('.label').textContent, l.querySelector('code').textContent])),
  metrics: Object.fromEntries([...a.querySelectorAll('.metrics div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])),
  peers: [...a.querySelectorAll('.peers tbody tr')].map((r) => [...r.cells].map((c) => c.textContent)) }; })()`;

async function createViaUi(p, { description, publisher, player }) {
  await p.waitFor('!!document.querySelector(".list-head")');
  if (!(await p.evaluate('!!document.querySelector("#create")'))) await p.click('.list-head button.primary');
  await p.waitFor('!!document.querySelector("#create")');
  await p.type('#create input[name=description]', description);
  if (publisher) await p.type('#create input[name=publisher]', publisher);
  if (player) await p.type('#create input[name=player]', player);
  const ids = await p.evaluate('({ publisher: document.querySelector("#create input[name=publisher]").value, player: document.querySelector("#create input[name=player]").value })');
  await p.click('#create button[type=submit]');
  await p.waitFor(`!!${cardExpr(ids.player.trim())}`);
  return { publisher: ids.publisher.trim(), player: ids.player.trim() };
}

// Cards are polled only while on screen, so bring the card into view before waiting on its stats.
const reveal = (p, player) => p.evaluate(`${cardExpr(player)}.scrollIntoView({ block: 'center' })`);

async function deleteViaUi(p, player) {
  const btn = `${cardExpr(player)}.querySelector('footer button')`;
  await p.evaluate(`${btn}.click()`);
  const armedText = await p.evaluate(`${btn}.textContent`);
  await p.evaluate(`${btn}.click()`);
  await p.waitFor(`!${cardExpr(player)}`);
  return armedText;
}

async function signInViaUi(p) {
  await p.goto(BASE);
  await p.waitFor('!!document.querySelector("#sign-in")');
  await p.type('#sign-in input[name=api-key]', key());
  await p.click('#sign-in button[type=submit]');
  await p.waitFor('!!document.querySelector(".list-head")');
}

const phases = {
  async demo(p, out) {
    await p.scheme('light');
    await p.viewport(1280, 900);
    await p.goto(`${BASE}?demo=1`);
    await p.waitFor('document.querySelectorAll("article.pair").length === 3');
    await p.waitFor('[...document.querySelectorAll(".badge")].filter((b) => b.textContent === "Live").length === 2');
    out.page = await p.evaluate(`({ banner: !document.getElementById('banner').hidden, logout: document.getElementById('btn-logout').textContent,
      badges: [...document.querySelectorAll('.badge')].map((b) => b.textContent), peerRows: document.querySelectorAll('.peers tbody tr').length,
      labels: [...document.querySelector('article.pair').querySelectorAll('.link .label')].map((x) => x.textContent) })`);
    out.shots = [await p.shot('demo-desktop-light.png', { width: 1280 })];
    await p.scheme('dark');
    out.shots.push(await p.shot('demo-desktop-dark.png', { width: 1280 }));
    out.shots.push(await p.shot('demo-phone-dark.png', { width: 390, mobile: true, dpr: 2 }));
    await p.scheme('light');
    out.shots.push(await p.shot('demo-phone-light.png', { width: 390, mobile: true, dpr: 2 }));
    await p.viewport(1280, 900);
    const ids = await createViaUi(p, { description: 'Created in demo by the test' });
    out.afterCreate = await p.evaluate('document.querySelectorAll("article.pair").length');
    out.armedText = await deleteViaUi(p, ids.player);
    out.afterDelete = await p.evaluate('document.querySelectorAll("article.pair").length');
    await p.click('#btn-settings');
    out.settings = await p.evaluate('[...document.querySelectorAll("#settings dt")].map((dt) => dt.textContent + " = " + dt.nextElementSibling.textContent)');
    out.shots.push(await p.shot('demo-settings-phone.png', { width: 390, mobile: true, dpr: 2 }));
  },

  async live(p, out) {
    await p.scheme('light');
    await p.viewport(1280, 900);
    await p.goto(BASE);
    await p.waitFor('!!document.querySelector("#sign-in")');
    out.shots = [await p.shot('live-signin-desktop.png', { width: 1280, settle: 500 })];
    await p.type('#sign-in input[name=api-key]', 'not-the-key');
    await p.click('#sign-in button[type=submit]');
    out.wrongKey = await p.waitFor('document.querySelector("#sign-in .error")?.textContent');
    await p.type('#sign-in input[name=api-key]', key());
    await p.click('#sign-in button[type=submit]');
    await p.waitFor('!!document.querySelector(".list-head")');
    out.keyStored = await p.evaluate(`localStorage.getItem('sls-ui.api-key') === ${q(key())}`);
    out.version = await p.waitFor('document.getElementById("version").textContent');
    const pair = await createViaUi(p, { description: 'SRT test pair' });
    out.apiAfterCreate = (await apiList()).filter((x) => x.player === pair.player);
    const info = await p.evaluate(cardInfo(pair.player));
    out.linksShown = info.links;
    const pub = publish(info.links['SRT publish']);
    saveState({ srtPair: pair, srtPublisherPid: pub.pid });
    await p.waitFor(`(() => { const i = ${cardInfo(pair.player)}; return i && i.badge === 'Live' && i.metrics.Bitrate && !i.metrics.Bitrate.startsWith('0 ') && i.metrics.Bitrate !== '–'; })()`, 30000);
    await sleep(4500);
    out.liveCard = await p.evaluate(cardInfo(pair.player));
    out.statsFromApi = await (await fetch(info.links['Stats (NOALBS)'])).json();
    const legacy = await fetch(info.links['Stats, legacy (NOALBS < 2.14)']);
    out.legacyStats = { deprecation: legacy.headers.get('deprecation'), body: await legacy.json() };
    const play = spawnSync('timeout', ['20', 'ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', info.links['SRT play']], { encoding: 'utf8' });
    out.playProbe = { exit: play.status, streams: play.stdout ? JSON.parse(play.stdout).streams : null, err: play.stderr.slice(0, 400) };
    out.shots.push(await p.shot('live-desktop.png', { width: 1280 }));
    out.shots.push(await p.shot('live-phone.png', { width: 390, mobile: true, dpr: 2 }));
    out.publisherLog = pub.log().slice(0, 600);
  },

  async srtla(p, out) {
    await signInViaUi(p);
    await p.viewport(1280, 900);
    const pair = await createViaUi(p, { description: 'SRTLA test pair (2 links)' });
    await reveal(p, pair.player);
    const pub = publish(`srt://127.0.0.1:16000?streamid=${encodeURIComponent(pair.publisher)}`);
    saveState({ srtlaPair: pair, srtlaPublisherPid: pub.pid });
    await p.waitFor(`(() => { const i = ${cardInfo(pair.player)}; return i && i.badge === 'Live' && i.peers.length >= 2; })()`, 40000);
    await sleep(4500);
    out.card = await p.evaluate(cardInfo(pair.player));
    out.statsFromApi = await (await fetch(out.card.links['Stats (NOALBS)'])).json();
    out.shots = [await p.shot('live-srtla-desktop.png', { width: 1280 }), await p.shot('live-srtla-phone.png', { width: 390, mobile: true, dpr: 2 })];
    await p.scheme('dark');
    out.shots.push(await p.shot('live-desktop-dark.png', { width: 1280 }));
    await p.scheme('light');
    out.publisherLog = pub.log().slice(0, 600);
  },

  async special(p, out) {
    await signInViaUi(p);
    const odd = { description: '<img src=x onerror="window.__xss=1"> & "quotes"', publisher: 'live test/#?&=%+é', player: 'play test/#?&=%+é' };
    const pair = await createViaUi(p, odd);
    await reveal(p, pair.player);
    out.ids = pair;
    out.apiHasPair = (await apiList()).some((x) => x.player === odd.player && x.publisher === odd.publisher && x.description === odd.description);
    await p.waitFor(`${cardInfo(pair.player)}.badge === 'Offline'`, 10000);
    out.card = await p.evaluate(cardInfo(pair.player));
    out.titleIsLiteral = out.card.title === odd.description;
    out.injectedImg = await p.evaluate('document.querySelectorAll("article.pair img").length');
    out.xssFlag = await p.evaluate('window.__xss === 1');
    const pub = publish(out.card.links['SRT publish'], 40);
    saveState({ specialPublisherPid: pub.pid });
    try {
      await p.waitFor(`${cardInfo(pair.player)}.badge === 'Live'`, 20000);
      out.liveWithEncodedId = true;
    } catch {
      out.liveWithEncodedId = false;
    }
    out.publisherLog = pub.log().slice(0, 600);
    process.kill(-pub.pid, 'SIGTERM');
    await sleep(1500);
    out.armedText = await deleteViaUi(p, pair.player);
    out.apiStillHasPair = (await apiList()).some((x) => x.player === odd.player);
  },

  async finish(p, out) {
    const s = state();
    for (const pid of [s.srtPublisherPid, s.srtlaPublisherPid]) { try { process.kill(-pid, 'SIGTERM'); } catch { /* ended */ } }
    await sleep(2000);
    await signInViaUi(p);
    await reveal(p, s.srtPair.player);
    await p.waitFor(`${cardInfo(s.srtPair.player)}.badge === 'Offline'`, 15000);
    out.offlineAfterStop = await p.evaluate(cardInfo(s.srtPair.player));
    out.armedText = await deleteViaUi(p, s.srtPair.player);
    out.status = await p.evaluate('document.getElementById("status").textContent');
    out.apiAfterDelete = (await apiList()).map((x) => x.player);
    out.deletedGone = !out.apiAfterDelete.includes(s.srtPair.player);
    await p.click('#btn-logout');
    await p.waitFor('!!document.querySelector("#sign-in")');
    out.keyAfterLogout = await p.evaluate('localStorage.getItem("sls-ui.api-key")');
    out.status2 = await p.evaluate('document.getElementById("status").textContent');
  },

  // Final live screenshots: one SRT publisher, one SRTLA publisher (via srtla_send on 127.0.0.1:16000), one idle pair.
  async screens(p, out) {
    await p.scheme('light');
    await p.viewport(1280, 900);
    await signInViaUi(p);
    const existing = await p.evaluate('[...document.querySelectorAll(".link")].filter((l) => l.querySelector(".label").textContent === "Player ID").map((l) => l.querySelector("code").textContent)');
    for (const player of existing) await deleteViaUi(p, player);
    const srtla = await createViaUi(p, { description: 'Backpack: Moblin over SRTLA, two links' });
    const srt = await createViaUi(p, { description: 'Studio PC: OBS over SRT' });
    await createViaUi(p, { description: '' });
    const srtInfo = await p.evaluate(cardInfo(srt.player));
    const pubs = [publish(srtInfo.links['SRT publish'], 240), publish(`srt://127.0.0.1:16000?streamid=${encodeURIComponent(srtla.publisher)}`, 240)];
    saveState({ screensPids: pubs.map((x) => x.pid), screensPairs: { srt, srtla } });
    await p.viewport(1280, 2400);
    await p.waitFor(`(() => { const a = ${cardInfo(srt.player)}, b = ${cardInfo(srtla.player)}; return a.badge === 'Live' && b.badge === 'Live' && b.peers.length === 2 && a.metrics.Uptime !== '0s'; })()`, 40000);
    await sleep(6000);
    out.cards = [await p.evaluate(cardInfo(srtla.player)), await p.evaluate(cardInfo(srt.player))].map((c) => ({ title: c.title, badge: c.badge, metrics: c.metrics, peers: c.peers }));
    out.shots = [await p.shot('live-desktop.png', { width: 1280 })];
    out.shots.push(await p.shot('live-phone.png', { width: 390, mobile: true, dpr: 2 }));
    await p.scheme('dark');
    out.shots.push(await p.shot('live-desktop-dark.png', { width: 1280 }));
    out.shots.push(await p.shot('live-phone-dark.png', { width: 390, mobile: true, dpr: 2 }));
    await p.scheme('light');
    await p.viewport(1280, 900);
    await p.click('#btn-settings');
    await p.click('#settings button');
    out.testConnection = await p.waitFor('(() => { const t = document.querySelector("#settings [role=status]").textContent; return t.startsWith("OK") || t.startsWith("Failed") ? t : ""; })()');
    out.secureContext = await p.evaluate('window.isSecureContext');
    await p.evaluate(`window.__copied = null; document.addEventListener('copy', (e) => { const t = e.target; window.__copied = t && 'value' in t ? t.value.slice(t.selectionStart, t.selectionEnd) : String(getSelection()); }, { capture: true, once: true }); true`);
    const copyBtn = `[...${cardExpr(srt.player)}.querySelectorAll('.link')].find((l) => l.querySelector('.label').textContent === 'SRT publish').querySelector('button')`;
    await p.gestureClick(copyBtn);
    out.copyButtonText = await p.waitFor(`(() => { const t = (${copyBtn}).textContent; return t !== 'Copy' ? t : ''; })()`, 5000);
    out.copyEventText = await p.evaluate('window.__copied');
    out.copyMatches = out.copyEventText === null ? 'clipboard API path (no copy event)' : out.copyEventText === srtInfo.links['SRT publish'];
  },

  // Plain-HTTP page on a non-loopback address (not a secure context), like a LAN or VPS deployment.
  // UI_URL points at the UI container's bridge IP; that container's API_BASE is the receiver's bridge IP.
  async lan(p, out) {
    await p.viewport(1280, 900);
    await signInViaUi(p);
    out.secureContext = await p.evaluate('window.isSecureContext');
    out.clipboardApi = await p.evaluate('typeof navigator.clipboard');
    const pair = await createViaUi(p, { description: 'LAN check' });
    out.ids = pair;
    const info = await p.evaluate(cardInfo(pair.player));
    out.srtPublish = info.links['SRT publish'];
    await p.evaluate(`window.__copied = null; document.addEventListener('copy', (e) => { const t = e.target; window.__copied = t && 'value' in t ? t.value.slice(t.selectionStart, t.selectionEnd) : String(getSelection()); }, { capture: true, once: true }); true`);
    const copyBtn = `[...${cardExpr(pair.player)}.querySelectorAll('.link')].find((l) => l.querySelector('.label').textContent === 'SRT publish').querySelector('button')`;
    await p.gestureClick(copyBtn);
    out.copyButtonText = await p.waitFor(`(() => { const t = (${copyBtn}).textContent; return t !== 'Copy' ? t : ''; })()`, 5000);
    out.copyEventText = await p.evaluate('window.__copied');
    out.copyMatches = out.copyEventText === info.links['SRT publish'];
    await reveal(p, pair.player);
    out.badge = await p.waitFor(`(() => { const b = ${cardInfo(pair.player)}.badge; return b !== 'Checking' ? b : ''; })()`, 10000);
    await deleteViaUi(p, pair.player);
    out.deleted = true;
  },

  // Exhaust the 300/min stats budget from this IP, then watch the UI back off and recover.
  async ratelimit(p, out) {
    await p.viewport(1280, 2400);
    await signInViaUi(p);
    const { srtla } = state().screensPairs;
    await p.waitFor(`${cardInfo(srtla.player)}.badge === 'Live'`, 15000);
    const statuses = {};
    const started = Date.now();
    for (let i = 0; i < 330; i++) {
      const r = await fetch(`${API}/stats/${srtla.player}`);
      statuses[r.status] = (statuses[r.status] ?? 0) + 1;
      if (r.status === 429 && !out.limitedResponse) out.limitedResponse = { acao: r.headers.get('access-control-allow-origin'), body: await r.json() };
    }
    out.flood = { statuses, ms: Date.now() - started };
    out.badgeDuring = await p.waitFor(`(() => { const b = ${cardInfo(srtla.player)}.badge; return b === 'Rate limited' ? b : ''; })()`, 10000);
    out.recoveredAfterS = Math.round((await p.waitFor(`(() => ${cardInfo(srtla.player)}.badge === 'Live' ? Date.now() : 0)()`, 90000) - started) / 1000);
  },

  // Poll cadence from the browser's own resource timing: about one stats request per visible card every 2 s,
  // none for cards far outside the viewport.
  async cadence(p, out) {
    const count = (since) => p.evaluate(`(() => { const per = {}; for (const e of performance.getEntriesByType('resource')) {
      if (e.startTime >= ${since} && e.name.includes('/stats/')) { const k = decodeURIComponent(e.name.split('/stats/')[1]).slice(0, 13); per[k] = (per[k] ?? 0) + 1; } } return per; })()`);
    await p.viewport(1280, 2400);
    await signInViaUi(p);
    await sleep(1000);
    let t0 = await p.evaluate('performance.now()');
    await sleep(10000);
    out.allVisible10s = await count(t0);
    await p.viewport(1280, 300);
    await p.evaluate('scrollTo(0, 0)');
    await sleep(2500);
    out.cardTops = await p.evaluate('[...document.querySelectorAll("article.pair")].map((a) => Math.round(a.getBoundingClientRect().top))');
    t0 = await p.evaluate('performance.now()');
    await sleep(10000);
    out.smallViewport10s = await count(t0);
  },

  // Horizontal overflow check: nothing may stick out of the viewport at phone and desktop widths.
  async layout(p, out) {
    out.widths = {};
    for (const scheme of ['light', 'dark']) {
      await p.scheme(scheme);
      for (const width of [320, 390, 768, 1280]) {
        await p.viewport(width, 900, width < 800, 1);
        await p.goto(`${BASE}?demo=1`);
        await p.waitFor('[...document.querySelectorAll(".badge")].filter((b) => b.textContent === "Live").length === 2');
        await p.click('#btn-settings');
        await p.click('.list-head button.primary');
        await sleep(300);
        out.widths[`${scheme}-${width}`] = await p.evaluate(`(() => {
          const vw = document.documentElement.clientWidth;
          const over = [...document.querySelectorAll('body *')].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width && (r.right > vw + 0.5 || r.left < -0.5) && !el.closest('.scroll') && !el.classList.contains('offscreen');
          }).map((el) => el.tagName.toLowerCase() + '.' + el.className + ' right=' + Math.round(el.getBoundingClientRect().right));
          return { scrollWidth: document.documentElement.scrollWidth, vw, overflowing: over.slice(0, 10) };
        })()`);
      }
    }
  },

  // Run with the receiver stopped.
  async unreachable(p, out) {
    await p.scheme('light');
    await p.goto(BASE);
    out.note = await p.waitFor('document.querySelector("#sign-in .note")?.textContent', 15000);
    out.shots = [await p.shot('unreachable-signin-phone.png', { width: 390, mobile: true, dpr: 2, settle: 500 })];
    await p.evaluate(`localStorage.setItem('sls-ui.api-key', 'stored-key-placeholder')`);
    await p.goto(BASE);
    out.view = await p.waitFor('document.querySelector("#unreachable")?.textContent', 15000);
    out.shots.push(await p.shot('unreachable-desktop.png', { width: 1280, settle: 500 }));
    await p.click('#unreachable a.button');
    await p.waitFor('document.querySelectorAll("article.pair").length === 3');
    out.demoUrl = await p.evaluate('location.search');
    await p.evaluate(`localStorage.removeItem('sls-ui.api-key')`);
  },

  // UI served by the container image on another origin (UI_URL set by the caller).
  async container(p, out) {
    await signInViaUi(p);
    out.settings = await p.evaluate('[...document.querySelectorAll("#settings dt")].map((dt) => dt.textContent + " = " + dt.nextElementSibling.textContent)');
    out.pairs = await p.evaluate('document.querySelectorAll("article.pair").length');
    out.labels = await p.evaluate('[...(document.querySelector("article.pair")?.querySelectorAll(".link .label") ?? [])].map((x) => x.textContent)');
  },
};

const phase = process.argv[2];
if (!phases[phase]) throw new Error(`unknown phase ${phase}`);
const page = await launch();
const out = { phase, at: new Date().toISOString() };
try {
  await phases[phase](page, out);
  out.ok = true;
} catch (e) {
  out.ok = false;
  out.error = String(e.stack ?? e);
  try { await page.send('Page.captureScreenshot', { format: 'png' }).then(({ data }) => fs.writeFileSync(path.join(VERIFY, `fail-${phase}.png`), Buffer.from(data, 'base64'))); } catch { /* best effort */ }
} finally {
  out.console = page.consoleLines;
  await page.close();
}
const text = JSON.stringify(out, null, 2).split(key()).join('<redacted>');
fs.writeFileSync(path.join(VERIFY, `results-${phase}.json`), text);
console.log(text);
process.exit(out.ok ? 0 : 1);
