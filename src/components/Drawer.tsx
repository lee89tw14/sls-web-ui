// The pair panel, #drawer (app.js 625-887): a side panel from 900 px, a modal bottom sheet below. It shows
// the pair of state.drawer: name, close button, state line, the live numbers with their warning line, the
// five URLs with Copy, and Delete with its inline confirmation. Escape closes it; on a phone, Tab stays
// inside. App owns the scrim, body.drawer-open, inert behind the sheet, and focus after a close or delete.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useActions, useStore } from '../hooks.ts';
import { translate, type Translate } from '../i18n.ts';
import { fmt, pairUrls, type UrlKey, type UrlRow } from '../lib.ts';
import { entryOf, NO_STATS } from '../store.ts';
import type { Assessment, Lang, LiveEntry, Pair, Publisher } from '../types.ts';
import { nameOf, rowState, statsErrText, upText, warnText } from '../words.ts';
import { Icon, lines, NameSpan } from './shared.tsx';

export interface DrawerProps {
  /** The drawer is open on a phone-width page: it is a modal bottom sheet (aria-modal="true", Tab
   *  stays inside). App derives it from state.drawer and the 900 px media query and also uses it for
   *  the scrim and for inert on #rack, #stage and #dock. */
  modal: boolean;
}

/** What the panel shows. A new open or a language switch builds the panel afresh. */
interface Shown {
  readonly opened: number;
  readonly pair: Pair;
  readonly entry: LiveEntry;
  readonly lang: Lang;
}

export function Drawer({ modal }: DrawerProps) {
  const actions = useActions();
  const drawer = useStore((s) => s.drawer);
  const pair = useStore((s) => s.pairs.find((p) => p.player === s.drawer?.player));
  const entry = useStore((s) => (s.drawer ? entryOf(s, s.drawer.player) : NO_STATS));
  const lang = useStore((s) => s.lang);
  const open = drawer !== null;
  // While open, the panel follows the store. Once closed it keeps its last content, as app.js does, so
  // the sheet slides out whole, even after a delete.
  const [shown, setShown] = useState<Shown | null>(null);
  if (drawer && pair && (shown?.opened !== drawer.opened || shown.pair !== pair || shown.entry !== entry || shown.lang !== lang)) {
    setShown({ opened: drawer.opened, pair, entry, lang });
  }
  // The delete confirmation, tied to the open it was asked in, and why the delete failed. It lives here,
  // not in Panel, so it survives the rebuild on a language switch, including an error that comes back
  // from a request sent before the switch. A new open starts without one.
  const [confirm, setConfirmState] = useState<{ readonly opened: number; readonly error: string } | null>(null);
  const ref = useRef<HTMLElement>(null);

  // Each open starts at the top and focuses the title: at once when another pair's panel was open,
  // after the slide-in otherwise.
  useLayoutEffect(() => {
    const aside = ref.current;
    if (!drawer || !aside) return;
    aside.scrollTop = 0;
    const timer = setTimeout(() => document.getElementById('drawer-title')?.focus({ preventScroll: true }), drawer.wasOpen ? 0 : 60);
    return () => clearTimeout(timer);
  }, [drawer]);

  // Escape closes the drawer and, on a phone, Tab stays in it; an open dialog keeps its own keys.
  useEffect(() => {
    const aside = ref.current;
    if (!open || !aside) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        actions.closeDrawer();
      } else if (e.key === 'Tab' && modal) trapTab(e, aside);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, modal, actions]);

  return (
    <aside ref={ref} className={open ? 'drawer open' : 'drawer'} id="drawer" role="dialog" aria-labelledby="drawer-title"
      aria-modal={open ? modal : undefined} inert={!open}>
      {lines(1,
        <div className="grab" aria-hidden="true"></div>,
        <div id="drawer-body">
          {shown && (
            <Panel key={`${shown.opened} ${shown.lang}`} shown={shown}
              confirm={confirm?.opened === shown.opened ? confirm : null}
              setConfirm={(on) => setConfirmState(on ? { opened: shown.opened, error: '' } : null)}
              setError={(error) => setConfirmState((c) => (c?.opened === shown.opened ? { ...c, error } : c))} />
          )}
        </div>)}
    </aside>
  );
}

