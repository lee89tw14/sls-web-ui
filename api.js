// Client for the sls HTTP API (srt-live-server/API.md). Every response is parsed here,
// so the UI only sees plain pairs and one normalized stats shape.

export class ApiError extends Error {
  constructor(status, message, code = null) {
    super(message);
    this.status = status; // 0: no HTTP response at all (down, wrong address, CORS, mixed content)
    this.code = code; // set when the page names the problem itself (network, timeout, notjson, http, format);
    // null when message is the text sls sent
  }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Stats state for one player ID: live | offline | unknown | limited | error.
// message is the text sls sent, or null; status and code tell the page what to say instead.
export function statsState(status, body, code = null) {
  if (status === 429) return { kind: 'limited' };
  if (status === 404) return { kind: 'unknown', status, code, message: body?.message || null };
  if (status !== 200 || body?.status !== 'ok') return { kind: 'error', status, code, message: body?.message || null };
  // Default format: { publisher }. Older sls builds (and ?legacy=1) use { publishers: { live } }.
  // The page shows these six numbers; a field sls did not send stays null and is hidden.
  const p = body.publisher ?? Object.values(body.publishers ?? {})[0];
  if (!p) return { kind: 'offline' };
  return {
    kind: 'live',
    pub: {
      bitrate: num(p.bitrate),
      rtt: num(p.rtt),
      dropped: num(p.dropped_pkts ?? p.pktRcvDrop),
      uptime: num(p.uptime),
      latency: num(p.latency),
      buffer: num(p.buffer ?? p.msRcvBuf),
    },
  };
}

function toPair(x) {
  return {
    publisher: String(x?.publisher ?? ''),
    player: String(x?.player ?? ''),
    description: typeof x?.description === 'string' ? x.description : '',
  };
}

export function createApi(base, key) {
  async function send(method, path, { body, auth = true } = {}) {
    const headers = {};
    if (auth) headers.Authorization = `Bearer ${key}`; // stats and health stay simple requests: no CORS preflight
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers,
        body: body && JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      throw e?.name === 'TimeoutError'
        ? new ApiError(0, 'request timed out', 'timeout')
        : new ApiError(0, 'no response from the server', 'network');
    }
    const data = await res.json().catch(() => null);
    if (!data) throw new ApiError(res.status, `HTTP ${res.status}, not an sls JSON response`, 'notjson');
    if (!res.ok) throw data.message ? new ApiError(res.status, data.message) : new ApiError(res.status, `HTTP ${res.status}`, 'http');
    return data;
  }

  return {
    health: () => send('GET', '/health', { auth: false }),
    async list() {
      const data = await send('GET', '/api/stream-ids');
      if (!Array.isArray(data.data)) throw new ApiError(200, 'unexpected response to GET /api/stream-ids', 'format');
      return data.data.map(toPair);
    },
    create: (pair) => send('POST', '/api/stream-ids', { body: pair }),
    remove: (player) => send('DELETE', `/api/stream-ids/${encodeURIComponent(player)}`),
    stats: (player) =>
      send('GET', `/stats/${encodeURIComponent(player)}`, { auth: false }).then(
        (data) => statsState(200, data),
        (e) => statsState(e.status, { message: e.code ? null : e.message }, e.code),
      ),
  };
}
