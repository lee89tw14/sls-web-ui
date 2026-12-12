// The demo banner (index.html #banner): shown with ?demo=1, with a link back to the real page.
import { useStore, useT } from '../hooks.ts';
import { demoHref } from '../store.ts';

export function Banner() {
  const t = useT();
  const demo = useStore((s) => s.demo);
  return (
    <p className="banner" id="banner" hidden={!demo}>
      <span data-i18n="banner">{t('banner')}</span>{' '}
      <a id="exit-demo" href={demo ? demoHref(false) : './'} data-i18n="exitDemo">{t('exitDemo')}</a>
    </p>
  );
}
