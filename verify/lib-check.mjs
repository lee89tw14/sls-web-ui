// Checks the pure helpers of the UI (config resolution, URLs, formatting) in Node.
// Run: node verify/lib-check.mjs .
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const dir = process.argv[2];
const { resolveConfig, pairLinks, pairProblem, newStreamId, fmt } = await import(pathToFileURL(path.join(dir, 'lib.js')));
const { statsState } = await import(pathToFileURL(path.join(dir, 'api.js')));

const httpPage = { protocol: 'http:', hostname: '203.0.113.7', origin: 'http://203.0.113.7:3000' };
const httpsPage = { protocol: 'https:', hostname: 'irl.example.com', origin: 'https://irl.example.com' };
const v6Page = { protocol: 'http:', hostname: '[2001:db8::1]', origin: 'http://[2001:db8::1]:3000' };

let c = resolveConfig({}, httpPage);
assert.equal(c.apiBase, 'http://203.0.113.7:8080');
assert.equal(c.srtHost, '203.0.113.7');
assert.deepEqual([c.srtSenderPort, c.srtPlayerPort, c.srtlaPort], [4001, 4000, null]);
assert.deepEqual(c.warnings, []);

c = resolveConfig({ apiBase: '', srtlaPort: 5000 }, httpsPage);
assert.equal(c.apiBase, 'https://irl.example.com');
assert.equal(c.srtHost, 'irl.example.com');
assert.equal(c.srtlaPort, 5000);

c = resolveConfig({ apiBase: 'http://sls.example.com:18080/', srtHost: 'ingest.example.com', srtlaPort: 'off' }, httpsPage);
assert.equal(c.apiBase, 'http://sls.example.com:18080');
assert.equal(c.srtHost, 'ingest.example.com');
assert.equal(c.srtlaPort, null);
assert.equal(c.warnings.length, 1, 'mixed content warning');

c = resolveConfig({ apiBase: '/sls', srtPlayerPort: 'abc', srtSenderPort: '70000' }, httpsPage);
assert.equal(c.apiBase, 'https://irl.example.com/sls');
assert.deepEqual([c.srtPlayerPort, c.srtSenderPort], [4000, 4001]);
assert.equal(c.warnings.length, 2);

c = resolveConfig({ apiBase: 'sls.example.com:8080' }, httpPage);
assert.equal(c.apiBase, 'http://sls.example.com:8080');
assert.equal(c.warnings.length, 1);

c = resolveConfig({}, v6Page);
assert.equal(c.apiBase, 'http://[2001:db8::1]:8080');
assert.equal(c.srtHost, '[2001:db8::1]');
assert.equal(resolveConfig({ srtHost: '2001:db8::2' }, httpPage).srtHost, '[2001:db8::2]');

const cfg = resolveConfig({ srtlaPort: 5000 }, httpPage);
const links = Object.fromEntries(pairLinks(cfg, { publisher: 'live a/b#c?d&e=f%', player: 'play x y', description: '' }));
assert.equal(links['SRT publish'], 'srt://203.0.113.7:4001?streamid=live%20a%2Fb%23c%3Fd%26e%3Df%25');
assert.equal(links['SRTLA publish'], 'srtla://203.0.113.7:5000?streamid=live%20a%2Fb%23c%3Fd%26e%3Df%25');
assert.equal(links['SRT play'], 'srt://203.0.113.7:4000?streamid=play%20x%20y');
assert.equal(links['Stats (NOALBS)'], 'http://203.0.113.7:8080/stats/play%20x%20y');
assert.equal(links['Stats, legacy (NOALBS < 2.14)'], 'http://203.0.113.7:8080/stats/play%20x%20y?legacy=1');
assert.equal(pairLinks(resolveConfig({}, httpPage), { publisher: 'a', player: 'b' }).some(([l]) => l.startsWith('SRTLA')), false);

assert.match(newStreamId('live'), /^live_[0-9a-f]{32}$/);
assert.equal(pairProblem({ publisher: 'a', player: 'a' }) !== null, true);
assert.equal(pairProblem({ publisher: 'a', player: 'b' }), null);
assert.equal(pairProblem({ publisher: 'x'.repeat(513), player: 'b' }) !== null, true);
assert.equal(pairProblem({ publisher: 'é'.repeat(257), player: 'b' }) !== null, true, '514 bytes');

assert.equal(fmt.kbps(5210), '5.21 Mb/s');
assert.equal(fmt.kbps(830.4), '830 kb/s');
assert.equal(fmt.kbps(null), '–');
assert.equal(fmt.ms(2.44), '2.4 ms');
assert.equal(fmt.ms(0.029), '0.03 ms');
assert.equal(fmt.ms(30.2), '30 ms');
assert.equal(fmt.duration(3723), '1h 02m 03s');
assert.equal(fmt.duration(65), '1m 05s');
assert.equal(fmt.duration(9), '9s');

// Stats shapes taken from slscore/SLSManager.cpp and SLSApiServer.cpp.
assert.equal(statsState(200, { status: 'ok', message: 'Publisher is currently not streaming' }).kind, 'offline');
assert.equal(statsState(200, { status: 'ok', publishers: {} }).kind, 'offline');
assert.equal(statsState(404, { message: 'Invalid player key' }).kind, 'unknown');
assert.equal(statsState(429, null).kind, 'limited');
let s = statsState(200, { status: 'ok', publisher: { bitrate: 100, dropped_pkts: 4, peers: [{ connection_id: 'a3f2b1c0', bitrate: 60, jitter: 1.2 }] } });
assert.equal(s.kind, 'live');
assert.equal(s.pub.dropped, 4);
assert.equal(s.pub.lost, null);
assert.equal(s.pub.peers[0].id, 'a3f2b1c0');
s = statsState(200, { status: 'ok', publishers: { live: { bitrate: 1, pktRcvDrop: 2, pktRcvLoss: 3, msRcvBuf: 1984 } } });
assert.deepEqual([s.pub.dropped, s.pub.lost, s.pub.buffer, s.pub.peers], [2, 3, 1984, null]);

console.log('lib-check: all assertions passed');
