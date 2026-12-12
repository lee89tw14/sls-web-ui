// Client for the sls HTTP API (srt-live-server/API.md). Every response is parsed here,
// so the UI only sees plain pairs and one normalized stats shape.
import type { Api, ErrorCode, Health, Pair, StatsState } from './types.ts';

export class ApiError extends Error {
  /** 0: no HTTP response at all (down, wrong address, CORS, mixed content) */
  readonly status: number;
  /** set when the page names the problem itself; null when message is the text sls sent */
  readonly code: ErrorCode | null;

  constructor(status: number, message: string, code: ErrorCode | null = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

type Json = Readonly<Record<string, unknown>>;
const fields = (v: unknown): Json => (typeof v === 'object' && v !== null ? (v as Json) : {});
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const message = (body: unknown) => {
  const m = fields(body).message;
  return m ? String(m) : null;
};

// Stats state for one player ID: live | offline | unknown | limited | error.
// message is the text sls sent, or null; status and code tell the page what to say instead.
export function statsState(status: number, body: unknown, code: ErrorCode | null = null): StatsState {
  if (status === 429) return { kind: 'limited' };
  if (status === 404) return { kind: 'unknown', status, code, message: message(body) };
  const b = fields(body);
  if (status !== 200 || b.status !== 'ok') return { kind: 'error', status, code, message: message(body) };
  // Default format: { publisher }. Older sls builds (and ?legacy=1) use { publishers: { live } }.
  // The page shows these six numbers; a field sls did not send stays null and is hidden.
  const p: unknown = b.publisher ?? Object.values(b.publishers ?? {})[0];
  if (!p) return { kind: 'offline' };
  const f = fields(p);
  return {
    kind: 'live',
    pub: {
      bitrate: num(f.bitrate),
      rtt: num(f.rtt),
      dropped: num(f.dropped_pkts ?? f.pktRcvDrop),
      uptime: num(f.uptime),
      latency: num(f.latency),
      buffer: num(f.buffer ?? f.msRcvBuf),
    },
  };
}

// The /health answer: { status: 'ok', service, version } from sls; anything else is not ok.
export function parseHealth(body: unknown): Health {
  const f = fields(body);
  const text = (v: unknown) => (v == null ? null : String(v));
  return { ok: f.status === 'ok', service: text(f.service), version: text(f.version) };
}

function toPair(x: unknown): Pair {
  const f = fields(x);
  return {
    publisher: String(f.publisher ?? ''),
    player: String(f.player ?? ''),
    description: typeof f.description === 'string' ? f.description : '',
  };
}

export function createApi(base: string, key: string): Api {
  async function send(method: string, path: string, { body, auth = true }: { body?: Pair; auth?: boolean } = {}): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (auth) headers.Authorization = `Bearer ${key}`; // stats and health stay simple requests: no CORS preflight
    if (body) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers,
        body: body && JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      throw e instanceof Error && e.name === 'TimeoutError'
        ? new ApiError(0, 'request timed out', 'timeout')
        : new ApiError(0, 'no response from the server', 'network');
    }
    const data: unknown = await res.json().catch(() => null);
    if (!data) throw new ApiError(res.status, `HTTP ${res.status}, not an sls JSON response`, 'notjson');
    if (!res.ok) {
      const m = message(data);
      throw m ? new ApiError(res.status, m) : new ApiError(res.status, `HTTP ${res.status}`, 'http');
    }
    return data;
  }

  return {
    health: async () => parseHealth(await send('GET', '/health', { auth: false })),
    async list() {
      const { data } = fields(await send('GET', '/api/stream-ids'));
      if (!Array.isArray(data)) throw new ApiError(200, 'unexpected response to GET /api/stream-ids', 'format');
      return data.map(toPair);
    },
    async create(pair) {
      await send('POST', '/api/stream-ids', { body: pair });
    },
    async remove(player) {
      await send('DELETE', `/api/stream-ids/${encodeURIComponent(player)}`);
    },
    stats: (player) =>
      send('GET', `/stats/${encodeURIComponent(player)}`, { auth: false }).then(
        (data) => statsState(200, data),
        (e: ApiError) => statsState(e.status, { message: e.code ? null : e.message }, e.code),
      ),
  };
}
