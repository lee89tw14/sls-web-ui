// The header (index.html #rack): name, sls status and version, the time of the last update, then
// Refresh, New pair, Settings, the language switch and Log out. Signed-out pages hide the .signed
// buttons through CSS (body:not(.signed-in)).
import type { MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { useActions, useStore, useT } from '../hooks.ts';
import { isLang } from '../i18n.ts';
import { fmt } from '../lib.ts';
import type { ServerStatus, StringKey } from '../types.ts';
import { Icon, lines, spinRefreshIcons } from './shared.tsx';

const SERVER_TEXT = { ok: 'srvOk', down: 'srvDown', wait: 'srvWait' } as const satisfies Record<ServerStatus['state'], StringKey>;

export function Header({ inert }: { inert: boolean }) {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const server = useStore((s) => s.server);
  const lastUpdate = useStore((s) => s.lastUpdate);
  const demo = useStore((s) => s.demo);
  const oldUiUrl = useStore((s) => s.oldUiUrl);
  const actions = useActions();
  const textKey = SERVER_TEXT[server.state];
  const logoutKey = demo ? 'exitDemo' : 'logout';

  function switchLang(e: MouseEvent<HTMLButtonElement>) {
    const button = e.currentTarget;
    const l = button.dataset.lang;
    if (!isLang(l)) return;
    flushSync(() => actions.setLang(l));
    // on a phone the pressed button hides; keep focus on the one that is left
    if (document.activeElement === button && !button.offsetParent) button.parentElement?.querySelector<HTMLElement>('[aria-pressed="false"]')?.focus();
  }

  return (
    <header className="rack" id="rack" inert={inert}>
      {lines(1,
        <div className="brand">
          {lines(2,
            <p className="app" data-i18n="app">{t('app')}</p>,
            <span className="srv" id="srv" data-state={server.state}>
              <span className="lamp" aria-hidden="true"></span>
              <span id="srv-text" data-i18n={textKey}>{t(textKey)}</span>
              <span className="ver" id="srv-ver" data-i18n={server.state === 'ok' && demo ? 'demoData' : undefined}>
                {server.state !== 'ok' ? '' : demo ? t('demoData') : server.text}
              </span>
            </span>)}
        </div>,
        <div className="tools">
          {lines(2,
            <span className="updated" id="updated" data-i18n={lastUpdate ? 'updated' : undefined}>
              {lastUpdate ? t('updated', { t: fmt.clock(lastUpdate) }) : ''}
            </span>,
            <a className="old-ui" id="old-ui" href={oldUiUrl ?? './'} hidden={!oldUiUrl} data-i18n="oldUi">{t('oldUi')}</a>,
            <button type="button" className="btn act-refresh signed" data-act="refresh" data-i18n-aria="refresh" aria-label={t('refresh')}
              onClick={() => { spinRefreshIcons(); void actions.refresh(); }}>
              <Icon name="refresh" /><span className="lbl" data-i18n="refresh">{t('refresh')}</span>
            </button>,
            <button type="button" className="btn btn-primary act-new signed" data-act="new" onClick={() => actions.openNew()}>
              <Icon name="plus" /><span data-i18n="newPair">{t('newPair')}</span>
            </button>,
            <button type="button" className="btn act-settings" data-act="settings" data-i18n-aria="settings" aria-label={t('settings')}
              onClick={() => actions.openSettings()}>
              <Icon name="sliders" /><span className="lbl" data-i18n="settings">{t('settings')}</span>
            </button>,
            <div className="lang" role="group" data-i18n-aria="langGroup" aria-label={t('langGroup')}>
              {lines(3,
                <button type="button" data-lang="zh" lang="zh-Hant" aria-pressed={lang === 'zh'} onClick={switchLang}>中文</button>,
                <button type="button" data-lang="en" lang="en" aria-pressed={lang === 'en'} onClick={switchLang}>EN</button>)}
            </div>,
            <button type="button" className="btn act-logout signed" id="btn-logout" data-act="logout" data-i18n-aria={logoutKey} aria-label={t(logoutKey)}
              onClick={() => actions.logout()}>
              <Icon name="logout" /><span className="lbl" id="logout-label" data-i18n={logoutKey}>{t(logoutKey)}</span>
            </button>)}
        </div>)}
    </header>
  );
}
