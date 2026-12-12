// In-memory stand-in for the sls API, used with ?demo=1. Same interface as createApi().
// Pairs and numbers follow the design brief: one SRTLA phone with a weak link, one healthy OBS
// machine, two idle pairs.
import { ApiError, parseHealth, statsState } from './api.ts';
import type { Api, Pair } from './types.ts';

export function createDemoApi(): Api {
  const pairs: Pair[] = [
    { description: '手機 IRL（SRTLA）', publisher: 'live_7c1e94b2a0d35f68', player: 'play_3f0a6d91c28e47b5' },
    { description: 'OBS 主機位', publisher: 'live_919aa34dafe8c409', player: 'play_4211d6b07c898713' },
    { description: '備用', publisher: 'live_51ab0c7e9d2f4a13', player: 'play_9e24c8b1f07d6a52' },
    { description: '測試用', publisher: 'live_a0f3e6d2c5b18749', player: 'play_62d7b9e0a4c1f835' },
  ];
  const profile = new Map([[pairs[0].player, 'srtla'], [pairs[1].player, 'srt']]); // others: offline

  const started = Date.now();
  const jitter = (v: number, spread: number) => v * (1 + (Math.random() - 0.5) * spread);
  const later = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 150));
  let dropped = 37; // the phone's counter grows now and then, which trips the "rising drops" warning

  function publisher(kind: string) {
    const up = Math.round((Date.now() - started) / 1000);
    if (kind === 'srt') {
      const bitrate = Math.round(jitter(6010, 0.02));
      return { bitrate, throughput: Math.round(bitrate * 1.03), rtt: jitter(0.4, 0.5), dropped_pkts: 0, uptime: 24 * 60 + up, latency: 500, buffer: Math.round(jitter(470, 0.03)) };
    }
    if (Math.random() < 0.4) dropped += 1 + Math.floor(Math.random() * 3);
    const peers = [
      { connection_id: '5c1e09a4', bitrate: Math.round(jitter(3100, 0.3)), jitter: jitter(2.4, 0.6), uptime: 72 * 60 + up },
      { connection_id: 'b27f6d31', bitrate: Math.round(jitter(1700, 0.5)), jitter: jitter(7.9, 0.6), uptime: 58 * 60 + up },
    ].map((p) => ({ ...p, throughput: Math.round(p.bitrate * 1.05) }));
    const sum = (k: 'bitrate' | 'throughput') => peers.reduce((t, p) => t + p[k], 0);
    return { bitrate: sum('bitrate'), throughput: sum('throughput'), rtt: Math.round(jitter(86, 0.3)), dropped_pkts: dropped, uptime: 72 * 60 + up, latency: 2000, buffer: Math.round(jitter(1640, 0.04)), peers };
  }

  return {
    health: () => later(parseHealth({ status: 'ok', service: 'srt-live-server', version: 'demo' })),
    list: () => later(pairs.map((p) => ({ ...p }))),
    async create(pair) {
      await later(null);
      if (pairs.some((p) => p.player === pair.player)) throw new ApiError(409, `Stream ID with player '${pair.player}' already exists`);
      pairs.push({ ...pair });
    },
    async remove(player) {
      await later(null);
      const i = pairs.findIndex((p) => p.player === player);
      if (i < 0) throw new ApiError(404, 'Stream ID not found');
      pairs.splice(i, 1);
    },
    async stats(player) {
      await later(null);
      if (!pairs.some((p) => p.player === player)) return statsState(404, { message: 'Invalid player key' });
      const kind = profile.get(player);
      if (!kind) return statsState(200, { status: 'ok', message: 'Publisher is currently not streaming' });
      return statsState(200, { status: 'ok', publisher: publisher(kind) });
    },
  };
}
