// #list: a row for every pair, live or not, in the order sls lists them, or a note when there is none
// (app.js renderList, fillRow). Empty until the board is first shown. A row is a button that opens
// the pair's drawer.
//
// A row React moves to a new place keeps focus: after a commit, React DOM focuses again the element
// that had focus before it, as app.js's syncChildren did.
import type { ReactNode } from 'react';
import { useActions, useStore, useT } from '../hooks.ts';
import type { Translate } from '../i18n.ts';
import { fmt, uptimeParts } from '../lib.ts';
import { entryOf } from '../store.ts';
import type { Assessment, Pair, Publisher, StringKey } from '../types.ts';
import { pairLabel, rowState } from '../words.ts';
import { Icon, NameSpan } from './shared.tsx';

const CELLS = ['c-br', 'c-rtt', 'c-drop', 'c-up'] as const;

export function List() {
  const t = useT();
  const shown = useStore((s) => s.boardShown);
  const pairs = useStore((s) => s.pairs);
  return (
    <ul className="list" id="list">
      {shown && pairs.map((p) => <Row key={p.player} pair={p} />)}
      {shown && !pairs.length && <li className="empty" data-i18n="emptyList">{t('emptyList')}</li>}
    </ul>
  );
}

function Row({ pair }: { pair: Pair }) {
  const t = useT();
  const actions = useActions();
  const entry = useStore((s) => entryOf(s, pair.player));
  const selected = useStore((s) => s.drawer?.player === pair.player);
  const pub = entry.last?.kind === 'live' ? entry.last.pub : null;
  return (
    <li>
      <button type="button" className={`row${pub ? '' : ' is-off'}${selected ? ' is-selected' : ''}`}
        aria-controls="drawer" data-kind="row" data-player={pair.player} aria-expanded={selected}
        aria-label={pairLabel(t, pair, entry, true)} onClick={() => actions.activatePair(pair.player, 'row')}>
        <span className={pub ? 'lmp' : 'lmp is-off'} aria-hidden="true"></span>
        <span className="r-state">{t(rowState(entry))}</span>
        <NameSpan className="r-name" pair={pair} t={t} />
        {pub ? <LiveCells pub={pub} warn={entry.warn} t={t} /> : CELLS.map((c) => <span key={c} className={`c-n ${c}`}></span>)}
        <Icon name="chev" className="r-chev" />
      </button>
    </li>
  );
}

// The four numbers of a live row; a number sls did not send leaves its cell empty.
function LiveCells({ pub, warn: w, t }: { pub: Publisher; warn: Assessment; t: Translate }) {
  const cell = (cls: (typeof CELLS)[number], v: number | null, parts: (v: number) => ReactNode, cap: StringKey, over = false) =>
    v == null ? <span className={`c-n ${cls}`}></span> : (
      <span className={`c-n ${cls}${over ? ' over' : ''}`}>
        <span className="v">{parts(v)}{over && <Icon name="up" />}</span>
        <span className="cap">{t(cap)}</span>
      </span>
    );
  const num = (v: number) => <span className="num">{fmt.num(v)}</span>;
  const unit = (u: string) => <span className="u">{u}</span>;
  return (
    <>
      {cell('c-br', pub.bitrate, (v) => <>{num(v)}{unit('kb/s')}</>, 'bitrate')}
      {cell('c-rtt', pub.rtt, (v) => <>{num(v)}{unit('ms')}</>, 'rtt', w.rtt)}
      {cell('c-drop', pub.dropped, num, 'drop', w.drop)}
      {cell('c-up', pub.uptime, (v) => <Uptime seconds={v} t={t} />, 'uptime')}
    </>
  );
}

// Uptime for the list: digits in the readout face, units small.
function Uptime({ seconds, t }: { seconds: number; t: Translate }) {
  const { h, m, s } = uptimeParts(seconds);
  const d = (v: number) => <span className="num">{v}</span>;
  const u = (k: StringKey) => <small>{t(k)}</small>;
  return h ? <>{d(h)}{u('unitH')}{d(m)}{u('unitM')}</> : m ? <>{d(m)}{u('unitM')}</> : <>{d(s)}{u('unitS')}</>;
}
