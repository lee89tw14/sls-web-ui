// Page wording built from the string tables and the numbers: names, uptimes, error texts, the
// accessible label of a tile or row, the warning line. Pure: each takes the translate function.
import { fmt, uptimeParts } from './lib.ts';
import type { Translate } from './i18n.ts';
import type { Assessment, ErrorCode, LiveEntry, Pair, Publisher } from './types.ts';

/** The state word of a pair (also its i18n key): nothing polled yet is 'checking'. */
export type RowState = 'live' | 'offline' | 'checking' | 'noStats';

export function rowState(e: LiveEntry): RowState {
  const k = e.last?.kind;
  return k === 'live' ? 'live' : k === 'offline' ? 'offline' : k == null ? 'checking' : 'noStats';
}

export const nameOf = (t: Translate, p: Pair): string => p.description || t('untitled');

export function upText(t: Translate, seconds: number): string {
  const { h, m, s } = uptimeParts(seconds);
  return h ? t('upHM', { h, m }) : m ? t('upM', { m }) : t('upS', { s });
}

/** Anything that failed: an ApiError, or a stats state that is an error. */
export interface Failure {
  readonly status: number;
  readonly code: ErrorCode | null;
  readonly message: string | null;
}

// Text for an ApiError or a failed stats state: what sls said, or the page's own words for it.
export function errText(t: Translate, e: Failure): string {
  if (e.message && !e.code) return e.message;
  return t(`err_${e.code ?? 'http'}`, { status: e.status });
}

export const statsErrText = (t: Translate, s: Failure & { readonly kind: 'unknown' | 'error' }): string =>
  s.message ?? (s.kind === 'unknown' ? t('statsUnknown') : errText(t, s));

// Accessible name of a tile or row: the numbers it shows, then what activating it does.
export function pairLabel(t: Translate, p: Pair, e: LiveEntry, withUptime: boolean): string {
  const st = rowState(e);
  const parts = [nameOf(t, p), t(st)];
  if (e.last?.kind === 'live') {
    const { pub } = e.last;
    parts.push(t(e.warn.warn ? 'unstable' : 'stable'));
    if (pub.bitrate != null) parts.push(t('aBr', { v: fmt.num(pub.bitrate) }));
    if (pub.rtt != null) parts.push(t('aRtt', { v: fmt.num(pub.rtt) }));
    if (pub.dropped != null) parts.push(t('aDrop', { v: fmt.num(pub.dropped) }));
    if (withUptime && pub.uptime != null) parts.push(t('aUp', { v: upText(t, pub.uptime) }));
  }
  return parts.join(t('sep')) + t('end') + t('aOpen');
}

// The warning line under the panel's numbers.
export function warnText(t: Translate, pub: Publisher, w: Assessment): string {
  if (w.rtt && w.drop) return t('warnBoth', { rtt: fmt.num(pub.rtt) });
  if (w.rtt) return t('warnRtt', { rtt: fmt.num(pub.rtt) });
  return t('warnDrop', { n: fmt.num(w.dropDelta) });
}
