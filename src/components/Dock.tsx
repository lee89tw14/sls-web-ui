// The phone dock (index.html #dock): Refresh, New pair and Settings at the bottom of the screen below
// 900 px, for signed-in pages only (style.css).
import { useActions, useT } from '../hooks.ts';
import { Icon, lines, spinRefreshIcons } from './shared.tsx';

export function Dock({ inert }: { inert: boolean }) {
  const t = useT();
  const actions = useActions();
  return (
    <nav className="dock signed" id="dock" data-i18n-aria="dockLabel" aria-label={t('dockLabel')} inert={inert}>
      {lines(1,
        <button type="button" className="btn act-refresh" data-act="refresh" onClick={() => { spinRefreshIcons(); void actions.refresh(); }}>
          <Icon name="refresh" /><span data-i18n="refresh">{t('refresh')}</span>
        </button>,
        <button type="button" className="btn btn-primary act-new" data-act="new" onClick={() => actions.openNew()}>
          <Icon name="plus" /><span data-i18n="newPair">{t('newPair')}</span>
        </button>,
        <button type="button" className="btn act-settings" data-act="settings" onClick={() => actions.openSettings()}>
          <Icon name="sliders" /><span data-i18n="settings">{t('settings')}</span>
        </button>)}
    </nav>
  );
}
