// #board: the wall of live pairs above the list of every pair (index.html). Hidden until the first
// sign-in; Wall and List fill their own containers.
import { useStore, useT } from '../hooks.ts';
import { List } from './List.tsx';
import { lines } from './shared.tsx';
import { Wall } from './Wall.tsx';

export function Board() {
  const t = useT();
  const shown = useStore((s) => s.view.kind === 'board');
  const boardShown = useStore((s) => s.boardShown);
  const count = useStore((s) => s.pairs.length);
  return (
    <div id="board" hidden={!shown}>
      {lines(2,
        <section aria-labelledby="wall-title">
          {lines(3,
            <h2 className="vh" id="wall-title" data-i18n="wallTitle">{t('wallTitle')}</h2>,
            <Wall />)}
        </section>,
        <section className="roster" aria-labelledby="list-title">
          {lines(3,
            <div className="roster-head">
              {lines(4,
                <h2 id="list-title" data-i18n="listTitle">{t('listTitle')}</h2>,
                <span className="count" id="count" data-i18n={boardShown ? 'count' : undefined}>{boardShown ? t('count', { n: count }) : ''}</span>)}
            </div>,
            <div className="cols" aria-hidden="true">
              {lines(4,
                <span className="h-st" data-i18n="colStatus">{t('colStatus')}</span>,
                <span className="h-name" data-i18n="colName">{t('colName')}</span>,
                <span className="h-n"><span data-i18n="bitrate">{t('bitrate')}</span><small>kb/s</small></span>,
                <span className="h-n"><span data-i18n="rtt">{t('rtt')}</span><small>ms</small></span>,
                <span className="h-n" data-i18n="drop">{t('drop')}</span>,
                <span className="h-n" data-i18n="uptime">{t('uptime')}</span>,
                <span></span>)}
            </div>,
            <List />)}
        </section>)}
    </div>
  );
}
