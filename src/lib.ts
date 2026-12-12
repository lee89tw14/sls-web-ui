// Pure helpers: runtime config, stream URLs, IDs, stats history, the health rule and number formatting.
// No DOM access. Messages are i18n keys ({ key, vars }) that the page translates.
import type { Assessment, Config, Message, PageLocation, Pair, RawConfig, Sample, StatsState, StringKey } from './types.ts';

const AUTO_API_PORT = 8080;
export const HISTORY_MS = 120_000; // bitrate history kept per pair for the sparkline
export const RTT_WARN_MS = 50;

// raw: window.SLS_UI_CONFIG (may be missing). page: { protocol, hostname, origin } of the page.
export function resolveConfig(raw: RawConfig, page: PageLocation): Config {
  const warnings: Message[] = [];
  const text = (v: unknown) => (v == null ? '' : String(v).trim());
  const port = <F extends number | null>(name: keyof RawConfig, fallback: F): number | F => {
    const v = text(raw[name]).toLowerCase();
    if (v === '' || v === '0' || v === 'off') return fallback;
    const n = Number(v);
    if (Number.isInteger(n) && n > 0 && n < 65536) return n;
    warnings.push({ key: 'wPort', vars: { name, value: String(raw[name]), fallback } });
    return fallback;
  };

  let apiBase = text(raw.apiBase).replace(/\/+$/, '');
  let apiSource: Message = { key: 'srcConfig' };
  if (!apiBase) {
    const https = page.protocol === 'https:';
    apiBase = https ? page.origin : `http://${page.hostname}:${AUTO_API_PORT}`;
    apiSource = https ? { key: 'srcSameOrigin' } : { key: 'srcAutoPort', vars: { port: AUTO_API_PORT } };
  } else if (apiBase.startsWith('/')) {
    apiBase = page.origin + apiBase;
  } else if (!/^https?:\/\//i.test(apiBase)) {
    warnings.push({ key: 'wNoScheme', vars: { value: apiBase } });
    apiBase = `http://${apiBase}`;
  }
  let apiHost = page.hostname;
  try {
    apiHost = new URL(apiBase).hostname;
  } catch {
    warnings.push({ key: 'wBadUrl', vars: { value: apiBase } });
  }
  if (page.protocol === 'https:' && /^http:/i.test(apiBase)) warnings.push({ key: 'wMixed' });

  let srtHost = text(raw.srtHost) || apiHost;
  if (srtHost.includes(':') && !srtHost.startsWith('[')) srtHost = `[${srtHost}]`; // IPv6 literal

  return {
    apiBase,
    apiSource,
    srtHost,
    srtHostSource: text(raw.srtHost) ? { key: 'srcConfig' } : { key: 'srcApiHost' },
    srtSenderPort: port('srtSenderPort', 4001),
    srtPlayerPort: port('srtPlayerPort', 4000),
    srtlaPort: port('srtlaPort', null), // null: no SRTLA ingest, hide the SRTLA URL
    legacyUiPort: port('legacyUiPort', null), // null: no link to the old UI
    warnings,
  };
}

// Link to the old management UI on the page's own host, or null when config.js sets no legacyUiPort.
export function legacyUiUrl(cfg: Pick<Config, 'legacyUiPort'>, page: Pick<PageLocation, 'protocol' | 'hostname'>): string | null {
  return cfg.legacyUiPort ? `${page.protocol}//${page.hostname}:${cfg.legacyUiPort}/` : null;
}

export type UrlKey = 'srtla' | 'srt' | 'play' | 'stats' | 'legacy';

/** One copyable URL of a pair. base + path + id + post is the exact URL; sub is an i18n key for the
 *  small second label. */
export interface UrlRow {
  readonly key: UrlKey;
  readonly label: string;
  readonly sub: StringKey | null;
  readonly base: string;
  readonly path: string;
  readonly id: string;
  readonly post: string;
  readonly url: string;
}

