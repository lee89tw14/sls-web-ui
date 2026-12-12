// React glue for the store: components subscribe to the slices of State they render.
import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { translate, type Translate } from './i18n.ts';
import { DESK_QUERY, type Actions, type State, type Store } from './store.ts';

export const StoreContext = createContext<Store | null>(null);

function useStoreApi(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('no StoreContext above this component');
  return store;
}

/** A slice of the state; the component renders again when it changes. The selector must return a
 *  value from the state or a primitive, never a new object or array (that would render forever). */
export function useStore<T>(select: (s: State) => T): T {
  const store = useStoreApi();
  return useSyncExternalStore(store.subscribe, () => select(store.getState()));
}

export const useActions = (): Actions => useStoreApi().actions;

/** t(key, vars) in the language the page shows now. */
export function useT(): Translate {
  const lang = useStore((s) => s.lang);
  return useCallback((key, vars) => translate(lang, key, vars), [lang]);
}

function subscribeDesk(onChange: () => void) {
  const mq = matchMedia(DESK_QUERY);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

/** true from 900 px up: the drawer is a side panel there, a modal bottom sheet below. */
export const useDesk = (): boolean => useSyncExternalStore(subscribeDesk, () => matchMedia(DESK_QUERY).matches);
