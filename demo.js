// In-memory stand-in for the sls API, used with ?demo=1. Same interface as createApi().
import { ApiError, statsState } from './api.js';
import { newStreamId } from './lib.js';

export function createDemoApi() {
  const pairs = [];
  const profile = new Map(); // player ID -> 'srtla' | 'srt' | 'off'
  const add = (description, kind) => {
    const pair = { publisher: newStreamId('live'), player: newStreamId('play'), description };
    pairs.push(pair);
    profile.set(pair.player, kind);
  };
  add('Backpack: Moblin over SRTLA, two modems', 'srtla');
  add('Studio PC: OBS over SRT', 'srt');
  add('', 'off');

  const since = Date.now() - 4_521_000;
  const jitter = (v, spread) => v * (1 + (Math.random() - 0.5) * spread);
  const later = (value) => new Promise((resolve) => setTimeout(() => resolve(value), 150));

  function publisher(kind) {
    const uptime = Math.round((Date.now() - since) / 1000);
    if (kind === 'srt') {
      const bitrate = jitter(6000, 0.15);
      return { bitrate, throughput: bitrate * 1.04, rtt: jitter(24, 0.4), dropped_pkts: 3, uptime: uptime - 1800, latency: 2000, buffer: jitter(1990, 0.02) };
    }
    const peers = [
      { connection_id: '5c1e09a4', bitrate: jitter(3400, 0.3), jitter: jitter(2.4, 0.6), uptime },
      { connection_id: 'b27f6d31', bitrate: jitter(1900, 0.5), jitter: jitter(7.9, 0.6), uptime: uptime - 312 },
    ].map((p) => ({ ...p, throughput: p.bitrate * 1.05 }));
    const sum = (k) => peers.reduce((t, p) => t + p[k], 0);
    return { bitrate: sum('bitrate'), throughput: sum('throughput'), rtt: jitter(48, 0.4), dropped_pkts: 17, uptime, latency: 3000, buffer: jitter(2950, 0.02), peers };
  }

  return {
    health: () => later({ status: 'ok', service: 'srt-live-server', version: 'demo' }),
    list: () => later(pairs.map((p) => ({ ...p }))),
    async create(pair) {
      await later();
      if (pairs.some((p) => p.player === pair.player)) throw new ApiError(409, `Stream ID with player '${pair.player}' already exists`);
      pairs.push({ ...pair });
      profile.set(pair.player, 'off');
    },
    async remove(player) {
      await later();
      const i = pairs.findIndex((p) => p.player === player);
      if (i < 0) throw new ApiError(404, 'Stream ID not found');
      pairs.splice(i, 1);
    },
    async stats(player) {
      await later();
      const kind = profile.get(player);
      if (!kind || !pairs.some((p) => p.player === player)) return statsState(404, { message: 'Invalid player key' });
      if (kind === 'off') return statsState(200, { status: 'ok', message: 'Publisher is currently not streaming' });
      return statsState(200, { status: 'ok', publisher: publisher(kind) });
    },
  };
}