// The phone sheet is modal: Tab from the last control goes to the first, Shift+Tab from the first (or
// from outside the sheet) to the last.
function trapTab(e: KeyboardEvent, aside: HTMLElement) {
  const items = [...aside.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => el.offsetParent !== null && !el.matches(':disabled'));
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return;
  if (e.shiftKey && (document.activeElement === first || !aside.contains(document.activeElement))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

interface PanelProps {
  readonly shown: Shown;
  /** The delete confirmation and its error, or null when the delete button shows. */
  readonly confirm: { readonly error: string } | null;
  /** Show the confirmation (with no error) or the delete button. */
  readonly setConfirm: (on: boolean) => void;
  readonly setError: (error: string) => void;
}

/** The Copy button that says Copied (for 2 s after a copy), and the ones used before: app.js leaves
 *  data-state="" on a button once its Copied wears off. */
interface CopyState {
  readonly copied: UrlKey | null;
  readonly used: ReadonlySet<UrlKey>;
}

// #drawer-body's content (app.js buildDrawer). Keyed by the open and the language, so either one builds
// it afresh, as app.js does: Copy buttons say Copy again, the yes button is enabled again.
function Panel({ shown: { pair, entry, lang }, confirm, setConfirm, setError }: PanelProps) {
  const actions = useActions();
  const cfg = useStore((s) => s.cfg);
  const t: Translate = (key, vars) => translate(lang, key, vars);
  const [copy, setCopy] = useState<CopyState>({ copied: null, used: new Set() });
  const [busy, setBusy] = useState(false); // the delete request is out: the yes button is disabled
  const copyTimer = useRef(0);
  const dangerRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const st = rowState(entry);
  const note = subNote(t, entry.last);

  async function copyUrl(button: HTMLButtonElement, u: UrlRow, what: string) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(u.url); // exists only in secure contexts (HTTPS, localhost)
      ok = true;
    } catch {
      ok = selectionCopy(u.url); // plain-HTTP pages have no Clipboard API; a selection copy still works there
      button.focus();
    }
    if (!ok) {
      const target = document.getElementById(`u-${u.key}`);
      if (target) getSelection()?.selectAllChildren(target); // let the user press Ctrl+C
      actions.toast(t('copyFail'));
      return;
    }
    setCopy((c) => ({ copied: u.key, used: new Set(c.used).add(u.key) }));
    actions.announce(t('copiedWhat', { what }));
    clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopy((c) => (c.copied === u.key ? { ...c, copied: null } : c)), 2000);
  }

  // A fresh confirmation each time (no error, the yes button enabled), with focus on Cancel.
  function askDelete() {
    flushSync(() => {
      setConfirm(true);
      setBusy(false);
    });
    cancelRef.current?.focus();
    dangerRef.current?.scrollIntoView({ block: 'nearest' });
  }

  function keepPair() {
    flushSync(() => setConfirm(false));
    deleteRef.current?.focus();
  }

  async function deletePair() {
    setBusy(true);
    const outcome = await actions.deleteSelected();
    if (outcome.kind === 'done') return; // the drawer closed; the panel slides out as it is
    setBusy(false);
    if (outcome.kind === 'failed') setError(outcome.message);
  }

  return (
    <>
      <div className="d-head">
        <h2 id="drawer-title" tabIndex={-1}><NameSpan className="d-name" pair={pair} t={t} /></h2>
        <button type="button" className="btn icon-btn d-close" data-close="" aria-label={t('close')} onClick={() => actions.closeDrawer()}>
          <Icon name="x" />
        </button>
        <p className="d-sub">
          <span className={st === 'live' ? 'tally' : 'tally is-off'}><span className="t">{t(st)}</span></span>
          {note ? <span>{note}</span> : null}
        </p>
      </div>
      <div>{entry.last?.kind === 'live' ? <Readout t={t} pub={entry.last.pub} warn={entry.warn} /> : null}</div>
      <section className="conn" aria-labelledby="conn-title">
        <h3 className="vh" id="conn-title">{t('connTitle')}</h3>
        {pairUrls(cfg, pair).map((u) => {
          // one copyable URL; the shown text is the copied string, split so lines break before ?streamid=
          const what = u.sub ? `${u.label} ${t(u.sub)}` : u.label;
          const copied = copy.copied === u.key;
          return (
            <div key={u.key} className={copied ? 'crow is-copied' : 'crow'} data-row={u.key}>
              <span className="clabel">{u.label}{u.sub ? <small>{t(u.sub)}</small> : null}</span>
              <code className="url" id={`u-${u.key}`}>
                <span className="seg">{u.base}</span>
                <span className="seg"><span className="key">{u.path}</span><b>{u.id}</b></span>
                {u.post ? <span className="seg">{u.post}</span> : null}
              </code>
              <button type="button" className="btn copy" data-copy={u.url} data-target={`u-${u.key}`} data-what={what}
                data-state={copied ? 'copied' : copy.used.has(u.key) ? '' : undefined} onClick={(e) => void copyUrl(e.currentTarget, u, what)}>
                <Icon name={copied ? 'check' : 'copy'} />
                <span className="copy-label">{t(copied ? 'copied' : 'copy')}</span>
                <span className="vh">{` ${what} URL`}</span>
              </button>
            </div>
          );
        })}
      </section>
      <div className="danger-zone" ref={dangerRef}>
        {confirm ? (
          <div className="confirm" role="group" aria-labelledby="del-q">
            <p id="del-q">{t('delQ', { name: nameOf(t, pair) })}</p>
            <p className="form-error" id="del-error" role="alert">{confirm.error}</p>
            <div className="acts">
              <button ref={cancelRef} type="button" className="btn" data-del-cancel="" onClick={keepPair}><span className="t">{t('cancel')}</span></button>
              <button type="button" className="btn btn-danger-solid" data-del-yes="" disabled={busy} onClick={() => void deletePair()}>
                <span className="t">{t('delConfirm')}</span>
              </button>
            </div>
          </div>
        ) : (
          <button ref={deleteRef} type="button" className="btn btn-danger" data-del="" onClick={askDelete}>
            <Icon name="trash" /><span>{t('del')}</span>
          </button>
        )}
      </div>
    </>
  );
}

