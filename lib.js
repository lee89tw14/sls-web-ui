// Pure helpers: runtime config, stream URLs, IDs and number formatting. No DOM access.

const AUTO_API_PORT = 8080;
const MAX_ID_BYTES = 512; // SRT stream ID limit; sls rejects longer IDs with 400

// raw: window.SLS_UI_CONFIG (may be missing). page: { protocol, hostname, origin } of the page.
export function resolveConfig(raw, page) {
  const warnings = [];
  const text = (v) => (v == null ? '' : String(v).trim());
  const port = (name, fallback) => {
    const v = text(raw[name]).toLowerCase();
    if (v === '' || v === '0' || v === 'off') return fallback;
    const n = Number(v);
    if (Number.isInteger(n) && n > 0 && n < 65536) return n;
    warnings.push(`${name} "${raw[name]}" is not a port number; using ${fallback ?? 'off'}.`);
    return fallback;
  };

  let apiBase = text(raw.apiBase).replace(/\/+$/, '');
  let apiSource = 'config.js';
  if (!apiBase) {
    const https = page.protocol === 'https:';
    apiBase = https ? page.origin : `http://${page.hostname}:${AUTO_API_PORT}`;
    apiSource = https ? 'automatic: same origin (HTTPS page)' : `automatic: page host, port ${AUTO_API_PORT}`;
  } else if (apiBase.startsWith('/')) {
    apiBase = page.origin + apiBase;
  } else if (!/^https?:\/\//i.test(apiBase)) {
    warnings.push(`apiBase "${apiBase}" has no http:// or https://; assuming http://.`);
    apiBase = `http://${apiBase}`;
  }
  let apiHost = page.hostname;
  try {
    apiHost = new URL(apiBase).hostname;
  } catch {
    warnings.push(`apiBase "${apiBase}" is not a valid URL.`);
  }
  if (page.protocol === 'https:' && /^http:/i.test(apiBase)) {
    warnings.push('This page is HTTPS but apiBase is plain HTTP. Browsers block such requests (mixed content); put the API behind the same HTTPS origin.');
  }

  let srtHost = text(raw.srtHost) || apiHost;
  if (srtHost.includes(':') && !srtHost.startsWith('[')) srtHost = `[${srtHost}]`; // IPv6 literal

  return {
    apiBase,
    apiSource,
    srtHost,
    srtHostSource: text(raw.srtHost) ? 'config.js' : 'host of the API base',
    srtSenderPort: port('srtSenderPort', 4001),
    srtPlayerPort: port('srtPlayerPort', 4000),
    srtlaPort: port('srtlaPort', null), // null: no SRTLA ingest, hide the SRTLA URL
    warnings,
  };
}

// [label, value] rows a user copies into an encoder, a player or NOALBS.
export function pairLinks(cfg, pair) {
  const q = encodeURIComponent;
  const stats = `${cfg.apiBase}/stats/${q(pair.player)}`;
  return [
    ['Publisher ID', pair.publisher],
    ['Player ID', pair.player],
    ['SRT publish', `srt://${cfg.srtHost}:${cfg.srtSenderPort}?streamid=${q(pair.publisher)}`],
    cfg.srtlaPort && ['SRTLA publish', `srtla://${cfg.srtHost}:${cfg.srtlaPort}?streamid=${q(pair.publisher)}`],
    ['SRT play', `srt://${cfg.srtHost}:${cfg.srtPlayerPort}?streamid=${q(pair.player)}`],
    ['Stats (NOALBS)', stats],
    ['Stats, legacy (NOALBS < 2.14)', `${stats}?legacy=1`],
  ].filter(Boolean);
}

// crypto.getRandomValues works on plain-HTTP pages, unlike crypto.randomUUID.
export function newStreamId(prefix) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function pairProblem({ publisher, player }) {
  const size = (s) => new TextEncoder().encode(s).length;
  if (!publisher || !player) return 'Publisher ID and player ID are required.';
  if (publisher === player) return 'Publisher ID and player ID must differ: the player ID is shared, the publisher ID is the secret publish key.';
  if (size(publisher) > MAX_ID_BYTES || size(player) > MAX_ID_BYTES) return `IDs can be at most ${MAX_ID_BYTES} bytes.`;
  if (/[\u0000-\u001f\u007f]/.test(publisher + player)) return 'IDs cannot contain control characters.';
  return null;
}

const none = (v) => v == null || !Number.isFinite(v);

export const fmt = {
  kbps: (v) => (none(v) ? '–' : v >= 1000 ? `${(v / 1000).toFixed(2)} Mb/s` : `${Math.round(v)} kb/s`),
  ms: (v) => (none(v) ? '–' : `${v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v)} ms`),
  count: (v) => (none(v) ? '–' : Math.round(v).toLocaleString('en-US')),
  duration(v) {
    if (none(v)) return '–';
    const s = Math.max(0, Math.floor(v));
    const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
    const pad = (n) => String(n).padStart(2, '0');
    return h ? `${h}h ${pad(m)}m ${pad(sec)}s` : m ? `${m}m ${pad(sec)}s` : `${sec}s`;
  },
};
