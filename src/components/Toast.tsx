// The toast (index.html #toast) and the screen-reader announcer (#announce). Both only render the store:
// actions.toast(text) shows a toast for 3.2 s, actions.announce(text) speaks once.
import { useStore } from '../hooks.ts';

export function Toast() {
  const toast = useStore((s) => s.toast);
  return <div className={toast.shown ? 'toast show' : 'toast'} id="toast" role="status" aria-live="polite">{toast.text}</div>;
}

export function Announcer() {
  const text = useStore((s) => s.announcement);
  return <div className="vh" id="announce" aria-live="polite">{text}</div>;
}