// The URLs a user copies, in drawer order: SRTLA, SRT, Play, NOALBS, NOALBS before 2.14.
// The page breaks lines only between base, path + id and post.
export function pairUrls(
  cfg: Pick<Config, 'apiBase' | 'srtHost' | 'srtSenderPort' | 'srtPlayerPort' | 'srtlaPort'>,
  pair: Pick<Pair, 'publisher' | 'player'>,
): UrlRow[] {
  const q = encodeURIComponent;
  const row = (key: UrlKey, label: string, base: string, path: string, id: string, post = '', sub: StringKey | null = null): UrlRow =>
    ({ key, label, sub, base, path, id, post, url: base + path + id + post });
  return [
    ...(cfg.srtlaPort ? [row('srtla', 'SRTLA', `srtla://${cfg.srtHost}:${cfg.srtlaPort}`, '?streamid=', q(pair.publisher))] : []),
    row('srt', 'SRT', `srt://${cfg.srtHost}:${cfg.srtSenderPort}`, '?streamid=', q(pair.publisher)),
    row('play', 'Play', `srt://${cfg.srtHost}:${cfg.srtPlayerPort}`, '?streamid=', q(pair.player)),
    row('stats', 'NOALBS', cfg.apiBase, '/stats/', q(pair.player)),
    row('legacy', 'NOALBS', cfg.apiBase, '/stats/', q(pair.player), '?legacy=1', 'legacyShort'),
  ];
}

// crypto.getRandomValues works on plain-HTTP pages, unlike crypto.randomUUID.
export function newStreamId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

// Bitrate samples the page polled itself: [{ t: ms, v: kb/s }], the last HISTORY_MS only.
export function pushSample(hist: readonly Sample[], t: number, v: number, windowMs = HISTORY_MS): Sample[] {
  return [...hist.filter((s) => s.t > t - windowMs), { t, v }];
}

// Sparkline points in a width x height box. The newest sample sits at the right edge and x follows
// time, so a young history is a short line that grows to the left. One sample: one point, no line.
export function sparkPoints(hist: readonly Sample[], { width = 100, height = 40, windowMs = HISTORY_MS } = {}): [number, number][] {
  const last = hist.at(-1);
  if (!last) return [];
  const end = last.t;
  const top = Math.max(1, ...hist.map((s) => s.v)) * 1.15;
  return hist.map(({ t, v }) => [
    width - ((end - t) / windowMs) * width,
    height - 2 - (Math.max(0, v) / top) * (height - 6),
  ]);
}

// Health rule: warn when RTT is over 50 ms, or when dropped packets rose since the previous poll.
// cur is this poll's stats state (api.ts), prev the one before it.
export function assess(prev: StatsState | null, cur: StatsState | null): Assessment {
  if (cur?.kind !== 'live') return { warn: false, rtt: false, drop: false, dropDelta: 0 };
  const rtt = cur.pub.rtt != null && cur.pub.rtt > RTT_WARN_MS;
  const before = prev?.kind === 'live' ? prev.pub.dropped : null;
  const now = cur.pub.dropped;
  const dropDelta = before != null && now != null && now > before ? now - before : 0;
  return { warn: rtt || dropDelta > 0, rtt, drop: dropDelta > 0, dropDelta };
}

export const fmt = {
  // 4820 -> "4,820", 0.191 -> "0.2", 86 -> "86"
  num: (v: number | null | undefined): string =>
    v == null || !Number.isFinite(v) ? '–' : v.toLocaleString('en-US', { maximumFractionDigits: 1 }),
  clock: (date: Date): string => date.toLocaleTimeString('en-GB', { hour12: false }),
};

// Seconds -> { h, m, s }; the page picks the units ("1 小時 12 分", "1h 12m") by language.
export function uptimeParts(seconds: number): { h: number; m: number; s: number } {
  const s = Math.max(0, Math.floor(seconds));
  return { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}
