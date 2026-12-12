// #view: what the page shows before the board. "…" until the first answer, "Connecting to …" while a
// stored key is tried, the sign-in form, or the API-not-reachable sheet. Hidden and empty on the board.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useActions, useStore, useT } from '../hooks.ts';
import type { Translate } from '../i18n.ts';
import { demoHref, type SignInError } from '../store.ts';
import type { ApiError } from '../api.ts';
import { errText } from '../words.ts';

export function ViewPane() {
  const t = useT();
  const view = useStore((s) => s.view);
  const apiBase = useStore((s) => s.cfg.apiBase);
  return (
    <div id="view" hidden={view.kind === 'board'}>
      {view.kind === 'start' && <p className="wait">…</p>}
      {view.kind === 'connecting' && <p className="wait" data-i18n="connecting">{t('connecting', { url: apiBase })}</p>}
      {view.kind === 'signIn' && <SignIn key={view.form} error={view.error} noAnswer={view.noAnswer} />}
      {view.kind === 'unreachable' && <Unreachable error={view.error} />}
    </div>
  );
}

const signInErrorText = (t: Translate, error: SignInError) =>
  error.key === 'errSignIn' ? t('errSignIn', { msg: errText(t, error.error) }) : t(error.key);

// Keyed by the form number: a sign-in shown again is a fresh form (empty field, button enabled).
function SignIn({ error, noAnswer }: { error: SignInError | null; noAnswer: boolean }) {
  const t = useT();
  const actions = useActions();
  const key = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { key.current?.focus(); }, []); // after an open dialog has closed; autoFocus runs before that

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = key.current?.value.trim() ?? '';
    if (!value) return key.current?.focus();
    setBusy(true);
    actions.signIn(value);
  }

  return (
    <form className="sheet" id="sign-in" noValidate onSubmit={submit}>
      <h2 data-i18n="signInTitle">{t('signInTitle')}</h2>
      <div className="field">
        <label htmlFor="api-key" data-i18n="keyLabel">{t('keyLabel')}</label>
        <input ref={key} id="api-key" type="password" name="api-key" autoComplete="current-password" spellCheck={false} required />
        <p className="help" data-i18n="keyHint">{t('keyHint')}</p>
      </div>
      <p className="form-error" role="alert" data-i18n={error?.key}>{error && signInErrorText(t, error)}</p>
      <div className="acts">
        <button className="btn btn-primary" type="submit" disabled={busy} data-i18n="signIn"><span className="t">{t('signIn')}</span></button>
      </div>
      <div>{noAnswer && <UnreachableNote />}</div>
    </form>
  );
}

// Under the sign-in form when /health did not answer: a way to look around without sls.
function UnreachableNote() {
  const t = useT();
  const actions = useActions();
  const apiBase = useStore((s) => s.cfg.apiBase);
  return (
    <div className="note">
      <p data-i18n="noAnswer">{t('noAnswer', { url: apiBase })}</p>
      <div className="acts">
        <a className="btn" href={demoHref(true)} data-i18n="demoLink"><span className="t">{t('demoLink')}</span></a>
        <button className="btn" type="button" data-i18n="settings" onClick={() => actions.openSettings()}><span className="t">{t('settings')}</span></button>
      </div>
    </div>
  );
}

function Unreachable({ error }: { error: ApiError }) {
  const t = useT();
  const actions = useActions();
  const apiBase = useStore((s) => s.cfg.apiBase);
  return (
    <section className="sheet" id="unreachable">
      <h2 data-i18n="unreachTitle">{t('unreachTitle')}</h2>
      <p data-i18n="unreachText">{t('unreachText', { url: apiBase, msg: errText(t, error) })}</p>
      <p className="help" data-i18n="unreachHint">{t('unreachHint')}</p>
      <div className="acts">
        <button className="btn btn-primary" type="button" data-i18n="retry" onClick={() => actions.retry()}><span className="t">{t('retry')}</span></button>
        <a className="btn" href={demoHref(true)} data-i18n="demoLink"><span className="t">{t('demoLink')}</span></a>
        <button className="btn" type="button" data-i18n="settings" onClick={() => actions.openSettings()}><span className="t">{t('settings')}</span></button>
      </div>
    </section>
  );
}
