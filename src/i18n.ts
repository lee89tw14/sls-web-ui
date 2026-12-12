// UI strings: Traditional Chinese (default) and English. Only page text lives here; server data
// (descriptions, IDs, messages sls sends) is shown as it is.
import type { Lang, StringKey, Vars } from './types.ts';

export const LANGS: readonly Lang[] = ['zh', 'en'];
export const HTML_LANG: Readonly<Record<Lang, string>> = { zh: 'zh-Hant', en: 'en' };

const zh = {
  docTitle: 'SLS 串流管理', app: 'SLS 串流管理',
  srvOk: '伺服器正常', srvDown: '伺服器沒有回應', srvWait: '連線中…', demoData: '示範資料',
  updated: '更新於 {t}', refresh: '重新整理', newPair: '新增串流組', settings: '設定', logout: '登出',
  exitDemo: '離開示範', oldUi: '舊版介面', openOldUi: '開啟舊版介面', langGroup: '介面語言', dockLabel: '操作',
  banner: '示範模式：資料是假的，不會連到伺服器。',

  wallTitle: '直播中的串流組', listTitle: '串流組', count: '共 {n} 組', colStatus: '狀態', colName: '說明',
  live: '直播中', offline: '離線', checking: '檢查中', noStats: '沒有數據',
  stable: '訊號穩定', unstable: '訊號不穩', uptimeK: '連線',
  bitrate: '位元率', rtt: '往返延遲', drop: '丟包', uptime: '連線時間', latency: 'SRT 延遲', buffer: '緩衝',
  upS: '{s}\u00a0秒', upM: '{m}\u00a0分', upHM: '{h}\u00a0小時 {m}\u00a0分', unitS: '秒', unitM: '分', unitH: '小時',
  openHint: '連線資訊',
  emptyLive: '目前沒有串流組在直播。開始推流後，畫面會出現在這裡。',
  emptyList: '還沒有串流組。按「新增串流組」建立第一組。',
  sep: '，', end: '。', aBr: '位元率 {v} kb/s', aRtt: '往返延遲 {v} ms', aDrop: '丟包 {v}', aUp: '連線 {v}', aOpen: '開啟連線資訊',

  close: '關閉', subLive: '已連線 {u}', subOff: '目前沒有裝置推流到這組。', subCheck: '正在讀取數據…', subErr: '讀不到數據：{msg}',
  readoutLabel: '即時數據',
  warnBoth: '往返延遲 {rtt}\u00a0ms，超過 50\u00a0ms，丟包也在增加。',
  warnRtt: '往返延遲 {rtt}\u00a0ms，超過 50\u00a0ms。',
  warnDrop: '丟包在增加：比上次更新多了 {n} 個。',
  connTitle: '連線資訊', legacyShort: '2.14 以前',
  copy: '複製', copied: '已複製', copiedWhat: '已複製 {what} URL',
  copyFail: '瀏覽器擋下了複製。URL 已選取，請手動複製。',
  del: '刪除這組',
  delQ: '刪除「{name}」？這組 URL 會失效，新的連線都會被拒絕；正在推流的裝置要等它重新連線時才會被擋下。',
  cancel: '取消', delConfirm: '刪除', deleted: '已刪除「{name}」',

  newTitle: '新增串流組', newDesc: '會產生一組新的推流與拉流 URL。', descLabel: '說明（選填）', descPh: '例如：機車 IRL',
  create: '建立', created: '已建立「{name}」', untitled: '未命名',

  setTitle: '設定', apiAddr: 'API 位址', hostName: 'URL 裡的主機名稱', hostHelp: '推流和拉流的 URL 都用這個位址。',
  ports: '連接埠', pSrtla: 'SRTLA 推流', pSrtPub: 'SRT 推流', pSrtPlay: 'SRT 拉流', pHttp: 'API 與統計', pOldUi: '舊版介面', off: '關閉',
  setNote: '這些值來自 config.js；容器啟動時會用環境變數寫出這個檔案。改好後重新載入頁面即可，不必重建。',
  test: '測試 API 連線', testing: '測試中…', testOk: '正常：{url} 上的 {svc} {ver} 有回應', testFail: '失敗：{msg}',
  srcConfig: '來自 config.js', srcSameOrigin: '自動：和這個頁面同一個來源（HTTPS 頁面）',
  srcAutoPort: '自動：這個頁面的主機，連接埠 {port}', srcApiHost: '自動：API 位址的主機',
  noConfig: 'config.js 沒有載入，現在用的是預設值。',
  wPort: '{name} 的值「{value}」不是連接埠號碼，改用 {fallback}。',
  wNoScheme: 'apiBase「{value}」沒有寫 http:// 或 https://，當成 http://。',
  wBadUrl: 'apiBase「{value}」不是有效的 URL。',
  wMixed: '這個頁面是 HTTPS，apiBase 卻是純 HTTP，瀏覽器會擋下這種請求（混合內容）。請把 API 放在同一個 HTTPS 來源後面。',

  signInTitle: '登入', keyLabel: 'API 金鑰', signIn: '登入',
  keyHint: 'sls 第一次啟動時，會在記錄裡印出一次管理金鑰（Generated default admin API key: …）。這個瀏覽器會把金鑰存在 localStorage，直到你登出。',
  errRejected: '伺服器拒絕了這把 API 金鑰。',
  errExpired: '伺服器不再接受存著的 API 金鑰，請重新登入。',
  errSignIn: '登入失敗：{msg}',
  noAnswer: 'API（{url}）沒有回應。', demoLink: '用示範資料預覽',
  connecting: '正在連到 {url}…',
  unreachTitle: '連不到 API', unreachText: 'sls API（{url}）沒有回應：{msg}。',
  unreachHint: '伺服器可能沒有開，或位址不對（見「設定」）。瀏覽器也會擋下 HTTPS 頁面呼叫純 HTTP 的 API。',
  retry: '重試', loggedOut: '已登出，API 金鑰已從這個瀏覽器移除。',
  rateApi: 'sls 的 API 請求達到上限（每分鐘 30 次），請稍等再試。',
  rateStats: 'sls 的統計請求達到上限，15 秒後再更新數據。',
  err_network: '伺服器沒有回應', err_timeout: '請求逾時', err_notjson: 'HTTP {status}，不是 sls 的 JSON 回應',
  err_http: 'HTTP {status}', err_format: 'GET /api/stream-ids 的回應格式不對', statsUnknown: 'sls 不認得這個拉流 ID',
};

