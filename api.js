// Client for the sls HTTP API (srt-live-server/API.md). Every response is parsed here,
// so the UI only sees plain pairs and one normalized stats shape.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status; // 0: no HTTP response at all (down, wrong address, CORS, mixed content)
  }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Stats state for one player ID: live | offline | unknown | limited | error.
export function statsState(status, body) {
  if (status === 429) return { kind: 'limited' };
  if (status === 404) return { kind: 'unknown', message: body?.message || 'Not found' };
  if (status !== 200 || body?.status !== 'ok') return { kind: 'error', message: body?.message || `HTTP ${status}` };
  // Default format: { publisher }. Older sls builds (and ?legacy=1) use { publishers: { live } }.
  const p = body.publisher ?? Object.values(body.publishers ?? {})[0];
  if (!p) return { kind: 'offline' };
  return {
    kind: 'live',
    pub: {
      bitrate: num(p.bitrate),
      throughput: num(p.throughput),
      rtt: num(p.rtt),
      dropped: num(p.dropped_pkts ?? p.pktRcvDrop),
      lost: num(p.pktRcvLoss),
      uptime: num(p.uptime),
      latency: num(p.latency),
      buffer: num(p.buffer ?? p.msRcvBuf),
      peers: Array.isArray(p.peers)
        ? p.peers.map((x) => ({
            id: String(x?.connection_id ?? '?'),
            bitrate: num(x?.bitrate),
            throughput: num(x?.throughput),
            jitter: num(x?.jitter),
            uptime: num(x?.uptime),
          }))
        : null,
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
      throw new ApiError(0, e?.name === 'TimeoutError' ? 'request timed out' : 'no response from the server');
    }
    const data = await res.json().catch(() => null);
    if (!data) throw new ApiError(res.status, `HTTP ${res.status}, not an sls JSON response`);
    if (!res.ok) throw new ApiError(res.status, data.message || `HTTP ${res.status}`);
    return data;
  }

  return {
    health: () => send('GET', '/health', { auth: false }),
    async list() {
      const data = await send('GET', '/api/stream-ids');
      if (!Array.isArray(data.data)) throw new ApiError(200, 'unexpected response to GET /api/stream-ids');
      return data.data.map(toPair);
    },
    create: (pair) => send('POST', '/api/stream-ids', { body: pair }),
    remove: (player) => send('DELETE', `/api/stream-ids/${encodeURIComponent(player)}`),
    stats: (player) =>
      send('GET', `/stats/${encodeURIComponent(player)}`, { auth: false }).then(
        (data) => statsState(200, data),
        (e) => (e.status ? statsState(e.status, { message: e.message }) : { kind: 'error', message: e.message }),
      ),
  };
}