// The note beside the state tally: the uptime, nothing publishing, still reading, or why there are no stats.
function subNote(t: Translate, s: LiveEntry['last']): string {
  if (s == null) return t('subCheck');
  if (s.kind === 'live') return s.pub.uptime != null ? t('subLive', { u: upText(t, s.pub.uptime) }) : '';
  if (s.kind === 'offline') return t('subOff');
  return t('subErr', { msg: statsErrText(t, s) });
}

type ReadoutKey = 'bitrate' | 'rtt' | 'drop' | 'uptime' | 'latency' | 'buffer';

// Up to six numbers; a field sls did not send is left out. An amber frame and a warning line when the
// health rule warns.
function Readout({ t, pub, warn }: { t: Translate; pub: Publisher; warn: Assessment }) {
  const cells: readonly { k: ReadoutKey; v: number | null; unit?: string; over?: boolean }[] = [
    { k: 'bitrate', v: pub.bitrate, unit: 'kb/s' },
    { k: 'rtt', v: pub.rtt, unit: 'ms', over: warn.rtt },
    { k: 'drop', v: pub.dropped, over: warn.drop },
    { k: 'uptime', v: pub.uptime },
    { k: 'latency', v: pub.latency, unit: 'ms' },
    { k: 'buffer', v: pub.buffer, unit: 'ms' },
  ];
  return (
    <div className={warn.warn ? 'readout-panel is-warn' : 'readout-panel'} role="group" aria-label={t('readoutLabel')}>
      <dl>
        {cells.map(({ k, v, unit, over }) => (v == null ? null : (
          <div key={k} className={over ? 'over' : undefined} data-k={k}>
            <dt>{t(k)}</dt>
            <dd className="num">{k === 'uptime' ? upText(t, v) : fmt.num(v)}{unit ? <small>{unit}</small> : null}{over ? <Icon name="up" /> : null}</dd>
          </div>
        )))}
      </dl>
      {warn.warn ? <p className="alarm"><Icon name="warn" /><span>{warnText(t, pub, warn)}</span></p> : null}
    </div>
  );
}

// Copy through a selected, invisible textarea: what works without the Clipboard API.
function selectionCopy(text: string): boolean {
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.setAttribute('aria-hidden', 'true');
  Object.assign(area.style, { position: 'fixed', top: '0', left: '0', opacity: '0' });
  area.value = text;
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch { /* blocked: not copied */ }
  area.remove();
  return ok;
}
