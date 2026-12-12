// Small pieces several components share: index.html's line layout, icons, a pair's name.
import { createElement, Fragment, type ReactElement, type ReactNode } from 'react';
import type { Translate } from '../i18n.ts';
import type { Pair } from '../types.ts';
import { nameOf } from '../words.ts';

// index.html puts these elements on lines of their own, and the browser keeps that layout as text
// nodes of whitespace between them. Parity compares those text nodes too. lines(level, a, b) renders
// "\n" plus `level` two-space steps before each child, and one step less after the last.
export function lines(level: number, ...children: ReactNode[]): ReactElement {
  const pad = `\n${'  '.repeat(level)}`;
  return createElement(Fragment, null, ...children.flatMap((child) => [pad, child]), `\n${'  '.repeat(level - 1)}`);
}

type Part = readonly [tag: 'path' | 'rect' | 'circle', attrs: Readonly<Record<string, string | number>>];

const ICONS = {
  chev: ['0 0 24 24', [['path', { d: 'M9 6l6 6-6 6' }]]],
  up: ['0 0 10 10', [['path', { d: 'M5 1.2l4.2 7.3H.8z', fill: 'currentColor' }]]],
  tri: ['0 0 12 11', [['path', { d: 'M6 .6l5.6 9.9H.4z', fill: 'currentColor' }]]],
  x: ['0 0 24 24', [['path', { d: 'M6 6l12 12M18 6L6 18' }]]],
  warn: ['0 0 24 24', [['path', { d: 'M12 3.5l9.5 16.5h-19z' }], ['path', { d: 'M12 10v4.5M12 17.2v.3' }]]],
  copy: ['0 0 24 24', [['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }], ['path', { d: 'M15 9V5.5A1.5 1.5 0 0 0 13.5 4h-8A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15H9' }]]],
  check: ['0 0 24 24', [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]]],
  trash: ['0 0 24 24', [['path', { d: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3' }]]],
  // header and dock buttons
  refresh: ['0 0 24 24', [['path', { d: 'M20 11.5A8 8 0 1 1 17.7 6' }], ['path', { d: 'M20 4v5h-5' }]]],
  plus: ['0 0 24 24', [['path', { d: 'M12 5v14M5 12h14' }]]],
  sliders: ['0 0 24 24', [['path', { d: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1' }], ['circle', { cx: 15, cy: 6, r: 2 }], ['circle', { cx: 9, cy: 12, r: 2 }], ['circle', { cx: 17, cy: 18, r: 2 }]]],
  logout: ['0 0 24 24', [['path', { d: 'M9 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H9' }], ['path', { d: 'M15 16l4-4-4-4' }], ['path', { d: 'M19 12H9' }]]],
} satisfies Record<string, readonly [viewBox: string, parts: readonly Part[]]>;

export type IconName = keyof typeof ICONS;

/** <svg viewBox class aria-hidden="true"> with the icon's shapes, as app.js's icon() drew them. */
export function Icon({ name, className }: { name: IconName; className?: string }) {
  const [viewBox, parts] = ICONS[name];
  return (
    <svg viewBox={viewBox} className={className} aria-hidden="true">
      {parts.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
    </svg>
  );
}

/** A pair's description, or "Untitled" in a span with the extra class untitled. */
export function NameSpan({ className, pair, t }: { className: string; pair: Pair; t: Translate }) {
  return <span className={pair.description ? className : `${className} untitled`}>{nameOf(t, pair)}</span>;
}

/** Restart the half-turn of every refresh icon (header and dock), then let the caller refresh. */
export function spinRefreshIcons() {
  for (const b of document.querySelectorAll<HTMLElement>('.act-refresh')) {
    b.classList.remove('spin');
    void b.offsetWidth; // restart the animation
    b.classList.add('spin');
  }
}

/** The first element matching selector that is shown (header and dock hold the same buttons). */
export const visibleElement = (selector: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.offsetParent !== null);
