// The Settings dialog (index.html #dlg-settings): the values in use, read from config.js, the Old UI
// link (the header has no room for it on narrow phones), config.js's warnings and an API test.
// The values stay empty until the first open. Each open fills them again and clears the test result;
// they follow the language and stay after a close, as app.js's fillSettings() left them.
import { useState } from 'react';
import { useActions, useStore, useT } from '../hooks.ts';
import type { Translate } from '../i18n.ts';
import type { TestOutcome } from '../store.ts';
import type { Config, Message, StringKey, Vars } from '../types.ts';
import { errText } from '../words.ts';
import { ModalDialog } from './ModalDialog.tsx';
import { lines } from './shared.tsx';

/** What app.js's plain() or tx() left in an element: its words, and data-i18n when tx() set them. */
interface Fill {
  readonly text: string;
  readonly i18n?: StringKey;
}

const EMPTY: Fill = { text: '' };
const plain = (text: string): Fill => ({ text });
const tx = (t: Translate, key: StringKey, vars?: Vars): Fill => ({ text: t(key, vars), i18n: key });

/** Everything fillSettings() writes. oldUiUrl: the link of the Old UI field, null keeps it hidden. */
interface Filled {
  readonly api: Fill;
  readonly apiSrc: Fill;
  readonly host: Fill;
  readonly hostSrc: Fill;
  readonly srtla: Fill;
  readonly srtPub: Fill;
  readonly srtPlay: Fill;
  readonly http: Fill;
  readonly oldUiPort: Fill;
  readonly oldUiUrl: string | null;
  readonly warnings: readonly Fill[];
}

/** index.html's markup, before the first open. */
const UNFILLED: Filled = {
  api: EMPTY, apiSrc: EMPTY, host: EMPTY, hostSrc: EMPTY,
  srtla: EMPTY, srtPub: EMPTY, srtPlay: EMPTY, http: EMPTY, oldUiPort: EMPTY,
  oldUiUrl: null,
  warnings: [],
};

const NO_CONFIG: Message = { key: 'noConfig' };

function apiPort(apiBase: string): string {
  try {
    const u = new URL(apiBase);
    return u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    return '–';
  }
}

function fillSettings(t: Translate, cfg: Config, configLoaded: boolean, oldUiUrl: string | null): Filled {
  const port = (v: number | null) => (v == null ? tx(t, 'off') : plain(String(v)));
  const warnings = configLoaded ? cfg.warnings : [...cfg.warnings, NO_CONFIG];
  return {
    api: plain(cfg.apiBase),
    apiSrc: tx(t, cfg.apiSource.key, cfg.apiSource.vars),
    host: plain(cfg.srtHost),
    hostSrc: tx(t, cfg.srtHostSource.key, cfg.srtHostSource.vars),
    srtla: port(cfg.srtlaPort),
    srtPub: port(cfg.srtSenderPort),
    srtPlay: port(cfg.srtPlayerPort),
    http: plain(apiPort(cfg.apiBase)),
    oldUiPort: port(cfg.legacyUiPort),
    oldUiUrl,
    warnings: warnings.map((w) => tx(t, w.key, { ...w.vars, fallback: w.vars?.fallback ?? t('off') })),
  };
}

/** The API test: null shows nothing (each open clears it), then 'testing', then how it ended. */
type Test = null | 'testing' | TestOutcome;

function testFill(t: Translate, test: Test, apiBase: string): Fill {
  if (test === null) return EMPTY;
  if (test === 'testing') return tx(t, 'testing');
  return test.ok
    ? tx(t, 'testOk', { svc: test.health.service, ver: test.health.version, url: apiBase })
    : tx(t, 'testFail', { msg: errText(t, test.error) });
}

