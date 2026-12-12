// Checks the pure parts of the UI in Node: config resolution, the old-UI link, the five URLs,
// bitrate history and sparkline, the health rule, formatting, the string tables, stats parsing.
// Run: npm run check   (tsx runs it, because it imports the TypeScript sources)
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const dir = process.argv[2];
const load = (file) => import(pathToFileURL(path.join(dir, file)));
const { resolveConfig, legacyUiUrl, pairUrls, newStreamId, pushSample, sparkPoints, assess, fmt, uptimeParts, HISTORY_MS } = await load('src/lib.ts');
const { statsState } = await load('src/api.ts');
const { STRINGS, LANGS, HTML_LANG, translate } = await load('src/i18n.ts');

const httpPage = { protocol: 'http:', hostname: '203.0.113.7', origin: 'http://203.0.113.7:3000' };
const httpsPage = { protocol: 'https:', hostname: 'irl.example.com', origin: 'https://irl.example.com' };
const v6Page = { protocol: 'http:', hostname: '[2001:db8::1]', origin: 'http://[2001:db8::1]:3000' };

// ---- config ----
let c = resolveConfig({}, httpPage);
assert.equal(c.apiBase, 'http://203.0.113.7:8080');
assert.deepEqual(c.apiSource, { key: 'srcAutoPort', vars: { port: 8080 } });
assert.equal(c.srtHost, '203.0.113.7');
assert.deepEqual([c.srtSenderPort, c.srtPlayerPort, c.srtlaPort, c.legacyUiPort], [4001, 4000, null, null]);
assert.deepEqual(c.warnings, []);

c = resolveConfig({ apiBase: '', srtlaPort: 5000 }, httpsPage);
assert.equal(c.apiBase, 'https://irl.example.com');
assert.equal(c.apiSource.key, 'srcSameOrigin');
assert.equal(c.srtHost, 'irl.example.com');
assert.equal(c.srtlaPort, 5000);

c = resolveConfig({ apiBase: 'http://sls.example.com:18080/', srtHost: 'ingest.example.com', srtlaPort: 'off' }, httpsPage);
assert.equal(c.apiBase, 'http://sls.example.com:18080');
assert.equal(c.srtHost, 'ingest.example.com');
assert.equal(c.srtHostSource.key, 'srcConfig');
assert.equal(c.srtlaPort, null);
assert.deepEqual(c.warnings, [{ key: 'wMixed' }], 'mixed content warning');

c = resolveConfig({ apiBase: '/sls', srtPlayerPort: 'abc', srtSenderPort: '70000' }, httpsPage);
assert.equal(c.apiBase, 'https://irl.example.com/sls');
assert.deepEqual([c.srtPlayerPort, c.srtSenderPort], [4000, 4001]);
assert.deepEqual(c.warnings.map((w) => [w.key, w.vars.name, w.vars.fallback]), [['wPort', 'srtSenderPort', 4001], ['wPort', 'srtPlayerPort', 4000]]);

c = resolveConfig({ apiBase: 'sls.example.com:8080' }, httpPage);
assert.equal(c.apiBase, 'http://sls.example.com:8080');
assert.deepEqual(c.warnings.map((w) => w.key), ['wNoScheme']);

c = resolveConfig({}, v6Page);
assert.equal(c.apiBase, 'http://[2001:db8::1]:8080');
assert.equal(c.srtHost, '[2001:db8::1]');
assert.equal(resolveConfig({ srtHost: '2001:db8::2' }, httpPage).srtHost, '[2001:db8::2]');

// ---- link to the old UI: only when config.js names a port ----
assert.equal(legacyUiUrl(resolveConfig({}, httpPage), httpPage), null);
assert.equal(legacyUiUrl(resolveConfig({ legacyUiPort: '' }, httpPage), httpPage), null, 'entrypoint without the legacy-ui profile');
assert.equal(legacyUiUrl(resolveConfig({ legacyUiPort: '8124' }, httpPage), httpPage), 'http://203.0.113.7:8124/');
assert.equal(legacyUiUrl(resolveConfig({ legacyUiPort: 8124 }, httpsPage), httpsPage), 'https://irl.example.com:8124/');
assert.equal(legacyUiUrl(resolveConfig({ legacyUiPort: '9000' }, v6Page), v6Page), 'http://[2001:db8::1]:9000/');
c = resolveConfig({ legacyUiPort: 'yes' }, httpPage);
assert.equal(legacyUiUrl(c, httpPage), null);
assert.deepEqual(c.warnings.map((w) => [w.key, w.vars.name, w.vars.fallback]), [['wPort', 'legacyUiPort', null]]);

