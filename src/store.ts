// The page's state and everything that changes it: sign-in, the views before the board, the pair list,
// polling (5 s, the 240 stats/minute budget, the 15 s pause after a 429, a hidden tab polls nothing),
// the open drawer and dialog, toasts and announcements. No React and no element access here: the
// components render State and call Actions; useStore() in hooks.ts subscribes them.
import { ApiError, createApi } from './api.ts';
import { createDemoApi } from './demo.ts';
import { isLang, translate } from './i18n.ts';
import { assess, fmt, legacyUiUrl, newStreamId, pushSample, resolveConfig } from './lib.ts';
import { errText, nameOf } from './words.ts';
import type { Api, Config, Health, Lang, LiveEntry, Pair, RawConfig, ServerStatus, StatsState, StringKey, Vars } from './types.ts';

const KEY_STORAGE = 'sls-ui.api-key';
const LANG_STORAGE = 'sls-ui.lang';
const POLL_MS = 5000;
const STATS_PER_MINUTE = 240; // sls allows 300 stats requests per minute per client IP
const RATE_LIMIT_PAUSE_MS = 15000;

/** Wider than this, the drawer is a side panel; narrower, a modal bottom sheet. */
export const DESK_QUERY = '(min-width: 900px)';

/** The entry of a pair nothing has been polled for yet. */
export const NO_STATS: LiveEntry = { last: null, warn: assess(null, null), hist: [], warnSince: null };

/** Why the sign-in form is shown again. */
export type SignInError = { readonly key: 'errRejected' | 'errExpired' } | { readonly key: 'errSignIn'; readonly error: ApiError };

/** What #view shows; 'board' hides it and shows #board instead. */
export type View =
  | { readonly kind: 'start' } // before anything answered: "…"
  | { readonly kind: 'connecting' } // a stored key is being tried
  /** form: a new number each time the form is shown again (a fresh, empty form). noAnswer: /health did
   *  not answer while this form was up, so it carries the note with the demo link. */
  | { readonly kind: 'signIn'; readonly form: number; readonly error: SignInError | null; readonly noAnswer: boolean }
  | { readonly kind: 'unreachable'; readonly error: ApiError }
  | { readonly kind: 'board' };

/** The tile or row that opened the drawer; focus returns there when the drawer closes. */
export interface Trigger {
  readonly kind: 'tile' | 'row';
  readonly player: string;
}

/** The open drawer. opened: a new number on every open, also on the open pair (the panel is built
 *  afresh: scroll to the top, delete button instead of the confirmation, focus on the title).
 *  wasOpen: the drawer was already open for another pair (focus the title at once, no slide-in). */
export interface DrawerState {
  readonly player: string;
  readonly opened: number;
  readonly wasOpen: boolean;
}

/** The open dialog. opened: a new number on every open (the dialog starts afresh). */
export interface DialogState {
  readonly name: 'new' | 'settings';
  readonly opened: number;
}

/** Where focus goes once the DOM shows the update that asked for it (App does it). */
export type FocusTarget = { readonly kind: 'trigger'; readonly trigger: Trigger } | { readonly kind: 'firstRowOrNew' };

export interface State {
  // ---- fixed for the page's life ----
  readonly cfg: Config;
  /** false: config.js did not load (Settings warns) */
  readonly configLoaded: boolean;
  /** ?demo=1: fake data, nothing sent to sls */
  readonly demo: boolean;
  /** link to the old UI, null without legacyUiPort */
  readonly oldUiUrl: string | null;
  // ---- changes ----
  readonly lang: Lang;
  readonly view: View;
  /** the board has been shown at least once (its parts stay empty until then) */
  readonly boardShown: boolean;
  readonly server: ServerStatus;
  readonly pairs: readonly Pair[];
  /** player ID -> what the polls said; read it with entryOf() */
  readonly live: ReadonlyMap<string, LiveEntry>;
  /** when the numbers on screen were last fresh; never reset */
  readonly lastUpdate: Date | null;
  readonly drawer: DrawerState | null;
  readonly dialog: DialogState | null;
  /** the toast keeps its text after it fades out */
  readonly toast: { readonly text: string; readonly shown: boolean };
  /** text of the aria-live announcer */
  readonly announcement: string;
  /** a new object each time focus has to move */
  readonly focus: { readonly to: FocusTarget } | null;
}

/** How a create or delete ended. left: the page left the board (expired key, sls down); the dialog
 *  or drawer is closed already. */
export type Outcome = { readonly kind: 'done' } | { readonly kind: 'failed'; readonly message: string } | { readonly kind: 'left' };

