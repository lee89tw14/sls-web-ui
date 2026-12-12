// The New pair dialog, #dlg-new (index.html 77-95, app.js 893-928). Every open starts afresh: an empty
// field, no error, Create enabled. Create sends the trimmed description through actions.createPair and
// stays disabled while it runs; a refusal shows the server's message, as plain text, in #new-error.
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useActions, useStore, useT } from '../hooks.ts';
import { ModalDialog } from './ModalDialog.tsx';
import { lines } from './shared.tsx';

/** The form since the last open. submitted disables Create. A failure or the page leaving the board
 *  enables it again; after a created pair it stays disabled until the next open, as app.js left it. */
type Phase = { readonly kind: 'ready' } | { readonly kind: 'submitted' } | { readonly kind: 'failed'; readonly message: string };

const READY: Phase = { kind: 'ready' };

// Props: none. It reads state.dialog and calls actions itself.
export function NewPairDialog() {
  const t = useT();
  const opened = useStore((s) => (s.dialog?.name === 'new' ? s.dialog.opened : null));
  const actions = useActions();
  const field = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>(READY);

  // a layout effect: the open dialog's first frame never shows the last attempt
  useLayoutEffect(() => {
    if (opened === null) return;
    if (field.current) field.current.value = '';
    setPhase(READY);
  }, [opened]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const description = field.current?.value.trim() ?? '';
    setPhase({ kind: 'submitted' });
    const outcome = await actions.createPair(description);
    // done: the store closed the dialog and opened the new pair's drawer
    if (outcome.kind === 'failed') setPhase({ kind: 'failed', message: outcome.message });
    else if (outcome.kind === 'left') setPhase(READY);
  }

  return (
    <ModalDialog id="dlg-new" labelledBy="dlg-new-title" open={opened !== null} onClose={() => actions.closeDialog()}>
      {lines(1,
        <form id="form-new" noValidate onSubmit={submit}>
          {lines(2,
            <div className="dlg-head">
              {lines(3,
                <h2 id="dlg-new-title" data-i18n="newTitle">{t('newTitle')}</h2>,
                <p data-i18n="newDesc">{t('newDesc')}</p>)}
            </div>,
            <div className="dlg-body">
              {lines(3,
                <div className="field">
                  {lines(4,
                    <label htmlFor="new-desc" data-i18n="descLabel">{t('descLabel')}</label>,
                    <input ref={field} id="new-desc" name="description" maxLength={200} autoComplete="off" data-i18n-ph="descPh" placeholder={t('descPh')} />)}
                </div>,
                <p className="form-error" id="new-error" role="alert">{phase.kind === 'failed' ? phase.message : ''}</p>)}
            </div>,
            <div className="dlg-foot">
              {lines(3,
                <button type="button" className="btn" id="new-cancel" data-i18n="cancel" onClick={() => actions.closeDialog()}><span className="t">{t('cancel')}</span></button>,
                <button type="submit" className="btn btn-primary" id="new-submit" data-i18n="create" disabled={phase.kind === 'submitted'}><span className="t">{t('create')}</span></button>)}
            </div>)}
        </form>)}
    </ModalDialog>
  );
}
