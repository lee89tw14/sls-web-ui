// The data shapes the page works with. Everything that crosses a boundary (config.js, sls JSON,
// localStorage) is parsed into these in lib.ts, api.ts or store.ts; inside, the types are trusted.
import type { STRINGS } from './i18n.ts';

export type Lang = 'zh' | 'en';

/** A key of the string tables: a missing or misspelled key is a type error. */
export type StringKey = keyof typeof STRINGS.zh;

/** Values for the {placeholders} of a string; null and undefined print as nothing. */
export type Vars = Readonly<Record<string, string | number | null | undefined>>;

/** A message the page translates when it shows it. */
export interface Message {
  readonly key: StringKey;
  readonly vars?: Vars;
}

/** One stream pair as sls lists it (GET /api/stream-ids). */
export interface Pair {
  readonly publisher: string;
  readonly player: string;
  readonly description: string;
}

/** The six numbers the page shows for a publisher; a field sls did not send is null. */
export interface Publisher {
  readonly bitrate: number | null;
  readonly rtt: number | null;
  readonly dropped: number | null;
  readonly uptime: number | null;
  readonly latency: number | null;
  readonly buffer: number | null;
}

/** Set when the page names a failure itself; null when the message is the text sls sent. */
export type ErrorCode = 'network' | 'timeout' | 'notjson' | 'http' | 'format';

/** What GET /stats/<player> said. status 0: no HTTP response at all. */
export type StatsState =
  | { readonly kind: 'live'; readonly pub: Publisher }
  | { readonly kind: 'offline' }
  | { readonly kind: 'unknown'; readonly status: number; readonly code: ErrorCode | null; readonly message: string | null }
  | { readonly kind: 'error'; readonly status: number; readonly code: ErrorCode | null; readonly message: string | null }
  | { readonly kind: 'limited' };

/** The health rule's verdict on one poll (lib.ts assess). */
export interface Assessment {
  readonly warn: boolean;
  readonly rtt: boolean;
  readonly drop: boolean;
  readonly dropDelta: number;
}

/** One bitrate sample the page polled itself: t in ms, v in kb/s. */
export interface Sample {
  readonly t: number;
  readonly v: number;
}

/** What the page keeps per pair between polls. A 429 or a missing answer is never kept, so last is
 *  never 'limited'. warnSince: when the current warning started (ms), null without a warning. */
export interface LiveEntry {
  readonly last: Exclude<StatsState, { kind: 'limited' }> | null;
  readonly warn: Assessment;
  readonly hist: readonly Sample[];
  readonly warnSince: number | null;
}

/** window.SLS_UI_CONFIG as config.js writes it: any field may be missing or of any type. */
export type RawConfig = Readonly<Partial<Record<
  'apiBase' | 'srtHost' | 'srtSenderPort' | 'srtPlayerPort' | 'srtlaPort' | 'legacyUiPort', unknown>>>;

/** The settings in use, resolved from config.js and the page's own address. */
export interface Config {
  readonly apiBase: string;
  readonly apiSource: Message;
  readonly srtHost: string;
  readonly srtHostSource: Message;
  readonly srtSenderPort: number;
  readonly srtPlayerPort: number;
  /** null: no SRTLA ingest, so no SRTLA URL */
  readonly srtlaPort: number | null;
  /** null: no link to the old UI */
  readonly legacyUiPort: number | null;
  readonly warnings: readonly Message[];
}

/** The parts of the page's location the config depends on. */
export type PageLocation = Pick<Location, 'protocol' | 'hostname' | 'origin'>;

/** The /health answer, as far as the page reads it. ok: status was "ok". */
export interface Health {
  readonly ok: boolean;
  readonly service: string | null;
  readonly version: string | null;
}

/** The sls status in the header. text: "<service> <version>". */
export type ServerStatus =
  | { readonly state: 'wait' }
  | { readonly state: 'ok'; readonly text: string }
  | { readonly state: 'down' };

/** The sls HTTP API (api.ts) or its in-memory stand-in (demo.ts). */
export interface Api {
  health(): Promise<Health>;
  list(): Promise<Pair[]>;
  create(pair: Pair): Promise<void>;
  remove(player: string): Promise<void>;
  /** Never rejects: a failure is a StatsState too. */
  stats(player: string): Promise<StatsState>;
}

declare global {
  interface Window {
    /** Written by config.js; anything at all when config.js is broken, undefined when it did not load. */
    SLS_UI_CONFIG?: unknown;
  }
}