// ---- the five URLs of a pair, exact and in drawer order ----
const cfg = resolveConfig({ srtlaPort: 5000 }, httpPage);
const odd = { publisher: 'live a/b#c?d&e=f%', player: 'play x y', description: '' };
const rows = pairUrls(cfg, odd);
assert.deepEqual(rows.map((r) => [r.key, r.label, r.sub, r.url]), [
  ['srtla', 'SRTLA', null, 'srtla://203.0.113.7:5000?streamid=live%20a%2Fb%23c%3Fd%26e%3Df%25'],
  ['srt', 'SRT', null, 'srt://203.0.113.7:4001?streamid=live%20a%2Fb%23c%3Fd%26e%3Df%25'],
  ['play', 'Play', null, 'srt://203.0.113.7:4000?streamid=play%20x%20y'],
  ['stats', 'NOALBS', null, 'http://203.0.113.7:8080/stats/play%20x%20y'],
  ['legacy', 'NOALBS', 'legacyShort', 'http://203.0.113.7:8080/stats/play%20x%20y?legacy=1'],
]);
for (const r of rows) assert.equal(r.base + r.path + r.id + r.post, r.url, `${r.key}: shown parts join to the copied URL`);
assert.deepEqual(pairUrls(resolveConfig({ apiBase: 'https://irl.example.com/sls', srtHost: 'ingest.example.com', srtlaPort: '5000' }, httpsPage), { publisher: 'live_1', player: 'play_2' }).map((r) => r.url), [
  'srtla://ingest.example.com:5000?streamid=live_1',
  'srt://ingest.example.com:4001?streamid=live_1',
  'srt://ingest.example.com:4000?streamid=play_2',
  'https://irl.example.com/sls/stats/play_2',
  'https://irl.example.com/sls/stats/play_2?legacy=1',
]);
assert.deepEqual(pairUrls(resolveConfig({}, httpPage), { publisher: 'a', player: 'b' }).map((r) => r.key), ['srt', 'play', 'stats', 'legacy'], 'SRTLA off: no SRTLA row');
assert.deepEqual(LANGS.map((l) => translate(l, 'legacyShort')), ['2.14 以前', 'before 2.14']);
assert.match(newStreamId('live'), /^live_[0-9a-f]{32}$/);

// ---- bitrate history and sparkline ----
assert.equal(HISTORY_MS, 120000);
let hist = [];
for (let i = 0; i <= 30; i++) hist = pushSample(hist, i * 5000, 1000 + i);
assert.equal(hist.length, 24, 'two minutes of 5 s polls');
assert.deepEqual([hist[0].t, hist[23].t], [35000, 150000]);
assert.deepEqual(sparkPoints([]), []);
assert.deepEqual(sparkPoints([{ t: 0, v: 3000 }]).map(([x]) => x), [100], 'one sample: a point at the right edge, no line');
let pts = sparkPoints([{ t: 0, v: 0 }, { t: 60000, v: 3000 }]);
assert.deepEqual(pts.map(([x]) => x), [50, 100], 'one minute of history fills the right half; it grows to the left');
assert.equal(pts[0][1], 38, 'zero sits on the baseline');
assert.ok(pts[1][1] > 0 && pts[1][1] < pts[0][1], 'higher bitrate is drawn higher, inside the box');
pts = sparkPoints(hist);
assert.ok(pts[0][0] > 0 && pts[0][0] < 5, 'a full window spans the width');

// ---- health rule: RTT over 50 ms, or dropped packets rose since the previous poll ----
const liveState = (rtt, dropped) => statsState(200, { status: 'ok', publisher: { bitrate: 3000, rtt, dropped_pkts: dropped } });
const offline = statsState(200, { status: 'ok', message: 'Publisher is currently not streaming' });
assert.deepEqual(assess(null, liveState(20, 0)), { warn: false, rtt: false, drop: false, dropDelta: 0 });
assert.equal(assess(null, liveState(50, 0)).warn, false, '50 ms is not over 50 ms');
assert.deepEqual(assess(null, liveState(50.1, 0)), { warn: true, rtt: true, drop: false, dropDelta: 0 });
assert.deepEqual(assess(liveState(20, 37), liveState(20, 40)), { warn: true, rtt: false, drop: true, dropDelta: 3 });
assert.deepEqual(assess(liveState(86, 37), liveState(86, 40)), { warn: true, rtt: true, drop: true, dropDelta: 3 });
assert.equal(assess(liveState(20, 40), liveState(20, 40)).warn, false, 'no new drops');
assert.equal(assess(liveState(20, 40), liveState(20, 2)).warn, false, 'a counter reset is not a rise');
assert.equal(assess(offline, liveState(20, 9)).warn, false, 'first poll after going live has nothing to compare with');
assert.equal(assess(liveState(90, 0), offline).warn, false, 'offline never warns');