export type TestOutcome = { readonly ok: true; readonly health: Health } | { readonly ok: false; readonly error: ApiError };

export interface Actions {
  /** Once, after the first render: demo, stored key or sign-in. */
  start(): void;
  setLang(lang: Lang): void;
  /** The sign-in form's key (trimmed, not empty). */
  signIn(key: string): void;
  /** The Retry button of the not-reachable view. */
  retry(): void;
  /** Reload the pair list, poll at once, announce the update time. */
  refresh(): Promise<void>;
  logout(): void;
  openNew(): void;
  openSettings(): void;
  /** The open dialog closed (its close event); idempotent. */
  closeDialog(): void;
  /** A tile or row was clicked: open its drawer, or close it when it is open on a desktop. */
  activatePair(player: string, kind: Trigger['kind']): void;
  /** restore (default true): focus goes back to the tile or row that opened the drawer. */
  closeDrawer(opts?: { restore?: boolean }): void;
  /** New pair dialog: create a pair with this description, then open its drawer. */
  createPair(description: string): Promise<Outcome>;
  /** Delete the pair whose drawer is open. */
  deleteSelected(): Promise<Outcome>;
  /** Settings: ask /health (the demo stand-in in demo mode). */
  testApi(): Promise<TestOutcome>;
  toast(text: string): void;
  announce(text: string): void;
}

export interface Store {
  getState(): State;
  subscribe(listener: () => void): () => void;
  readonly actions: Actions;
}

export const entryOf = (s: State, player: string): LiveEntry => s.live.get(player) ?? NO_STATS;

/** This page's URL with ?demo=1 set or removed. */
export function demoHref(on: boolean): string {
  const url = new URL(location.href);
  if (on) url.searchParams.set('demo', '1');
  else url.searchParams.delete('demo');
  return url.href;
}

export function storedLang(): Lang {
  try {
    const l = localStorage.getItem(LANG_STORAGE);
    if (isLang(l)) return l;
  } catch { /* storage blocked: use the default */ }
  return 'zh';
}

function storedKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
}

/** window.SLS_UI_CONFIG, parsed. config: what the page reads from it; loaded: config.js set it. */
export function readConfig(raw: unknown, page: Location): { cfg: Config; loaded: boolean } {
  const fields: RawConfig = typeof raw === 'object' && raw !== null ? raw : {};
  return { cfg: resolveConfig(fields, page), loaded: Boolean(raw) };
}