// Props: none. It reads state.dialog, state.cfg and calls actions itself.
export function SettingsDialog() {
  const t = useT();
  const opened = useStore((s) => (s.dialog?.name === 'settings' ? s.dialog.opened : null));
  const cfg = useStore((s) => s.cfg);
  const configLoaded = useStore((s) => s.configLoaded);
  const oldUiUrl = useStore((s) => s.oldUiUrl);
  const actions = useActions();
  // the open the values were filled for, null before the first; a new open clears the test result
  const [filledFor, setFilledFor] = useState<number | null>(null);
  const [test, setTest] = useState<Test>(null);
  if (opened !== null && opened !== filledFor) {
    setFilledFor(opened);
    setTest(null);
  }
  const f = filledFor === null ? UNFILLED : fillSettings(t, cfg, configLoaded, oldUiUrl);
  const result = testFill(t, test, cfg.apiBase);

  async function runTest() {
    setTest('testing');
    setTest(await actions.testApi());
  }

  return (
    <ModalDialog id="dlg-settings" labelledBy="dlg-set-title" open={opened !== null} onClose={() => actions.closeDialog()}>
      {lines(1,
        <div className="dlg-head">
          {lines(2, <h2 id="dlg-set-title" data-i18n="setTitle">{t('setTitle')}</h2>)}
        </div>,
        <div className="dlg-body">
          {lines(2,
            <div className="field">
              {lines(3,
                <span className="flabel" data-i18n="apiAddr">{t('apiAddr')}</span>,
                <span className="ro" id="set-api" data-i18n={f.api.i18n}>{f.api.text}</span>,
                <p className="help" id="set-api-src" data-i18n={f.apiSrc.i18n}>{f.apiSrc.text}</p>)}
            </div>,
            <div className="field">
              {lines(3,
                <span className="flabel" data-i18n="hostName">{t('hostName')}</span>,
                <span className="ro" id="set-host" data-i18n={f.host.i18n}>{f.host.text}</span>,
                <p className="help"><span data-i18n="hostHelp">{t('hostHelp')}</span>{' '}<span id="set-host-src" data-i18n={f.hostSrc.i18n}>{f.hostSrc.text}</span></p>)}
            </div>,
            <div className="field">
              {lines(3,
                <span className="flabel" data-i18n="ports">{t('ports')}</span>,
                <dl className="ports">
                  {lines(4,
                    <div><dt data-i18n="pSrtla">{t('pSrtla')}</dt><dd className="ro" id="set-srtla" data-i18n={f.srtla.i18n}>{f.srtla.text}</dd></div>,
                    <div><dt data-i18n="pSrtPub">{t('pSrtPub')}</dt><dd className="ro" id="set-srt-pub" data-i18n={f.srtPub.i18n}>{f.srtPub.text}</dd></div>,
                    <div><dt data-i18n="pSrtPlay">{t('pSrtPlay')}</dt><dd className="ro" id="set-srt-play" data-i18n={f.srtPlay.i18n}>{f.srtPlay.text}</dd></div>,
                    <div><dt data-i18n="pHttp">{t('pHttp')}</dt><dd className="ro" id="set-http" data-i18n={f.http.i18n}>{f.http.text}</dd></div>,
                    <div><dt data-i18n="pOldUi">{t('pOldUi')}</dt><dd className="ro" id="set-oldui" data-i18n={f.oldUiPort.i18n}>{f.oldUiPort.text}</dd></div>)}
                </dl>)}
            </div>,
            <div className="field" id="set-oldui-field" hidden={!f.oldUiUrl}>
              {lines(3, <a className="btn" id="set-oldui-link" href={f.oldUiUrl ?? './'} data-i18n="openOldUi"><span className="t">{t('openOldUi')}</span></a>)}
            </div>,
            <ul className="warnings" id="set-warnings" hidden={!f.warnings.length}>
              {f.warnings.map((w, i) => <li key={i} data-i18n={w.i18n}>{w.text}</li>)}
            </ul>,
            <p className="help" data-i18n="setNote">{t('setNote')}</p>,
            <div className="test-row">
              {lines(3,
                <button type="button" className="btn" id="set-test" data-i18n="test" onClick={() => void runTest()}><span className="t">{t('test')}</span></button>,
                <span className="test-result" id="set-test-result" role="status" data-i18n={result.i18n}>{result.text}</span>)}
            </div>)}
        </div>,
        <div className="dlg-foot">
          {lines(2,
            <button type="button" className="btn btn-primary" id="set-close" data-i18n="close" onClick={() => actions.closeDialog()}>
              <span className="t">{t('close')}</span>
            </button>)}
        </div>)}
    </ModalDialog>
  );
}