// ---- formatting ----
assert.equal(fmt.num(4820), '4,820');
assert.equal(fmt.num(0.191), '0.2');
assert.equal(fmt.num(86), '86');
assert.equal(fmt.num(null), '–');
assert.equal(fmt.clock(new Date(2026, 11, 12, 9, 5, 14)), '09:05:14');
assert.deepEqual(uptimeParts(4320), { h: 1, m: 12, s: 0 });
assert.deepEqual(uptimeParts(44.9), { h: 0, m: 0, s: 44 });
// a number stays on one line with its unit (no-break space)
assert.deepEqual(['1\u00a0小時 12\u00a0分', '1h 12m'], LANGS.map((l) => translate(l, 'upHM', { h: 1, m: 12 })));

// ---- strings: both languages complete, same placeholders, no Chinese left in English ----
assert.deepEqual(LANGS, ['zh', 'en']);
assert.deepEqual(HTML_LANG, { zh: 'zh-Hant', en: 'en' });
const keys = Object.keys(STRINGS.zh).sort();
assert.deepEqual(Object.keys(STRINGS.en).sort(), keys, 'en has every zh key');
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
for (const k of keys) {
  assert.ok(STRINGS.zh[k] && STRINGS.en[k], `${k} is not empty`);
  assert.deepEqual(vars(STRINGS.en[k]), vars(STRINGS.zh[k]), `placeholders of ${k}`);
}
assert.ok(!/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/.test(Object.values(STRINGS.en).join('')), 'no Chinese in the English table');
assert.equal(translate('zh', 'count', { n: 4 }), '共 4 組');
assert.equal(translate('en', 'count', { n: 4 }), '4 total');
assert.equal(translate('en', 'no-such-key'), 'no-such-key');

// ---- stats shapes taken from slscore/SLSManager.cpp and SLSApiServer.cpp ----
assert.equal(offline.kind, 'offline');
assert.equal(statsState(200, { status: 'ok', publishers: {} }).kind, 'offline');
assert.deepEqual(statsState(404, { message: 'Invalid player key' }), { kind: 'unknown', status: 404, code: null, message: 'Invalid player key' });
assert.equal(statsState(429, null).kind, 'limited');
assert.deepEqual(statsState(0, { message: null }, 'network'), { kind: 'error', status: 0, code: 'network', message: null });
// A live answer as sls 1.5.4 sends it (captured from the test receiver).
let s = statsState(200, { publisher: { bitrate: 3259, buffer: 467, dropped_pkts: 0, latency: 500, rtt: 0.181, throughput: 3160, uptime: 10 }, status: 'ok' });
assert.deepEqual([s.kind, s.pub.bitrate, s.pub.rtt, s.pub.dropped, s.pub.uptime, s.pub.latency, s.pub.buffer], ['live', 3259, 0.181, 0, 10, 500, 467]);
s = statsState(200, { status: 'ok', publisher: { bitrate: 100, dropped_pkts: 4, peers: [{ connection_id: 'a3f2b1c0', bitrate: 60, jitter: 1.2 }] } });
assert.equal(s.pub.dropped, 4);
assert.equal(s.pub.uptime, null, 'a field sls did not send stays null; the page hides it');
assert.deepEqual(Object.keys(s.pub), ['bitrate', 'rtt', 'dropped', 'uptime', 'latency', 'buffer'], 'only the six numbers the page shows');
s = statsState(200, { status: 'ok', publishers: { live: { bitrate: 1, pktRcvDrop: 2, pktRcvLoss: 3, msRcvBuf: 1984 } } });
assert.deepEqual([s.pub.dropped, s.pub.buffer], [2, 1984], 'legacy format: dropped from pktRcvDrop (not pktRcvLoss), buffer from msRcvBuf');

console.log('lib-check: all assertions passed');