export function createStore({ cfg, configLoaded, demo, lang }: { cfg: Config; configLoaded: boolean; demo: boolean; lang: Lang }): Store {
  let state: State = {
    cfg,
    configLoaded,
    demo,
    oldUiUrl: legacyUiUrl(cfg, location),
    lang,
    view: { kind: 'start' },
    boardShown: false,
    server: { state: 'wait' },
    pairs: [],
    live: new Map(),
    lastUpdate: null,
    drawer: null,
    dialog: null,
    toast: { text: '', shown: false },
    announcement: '',
    focus: null,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const t = (key: StringKey, vars?: Vars) => translate(state.lang, key, vars);

  let api: Api | null = null;
  let retryUnreachable: (() => void) | null = null;
  let lastTrigger: Trigger | null = null;
  let signInForms = 0;
  let drawersOpened = 0;
  let dialogsOpened = 0;
  let toastTimer = 0;

  // ---- Messages ----

  function toast(text: string) {
    set({ toast: { text, shown: true } });
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => set({ toast: { ...state.toast, shown: false } }), 3200);
  }

  function announce(text: string) {
    set({ announcement: '' });
    setTimeout(() => set({ announcement: text }), 30);
  }

  // ---- Server status in the header ----

  function setServer(health: Health | null) {
    // health: the /health answer, or null when the server did not answer
    set({ server: health?.ok ? { state: 'ok', text: `${health.service ?? 'sls'} ${health.version ?? ''}`.trim() } : { state: 'down' } });
  }

  async function checkHealth(): Promise<boolean> {
    try {
      setServer(await (api ?? createApi(cfg.apiBase, '')).health());
      return true;
    } catch {
      setServer(null);
      return false;
    }
  }

  // ---- Views before the board: sign-in, connecting, API not reachable ----

  const showConnecting = () => set({ view: { kind: 'connecting' } });

  function forgetKey() {
    try {
      localStorage.removeItem(KEY_STORAGE);
    } catch { /* nothing stored */ }
    api = null;
  }

  function showSignIn(error: SignInError | null = null) {
    stopPolling();
    closeDrawer({ restore: false });
    const form = ++signInForms;
    set({ view: { kind: 'signIn', form, error, noAnswer: false } });
    void checkHealth().then((ok) => {
      const v = state.view;
      if (!ok && v.kind === 'signIn' && v.form === form) set({ view: { ...v, noAnswer: true } });
    });
  }

  function showUnreachable(error: ApiError, retry: () => void) {
    stopPolling();
    closeDrawer({ restore: false });
    setServer(null);
    retryUnreachable = retry;
    set({ view: { kind: 'unreachable', error } });
  }

  async function signIn(key: string, stored: boolean) {
    const client = createApi(cfg.apiBase, key);
    let list: Pair[];
    try {
      list = await client.list();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401) {
        forgetKey();
        return showSignIn({ key: stored ? 'errExpired' : 'errRejected' });
      }
      if (e.status === 0) return showUnreachable(e, () => { showConnecting(); void signIn(key, stored); });
      return showSignIn({ key: 'errSignIn', error: e });
    }
    try {
      localStorage.setItem(KEY_STORAGE, key);
    } catch { /* storage blocked: signed in for this page only */ }
    api = client;
    setPairs(list);
    showPairs();
  }

  function apiFailed(e: ApiError) {
    if (e.status === 401) {
      forgetKey();
      return showSignIn({ key: 'errExpired' });
    }
    if (e.status === 0) return showUnreachable(e, () => { showConnecting(); void resume(); });
    toast(e.status === 429 ? t('rateApi') : errText(t, e));
  }

  async function resume() {
    if (await reloadPairs()) showPairs();
  }

  function logout() {
    if (demo) return location.assign(demoHref(false));
    forgetKey();
    showSignIn();
    toast(t('loggedOut'));
  }

  // ---- Pairs and stats ----

  async function reloadPairs(): Promise<boolean> {
    const client = api;
    if (!client) return false;
    let list: Pair[];
    try {
      list = await client.list();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (client === api) apiFailed(e);
      return false;
    }
    if (client !== api) return false;
    setPairs(list);
    return true;
  }

  function setPairs(list: Pair[]) {
    const has = (player: string) => list.some((p) => p.player === player);
    set({ pairs: list, live: new Map([...state.live].filter(([player]) => has(player))) });
    if (state.drawer && !has(state.drawer.player)) closeDrawer({ restore: false });
  }

  function showPairs() {
    set({ view: { kind: 'board' }, boardShown: true });
    startPolling();
  }

  // One poll: /health plus /stats/<player> for every pair. The page keeps the bitrate of the last
  // two minutes per pair for the sparkline, and compares dropped packets with the previous poll.
  let polling = false;
  let pollTimer = 0;
  let inFlight = false;
  let again = false;
  let pausedUntil = 0;

  function startPolling() {
    polling = true;
    void tick();
  }

  function stopPolling() {
    polling = false;
    clearTimeout(pollTimer);
  }

  async function tick() {
    clearTimeout(pollTimer);
    const client = api;
    if (!polling || !client || document.hidden) return; // visibilitychange starts it again
    if (inFlight) {
      again = true;
      return;
    }
    const wait = pausedUntil - Date.now();
    if (wait > 0) {
      pollTimer = window.setTimeout(tick, wait);
      return;
    }
    inFlight = true;
    const list = state.pairs;
    const [health, ...states] = await Promise.all([
      client.health().catch(() => null),
      ...list.map((p) => client.stats(p.player)),
    ]);
    inFlight = false;
    if (!polling || client !== api) return;
    const now = Date.now();
    const live = new Map(state.live);
    let limited = false;
    let answered = false;
    list.forEach((p, i) => {
      const s = states[i];
      if (s.kind === 'limited') limited = true;
      else if (s.kind === 'error' && s.status === 0) return; // no answer: keep the last numbers
      else {
        answered = true;
        record(live, p.player, s, now);
      }
    });
    setServer(health);
    set({ live });
    if (limited) {
      if (now >= pausedUntil) toast(t('rateStats'));
      pausedUntil = now + RATE_LIMIT_PAUSE_MS;
    }
    // "Updated at" means the numbers on screen are fresh: stats answers count; /health alone only when
    // there are no pairs to ask about.
    if (answered || (health && !list.length)) set({ lastUpdate: new Date(now) });
    if (again) {
      again = false;
      void tick();
      return;
    }
    pollTimer = window.setTimeout(tick, Math.max(POLL_MS, Math.ceil((state.pairs.length * 60000) / STATS_PER_MINUTE)));
  }

  function record(live: Map<string, LiveEntry>, player: string, s: Exclude<StatsState, { kind: 'limited' }>, now: number) {
    if (!state.pairs.some((p) => p.player === player)) return;
    const prev = live.get(player);
    const warn = assess(prev?.last ?? null, s);
    const hist = s.kind !== 'live' ? [] : s.pub.bitrate == null ? prev?.hist ?? [] : pushSample(prev?.hist ?? [], now, s.pub.bitrate);
    const warnSince = warn.warn ? (prev?.warn.warn ? prev.warnSince : now) : null;
    live.set(player, { last: s, warn, hist, warnSince });
  }

  async function refresh() {
    if (await reloadPairs()) await tick();
    if (state.lastUpdate) announce(t('updated', { t: fmt.clock(state.lastUpdate) }));
  }

  // ---- Drawer ----

  function openDrawer(player: string, trigger: Trigger | null) {
    if (!state.pairs.some((p) => p.player === player)) return;
    if (trigger) lastTrigger = trigger;
    set({ drawer: { player, opened: ++drawersOpened, wasOpen: state.drawer !== null } });
  }

  function closeDrawer({ restore = true }: { restore?: boolean } = {}) {
    if (!state.drawer) return;
    set({ drawer: null, ...(restore && lastTrigger ? { focus: { to: { kind: 'trigger', trigger: lastTrigger } } } : {}) });
  }

  function activatePair(player: string, kind: Trigger['kind']) {
    if (state.drawer?.player === player && matchMedia(DESK_QUERY).matches) closeDrawer();
    else openDrawer(player, { kind, player });
  }

  async function deleteSelected(): Promise<Outcome> {
    const p = state.pairs.find((x) => x.player === state.drawer?.player);
    const client = api;
    if (!p || !client) return { kind: 'left' };
    try {
      await client.remove(p.player);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401 || e.status === 0) {
        apiFailed(e);
        return { kind: 'left' };
      }
      return { kind: 'failed', message: e.status === 429 ? t('rateApi') : errText(t, e) };
    }
    const live = new Map(state.live);
    live.delete(p.player);
    set({ live });
    lastTrigger = null;
    closeDrawer({ restore: false });
    await reloadPairs();
    set({ focus: { to: { kind: 'firstRowOrNew' } } });
    toast(t('deleted', { name: nameOf(t, p) }));
    return { kind: 'done' };
  }

  // ---- New pair and Settings ----

  const openDialog = (name: DialogState['name']) => set({ dialog: { name, opened: ++dialogsOpened } });

  function closeDialog() {
    if (state.dialog) set({ dialog: null });
  }

  // createPair closes New pair only: a Settings dialog opened while the request ran stays open, as in app.js.
  function closeNew() {
    if (state.dialog?.name === 'new') set({ dialog: null });
  }

  async function createPair(description: string): Promise<Outcome> {
    const client = api;
    if (!client) {
      closeNew();
      return { kind: 'left' };
    }
    const pair = { publisher: newStreamId('live'), player: newStreamId('play'), description };
    try {
      await client.create(pair);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 401 || e.status === 0) {
        closeNew();
        apiFailed(e);
        return { kind: 'left' };
      }
      return { kind: 'failed', message: e.status === 429 ? t('rateApi') : errText(t, e) };
    }
    closeNew();
    if (!(await reloadPairs())) return { kind: 'done' };
    openDrawer(pair.player, { kind: 'row', player: pair.player });
    toast(t('created', { name: description || t('untitled') }));
    void tick();
    return { kind: 'done' };
  }

  async function testApi(): Promise<TestOutcome> {
    try {
      // demo mode sends nothing to sls
      const health = await (demo ? (api ?? createDemoApi()) : createApi(cfg.apiBase, '')).health();
      setServer(health);
      return { ok: true, health };
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return { ok: false, error: e };
    }
  }

  // ---- Start ----

  async function enterDemo() {
    api = createDemoApi();
    setPairs(await api.list());
    showPairs();
  }

  function start() {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void tick();
    });
    if (demo) void enterDemo();
    else {
      const key = storedKey();
      if (key) {
        showConnecting();
        void signIn(key, true);
      } else showSignIn();
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    actions: {
      start,
      setLang(l) {
        if (l === state.lang) return;
        try {
          localStorage.setItem(LANG_STORAGE, l);
        } catch { /* storage blocked: the choice lasts for this page only */ }
        set({ lang: l });
      },
      signIn: (key) => void signIn(key, false),
      retry: () => retryUnreachable?.(),
      refresh,
      logout,
      openNew: () => openDialog('new'),
      openSettings: () => openDialog('settings'),
      closeDialog,
      activatePair,
      closeDrawer,
      createPair,
      deleteSelected,
      testApi,
      toast,
      announce,
    },
  };
}
