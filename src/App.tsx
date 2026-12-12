// The page: header, stage (banner, #view, #board), dock, the drawer with its scrim, the two dialogs,
// toast and announcer. App also owns what sits on <html> and <body>: lang, title, the classes
// signed-in / drawer-open / no-anim, the phone sheet's modal state (scrim, inert, no page scroll),
// and moving focus when the store asks for it.
import { useEffect, useLayoutEffect, useState } from 'react';
import { useActions, useDesk, useStore, useT } from './hooks.ts';
import { HTML_LANG } from './i18n.ts';
import type { FocusTarget } from './store.ts';
import { Banner } from './components/Banner.tsx';
import { Board } from './components/Board.tsx';
import { Dock } from './components/Dock.tsx';
import { Drawer } from './components/Drawer.tsx';
import { Header } from './components/Header.tsx';
import { NewPairDialog } from './components/NewPairDialog.tsx';
import { SettingsDialog } from './components/SettingsDialog.tsx';
import { lines, visibleElement } from './components/shared.tsx';
import { Announcer, Toast } from './components/Toast.tsx';
import { ViewPane } from './components/View.tsx';

export function App() {
  const t = useT();
  const lang = useStore((s) => s.lang);
  const signedIn = useStore((s) => s.view.kind === 'board');
  const drawerOpen = useStore((s) => s.drawer !== null);
  const focus = useStore((s) => s.focus);
  const desk = useDesk();
  const modal = drawerOpen && !desk; // the phone bottom sheet: scrim, everything behind it inert

  useLayoutEffect(() => {
    document.documentElement.lang = HTML_LANG[lang];
    document.title = t('docTitle');
  }, [lang, t]);
  useLayoutEffect(() => { document.body.classList.toggle('signed-in', signedIn); }, [signedIn]);
  useLayoutEffect(() => { document.body.classList.toggle('drawer-open', drawerOpen); }, [drawerOpen]);
  useLayoutEffect(() => { document.body.style.overflow = modal ? 'hidden' : ''; }, [modal]);
  useLayoutEffect(() => { if (focus) moveFocus(focus.to); }, [focus]);
  useEffect(() => {
    // transitions stay off until the first state is on screen
    requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-anim')));
  }, []);

  return (
    <>
      <Header inert={modal} />
      <main className="stage" id="stage" inert={modal}>
        {lines(1,
          <h1 className="vh" data-i18n="app">{t('app')}</h1>,
          <Banner />,
          <ViewPane />,
          <Board />)}
      </main>
      <Dock inert={modal} />
      <Scrim modal={modal} />
      <Drawer modal={modal} />
      <NewPairDialog />
      <SettingsDialog />
      <Toast />
      <Announcer />
    </>
  );
}

// Behind the phone bottom sheet; it fades in a frame after it appears. A click closes the drawer.
function Scrim({ modal }: { modal: boolean }) {
  const actions = useActions();
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (!modal) return;
    const frame = requestAnimationFrame(() => setLit(true));
    return () => {
      cancelAnimationFrame(frame);
      setLit(false);
    };
  }, [modal]);
  return <div className={modal && lit ? 'scrim show' : 'scrim'} id="scrim" hidden={!modal} onClick={() => actions.closeDrawer()}></div>;
}

function moveFocus(to: FocusTarget) {
  if (to.kind === 'firstRowOrNew') {
    (document.querySelector<HTMLElement>('#list .row') ?? visibleElement('.act-new'))?.focus();
    return;
  }
  const { kind, player } = to.trigger;
  const find = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.dataset.player === player);
  ((kind === 'tile' ? find('#wall .tile') : undefined) ?? find('#list .row'))?.focus();
}