// Typed by the Chinese table: a key missing here, or one Chinese does not have, is a type error.
const en: Record<keyof typeof zh, string> = {
  docTitle: 'SLS stream manager', app: 'SLS stream manager',
  srvOk: 'Server online', srvDown: 'Server not responding', srvWait: 'Connecting…', demoData: 'demo data',
  updated: 'Updated {t}', refresh: 'Refresh', newPair: 'New pair', settings: 'Settings', logout: 'Log out',
  exitDemo: 'Exit demo', oldUi: 'Old UI', openOldUi: 'Open the old UI', langGroup: 'Language', dockLabel: 'Actions',
  banner: 'Demo mode: fake data, nothing is sent to a server.',

  wallTitle: 'Live pairs', listTitle: 'Stream pairs', count: '{n} total', colStatus: 'Status', colName: 'Description',
  live: 'Live', offline: 'Offline', checking: 'Checking', noStats: 'No stats',
  stable: 'Stable', unstable: 'Unstable', uptimeK: 'Up',
  bitrate: 'Bitrate', rtt: 'RTT', drop: 'Dropped', uptime: 'Uptime', latency: 'Latency', buffer: 'Buffer',
  upS: '{s}s', upM: '{m}m', upHM: '{h}h {m}m', unitS: 's', unitM: 'm', unitH: 'h',
  openHint: 'Connection info',
  emptyLive: 'No pair is live right now. Its screen appears here once something publishes.',
  emptyList: 'No stream pairs yet. Create one with New pair.',
  sep: ', ', end: '. ', aBr: 'bitrate {v} kb/s', aRtt: 'RTT {v} ms', aDrop: '{v} dropped packets', aUp: 'up {v}', aOpen: 'Open connection info',

  close: 'Close', subLive: 'Up {u}', subOff: 'Nothing is publishing to this pair right now.', subCheck: 'Reading stats…', subErr: 'No stats: {msg}',
  readoutLabel: 'Live numbers',
  warnBoth: 'RTT is {rtt}\u00a0ms, over the 50\u00a0ms mark, and packets are dropping.',
  warnRtt: 'RTT is {rtt}\u00a0ms, over the 50\u00a0ms mark.',
  warnDrop: 'Packets are dropping: {n} more since the last update.',
  connTitle: 'Connection info', legacyShort: 'before 2.14',
  copy: 'Copy', copied: 'Copied', copiedWhat: 'Copied the {what} URL',
  copyFail: 'The browser blocked copying. The URL is selected; copy it by hand.',
  del: 'Delete pair',
  delQ: 'Delete “{name}”? Its URLs stop working and new connections are refused; a device that is publishing now is cut off only when it reconnects.',
  cancel: 'Cancel', delConfirm: 'Delete', deleted: 'Deleted “{name}”',

  newTitle: 'New pair', newDesc: 'Creates a new set of publish and play URLs.', descLabel: 'Description (optional)', descPh: 'e.g. Bike IRL',
  create: 'Create', created: 'Created “{name}”', untitled: 'Untitled',

  setTitle: 'Settings', apiAddr: 'API address', hostName: 'Host name in URLs', hostHelp: 'Publish and play URLs use this address.',
  ports: 'Ports', pSrtla: 'SRTLA publish', pSrtPub: 'SRT publish', pSrtPlay: 'SRT play', pHttp: 'API and stats', pOldUi: 'Old UI', off: 'off',
  setNote: 'These values come from config.js, which the container writes from its environment at start. Change them there and reload; nothing needs a rebuild.',
  test: 'Test API connection', testing: 'Testing…', testOk: 'OK: {svc} {ver} answers at {url}', testFail: 'Failed: {msg}',
  srcConfig: 'from config.js', srcSameOrigin: 'automatic: same origin (HTTPS page)',
  srcAutoPort: 'automatic: page host, port {port}', srcApiHost: 'automatic: host of the API address',
  noConfig: 'config.js did not load; defaults are in use.',
  wPort: '{name} "{value}" is not a port number; using {fallback}.',
  wNoScheme: 'apiBase "{value}" has no http:// or https://; assuming http://.',
  wBadUrl: 'apiBase "{value}" is not a valid URL.',
  wMixed: 'This page is HTTPS but apiBase is plain HTTP. Browsers block such requests (mixed content); put the API behind the same HTTPS origin.',

  signInTitle: 'Sign in', keyLabel: 'API key', signIn: 'Sign in',
  keyHint: 'sls prints the admin key once, in its first-start log ("Generated default admin API key: …"). This browser keeps it in localStorage until you log out.',
  errRejected: 'The server rejected this API key.',
  errExpired: 'The server no longer accepts the stored API key. Sign in again.',
  errSignIn: 'Sign-in failed: {msg}',
  noAnswer: 'No answer from the API at {url}.', demoLink: 'Preview with demo data',
  connecting: 'Connecting to {url}…',
  unreachTitle: 'API not reachable', unreachText: 'No answer from the sls API at {url}: {msg}.',
  unreachHint: 'The server may be down or the address wrong (see Settings). Browsers also block an HTTPS page from calling a plain-HTTP API.',
  retry: 'Retry', loggedOut: 'Logged out. The API key was removed from this browser.',
  rateApi: 'sls rate limit reached (30 API requests per minute). Wait a moment, then retry.',
  rateStats: 'sls stats rate limit reached; the numbers update again in 15 s.',
  err_network: 'no response from the server', err_timeout: 'request timed out', err_notjson: 'HTTP {status}, not an sls JSON response',
  err_http: 'HTTP {status}', err_format: 'unexpected response to GET /api/stream-ids', statsUnknown: 'sls does not know this player ID',
};

export const STRINGS = { zh, en };

export const isLang = (v: unknown): v is Lang => LANGS.some((l) => l === v);

/** A translate function bound to one language. */
export type Translate = (key: StringKey, vars?: Vars) => string;

// translate('en', 'count', { n: 4 }) -> "4 total". Unknown keys fall back to Chinese, then to the key.
export function translate(lang: Lang, key: StringKey, vars?: Vars): string {
  const s = STRINGS[lang]?.[key] ?? STRINGS.zh[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (_, v: string) => (vars[v] == null ? '' : String(vars[v]))) : s;
}
