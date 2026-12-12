// #wall: a tile for each live pair, in list order, and a note once a poll has answered and nothing is
// live (app.js renderWall, fillTile). A tile is a button that opens the pair's drawer.
//
// A tile React moves to a new place keeps focus: after a commit, React DOM focuses again the element
// that had focus before it, as app.js's syncChildren did.
import { memo } from 'react';
import { useActions, useStore, useT } from '../hooks.ts';
import type { Translate } from '../i18n.ts';
import { fmt, sparkPoints } from '../lib.ts';
import { entryOf } from '../store.ts';
import type { LiveEntry, Pair, Publisher, Sample } from '../types.ts';
import { pairLabel, upText } from '../words.ts';
import { Icon, NameSpan } from './shared.tsx';

const BLINK_MS = 1500; // the warning triangle blinks only when a warning starts

export function Wall() {
  const t = useT();
  const pairs = useStore((s) => s.pairs);
  const anyLive = useStore((s) => s.pairs.some((p) => entryOf(s, p.player).last?.kind === 'live'));
  const polled = useStore((s) => s.lastUpdate !== null);
  return (
    <div className="wall" id="wall">
      {pairs.map((p) => <Tile key={p.player} pair={p} />)}
      {!anyLive && polled && <p className="empty" data-i18n="emptyLive">{t('emptyLive')}</p>}
    </div>
  );
}

// Renders nothing while the pair is not live.
function Tile({ pair }: { pair: Pair }) {
  const t = useT();
  const actions = useActions();
  const entry = useStore((s) => entryOf(s, pair.player));
  const selected = useStore((s) => s.drawer?.player === pair.player);
  if (entry.last?.kind !== 'live') return null;
  return (
    <button type="button" className={`tile tile-live${entry.warn.warn ? ' is-warn' : ''}${selected ? ' is-selected' : ''}`}
      aria-controls="drawer" data-kind="tile" data-player={pair.player} aria-expanded={selected}
      aria-label={pairLabel(t, pair, entry, false)} onClick={() => actions.activatePair(pair.player, 'tile')}>
      <Face pair={pair} entry={entry} pub={entry.last.pub} t={t} />
    </button>
  );
}

// What the tile shows; pub is the live entry's numbers. Drawn again when the pair, its numbers or the
// language change, as app.js redrew every tile on each update, but not when the tile is selected:
// selecting a tile that just started to blink lets the blink run on.
const Face = memo(function Face({ pair, entry, pub, t }: { pair: Pair; entry: LiveEntry; pub: Publisher; t: Translate }) {
  const w = entry.warn;
  const blink = entry.warnSince != null && Date.now() - entry.warnSince < BLINK_MS;
  return (
    <>
      <span className="screen">
        <span className="osd-top">
          <span className="health">
            {w.warn ? <Icon name="tri" className={blink ? 'tri blink' : 'tri'} /> : <span className="lamp lamp-ok"></span>}
            <span className="health-text">{t(w.warn ? 'unstable' : 'stable')}</span>
          </span>
          {pub.uptime != null && (
            <span className="up"><span className="k">{t('uptimeK')}</span><span className="num">{upText(t, pub.uptime)}</span></span>
          )}
        </span>
        <span className="mid">
          <span className="readout"><span className="big num">{fmt.num(pub.bitrate)}</span><span className="unit">kb/s</span></span>
          <Sparkline hist={entry.hist} />
        </span>
        <span className="osd-bottom">
          {pub.rtt != null && <Metric k="rtt" value={`${fmt.num(pub.rtt)} ms`} over={w.rtt} t={t} />}
          {pub.dropped != null && <Metric k="drop" value={fmt.num(pub.dropped)} over={w.drop} t={t} />}
        </span>
      </span>
      <span className="umd">
        <span className="tally"><span className="t">{t('live')}</span></span>
        <NameSpan className="name" pair={pair} t={t} />
        <span className="hint"><span className="hint-text">{t('openHint')}</span><Icon name="chev" /></span>
      </span>
    </>
  );
});

function Metric({ k, value, over, t }: { k: 'rtt' | 'drop'; value: string; over: boolean; t: Translate }) {
  return (
    <span className={over ? 'm over' : 'm'}>
      <span className="k">{t(k)}</span>
      <span className="v num">{value}</span>
      {over && <Icon name="up" />}
    </span>
  );
}

// The bitrate the page polled in the last two minutes; the dot marks the newest sample.
function Sparkline({ hist }: { hist: readonly Sample[] }) {
  const pts = sparkPoints(hist, { width: 100, height: 40 });
  const last = pts.at(-1);
  return (
    <span className="spark" aria-hidden="true">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none">
        <line className="base" x1={0} x2={100} y1={40} y2={40} />
        {pts.length > 1 && <polyline points={pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')} />}
      </svg>
      <span className="spark-dot" hidden={!last} style={last && { top: `${((last[1] / 40) * 100).toFixed(1)}%` }}></span>
    </span>
  );
}
