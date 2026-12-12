# sls-web-ui

A management page for SRT Live Server (sls) and the [irl-receiver](https://github.com/lee89tw14/irl-receiver) bundle. A monitor wall shows every pair that is live, with the bitrate of the last two minutes. A list below shows all pairs. Click a tile or a row to see the pair's numbers, copy its five URLs, or delete it.

The page is written in TypeScript and React and built with Vite. The build output in `dist/` is static files, so any static web server can serve it. The only runtime dependencies are `react` and `react-dom`.

It is a clean-room implementation, written from `srt-live-server/API.md`, the sls source (`slscore/SLSApiServer.cpp`, `slscore/SLSManager.cpp`), and the srtla-receiver packaging. No code, markup, or text of `sls-management-ui` was used.

![Monitor wall and pair list, desktop](docs/screens/desktop.png)

![Pair panel open on a pair with a warning](docs/screens/drawer.png)

<img src="docs/screens/phone.png" alt="Monitor wall on a phone, 390 px wide" width="390">

These screenshots come from `npm run verify -- screens` against sls 1.5.4 with two live publishers: an SRTLA feed over two links, whose round-trip time of about 140 ms gives its tile the amber frame, and a plain SRT feed.

## What the page shows

- **Header.** Server status and sls version from `/health`, the time of the last stats update, then **Refresh**, **New pair**, **Settings**, **中文 | EN**, and **Log out**. When an old UI is configured, a small **舊版介面 / Old UI** link (see [Link to the old UI](#link-to-the-old-ui)). On phones the header keeps the server status, one language button naming the other language, and **Log out**; the other actions move to a bar at the bottom.
- **Monitor wall.** One tile per live pair: bitrate in kb/s, a sparkline, round-trip time (RTT), dropped packets, and uptime. The sparkline is drawn from the stats this page polled itself, kept in memory for two minutes per pair. A new page starts with one point and adds one per poll. A tile gets an amber frame and **訊號不穩 / Unstable** when RTT is over 50 ms or dropped packets rose since the previous poll. With no live pair, the wall says so.
- **List.** Every pair: status, description, bitrate, RTT, dropped packets, uptime. The number cells of an offline pair stay empty. Descriptions show two lines at most. On a phone each row has the description, a state tag with the uptime, then two columns: the bitrate large on the left, RTT and dropped as label and value on the right. All rows share these columns. Below 300 px of list width each number gets a line of its own.
- **Pair panel.** A side panel on desktop and a bottom sheet on phones. It holds the six numbers sls sends for the publisher, the warning line, five URLs with a **Copy** button each, and **Delete** with an inline confirmation.

| Row | URL |
|---|---|
| SRTLA | `srtla://<srtHost>:<srtlaPort>?streamid=<publisher ID>` |
| SRT | `srt://<srtHost>:<srtSenderPort>?streamid=<publisher ID>` |
| Play | `srt://<srtHost>:<srtPlayerPort>?streamid=<player ID>` |
| NOALBS | `<apiBase>/stats/<player ID>` |
| NOALBS, before 2.14 | `<apiBase>/stats/<player ID>?legacy=1` |

**Copy** puts the exact URL on the clipboard and the button reads **已複製 / Copied** for two seconds.

### Where the numbers come from

All six come from `GET /stats/<player ID>`. A field sls does not send is hidden, not shown as zero.

| Shown | sls field | Meaning |
|---|---|---|
| 位元率 / Bitrate | `bitrate` | kb/s as sls measures it. For SRTLA, the total over all links. |
| 往返延遲 / RTT | `rtt` | ms, SRT round-trip time between sls and the sender. |
| 丟包 / Dropped | `dropped_pkts` | SRT `pktRcvDrop`: packets sls gave up on because they came too late or never came, counted since the publisher connected. Packets recovered by retransmission do not count. A `?reset` request from any client sets the count back to 0. |
| 連線時間 / Uptime | `uptime` | Seconds since the publisher connected. |
| SRT 延遲 / SRT latency | `latency` | ms, the SRT latency in effect for this publisher. |
| 緩衝 / Buffer | `buffer` | ms of stream in the receive buffer. |

Older sls builds and `?legacy=1` answer with `pktRcvDrop` and `msRcvBuf`. The page reads those as dropped packets and buffer.

## Develop and build

You need Node 22.

1. `npm ci` installs the dependencies from `package-lock.json`.
2. `npm run dev` starts the Vite dev server. Open the URL it prints.
3. Paste the admin API key. sls prints it once, on first start: `Generated default admin API key: ...`.

`npm run build` type-checks the code and writes the page to `dist/`. Serve that folder over HTTP, for example with `python3 -m http.server 8000 -d dist`. A page opened as a `file://` URL does not work, because browsers do not load ES modules from files.

`public/config.js` is the default settings file. It is copied to `dist/` as it is and never bundled, so a server can replace it (see [Settings](#settings)).

The page keeps the key in `localStorage` under `sls-ui.api-key`. **Log out** removes it.

| Path | What it holds |
|---|---|
| `src/types.ts` | The data shapes: pairs, stats states, config, strings |
| `src/lib.ts`, `src/api.ts`, `src/i18n.ts`, `src/demo.ts` | Pure helpers, the sls client, the two string tables, the demo API |
| `src/store.ts` | Page state, polling, the rate-limit pause, and the actions the components call |
| `src/components/` | One React component per part of the page |
| `style.css` | All styles |

## Preview without a server

Open the page with `?demo=1`, for example `http://<host>:8000/?demo=1`. Demo mode uses fake pairs and fake stats and sends no request to sls. When the API does not answer, the sign-in screen offers the same link.

## Language

Traditional Chinese is the default. **EN** switches every text on the page to English, and **中文** switches back. The choice is kept in `localStorage` under `sls-ui.lang`.

## Settings

`config.js` sets `window.SLS_UI_CONFIG`. The page reads it once at load. The **Settings** panel shows the values in use and any problem with them.

| Field | Default | Meaning |
|---|---|---|
| `apiBase` | empty | Base URL of the sls HTTP API. Empty means `http://<page host>:8080` on an `http:` page, and the page's own origin on an `https:` page. A value that starts with `/` is a path on the page's origin. |
| `srtHost` | empty | Host name in `srt://` and `srtla://` URLs. Empty means the host of `apiBase`. |
| `srtSenderPort` | `4001` | SRT publish port. |
| `srtPlayerPort` | `4000` | SRT play port. |
| `srtlaPort` | `5000` | SRTLA publish port. Empty, `0`, or `off` hides the SRTLA URL. |
| `legacyUiPort` | empty | Port of the old management UI on the page's host. Empty means no **Old UI** link. |

Set `srtHost` when the API sits behind an HTTP proxy or a tunnel. SRT and SRTLA are UDP, and HTTP proxies do not carry them.

## Run the container

The Dockerfile builds the page in a Node stage and copies `dist/` into an nginx stage. Build the image and run it with a read-only root file system:

```sh
docker build -t sls-web-ui .
docker run -d --name sls-ui --read-only --tmpfs /tmp -p 8123:3000 \
	-e SRT_HOST=stream.example.com sls-web-ui
```

The container listens on port 3000. Published images: `ghcr.io/lee89tw14/sls-web-ui:<version>`. At start, it writes `/tmp/config.js` from these variables and prints the result:

| Variable | `config.js` field | Default |
|---|---|---|
| `API_BASE` | `apiBase` | empty |
| `SRT_HOST` | `srtHost` | empty |
| `SRT_SENDER_PORT` | `srtSenderPort` | `4001` |
| `SRT_PLAYER_PORT` | `srtPlayerPort` | `4000` |
| `SRTLA_PORT` | `srtlaPort` | `5000`. Set it to `off` or to an empty value to hide SRTLA. |
| `COMPOSE_PROFILES` | `legacyUiPort` | empty. When this comma-separated list contains `legacy-ui`, `legacyUiPort` is set to `LEGACY_UI_PORT`. Otherwise it stays empty. |
| `LEGACY_UI_PORT` | `legacyUiPort` | `8124`. Read only with the `legacy-ui` profile. A value that is not a port from 1 to 65535 stops the container. |

The entrypoint refuses values with characters outside URL and host names, because the values end up in a script. nginx runs as uid 101 and sends `Cache-Control: no-cache`, `X-Content-Type-Options: nosniff`, and a Content-Security-Policy with `frame-ancestors 'none'`.

`irl-receiver`'s `docker-compose.yml` runs this image next to the receiver. In your own compose file:

```yaml
    image: ghcr.io/lee89tw14/sls-web-ui:<version>
    read_only: true
    tmpfs: [/tmp]
    environment:
      SRT_SENDER_PORT: "${SRT_SENDER_PORT:-4001}"
      SRT_PLAYER_PORT: "${SRT_PLAYER_PORT:-4000}"
      SRTLA_PORT: "${SRTLA_PORT:-5000}"
```

Leave `API_BASE` empty when the API is published on port 8080 of the same host. Otherwise set it to the full URL, such as `http://203.0.113.7:18080`.

### Link to the old UI

irl-receiver keeps the old UI, sls-management-ui 0.2.0, for a while. Its compose file starts it only with the compose profile `legacy-ui`, on port `LEGACY_UI_PORT`. This page then shows a small **舊版介面 / Old UI** link in the header to `<page protocol>//<page host>:<LEGACY_UI_PORT>/`. Below 420 px the header has no room for it; **Settings** has an **開啟舊版介面 / Open the old UI** button at every width.

Compose does not hand `COMPOSE_PROFILES` to the containers it starts, so pass it to this one yourself:

```yaml
    environment:
      COMPOSE_PROFILES: "${COMPOSE_PROFILES:-}"
      LEGACY_UI_PORT: "${LEGACY_UI_PORT:-8124}"
```

Without the profile, `legacyUiPort` stays empty and the page shows no link. On an `https:` page the link uses `https:` too, so the old UI then needs TLS on that port.

## Behind HTTPS

sls speaks plain HTTP. Browsers block calls from an `https:` page to an `http:` API. On an `https:` page the UI therefore calls its own origin. Your reverse proxy must send `/api/`, `/stats/`, and `/health` to sls port 8080, and everything else to this UI.

sls counts its rate limits per client IP. Behind a proxy, every browser and every NOALBS instance that goes through the proxy shares one budget: 30 API requests and 300 stats requests per minute.

## How the page talks to sls

- **CORS.** sls sends `Access-Control-Allow-Origin: *` on its API, stats, and health responses, error responses included, and answers `OPTIONS` preflights with `204`. A UI on another port or host works without a proxy.
- **Polling.** Every 5 seconds while the tab is visible, the page asks `GET /health` and `GET /stats/<player ID>` for every pair. With more than 20 pairs the interval grows, so the page stays under 240 stats requests per minute. After a `429` answer the page says so and waits 15 seconds. The tiles keep their last numbers, and the update time in the header stays at the last poll that brought fresh numbers.
- **Pair list.** The page reads `GET /api/stream-ids` at sign-in, after **New pair** and **Delete**, and on **Refresh**. It does not poll it.
- **Stats requests carry no `Authorization` header.** sls does not need one there, and without it the browser sends no preflight.
- **Stream IDs in URLs.** The page encodes IDs with `encodeURIComponent` in `streamid=` and in URL paths.
- **Copy buttons.** On `https:` pages and on `localhost` the page uses the Clipboard API. On other `http:` pages the browser has none, so the page falls back to a selection copy.
- **Untrusted text.** The page renders server data only as React text, which React escapes. It never uses `dangerouslySetInnerHTML` or `innerHTML`.

## Check it

- `npm run typecheck` type-checks `src/`.
- `npm run check` checks the pure helpers: config, URLs, the sparkline history, the warning rule, number formats, the two string tables, and stats parsing.
- `npm run verify -- <phase>` drives the page in headless Chrome over the DevTools protocol. It needs `google-chrome`. Both scripts run through `tsx`, because they import the TypeScript sources.

| Phase | Needs | Checks |
|---|---|---|
| `demo` | the page | `?demo=1`: wall, list, warning frame, the five URLs and what Copy writes, the language switch and its memory, create, delete, the empty wall |
| `quality` | the page | 320 to 1366 px wide: no sideways scrolling, header items apart with the Old UI link shown, tap targets of 44 px or more, WCAG AA text contrast, visible keyboard focus, reduced motion, no request to another origin |
| `stress` | the page | sls answers replaced with the widest numbers (48,765 kb/s, RTT 1,234.5 ms, seven-digit drops, 277 h uptime) and long names, 280 to 1920 px, both languages, board, panel and Settings: no text overlaps or is cut off, no text under 11 px, list numbers line up across rows, live tiles of one width have the same lines, tap targets, Settings carries the Old UI link and its Close button stays on screen |
| `live` | sls, ffmpeg | sign-in, a pair it creates goes live, its sparkline grows, the panel numbers and URLs, Copy, English, delete, log out |
| `special` | sls, ffmpeg | HTML in a description, IDs that need URL encoding, publishing to the encoded URL |
| `cadence` | sls | one stats request per pair and one `/health` every 5 seconds |
| `ratelimit` | sls with a live pair | uses up the stats budget of this IP, then watches the page pause and recover |
| `lan` | sls, a page URL that is not `localhost` | the selection copy |
| `screens` | sls with two live pairs | the README screenshots |
| `oldui` | `IMAGE` | the **Old UI** link with and without the `legacy-ui` profile, and a bad `LEGACY_UI_PORT` |
| `unreachable` | `IMAGE` | an API that refuses connections: sign-in note, retry view, demo link |
| `parity` | the page, `PARITY_OUT` | 28 states (sign-in, board, panel, delete confirmation, Settings, New pair, API not reachable) at 390 and 1366 px in both languages, from fixed sls answers and a frozen clock. It saves a screenshot and a DOM dump of each page region per state. With `PARITY_BASE`, each must match the one recorded there |

Settings for `drive.mjs`: `UI_URL` (default `http://127.0.0.1:28124/`), `API_URL` (default `http://127.0.0.1:8080`), `KEY_FILE` (default `verify/.key`; git ignores it, and the results never contain the key), `IMAGE` (an image to start containers from), and `VERIFY_OUT` (where results go, default `verify/`). Each run writes `results-<phase>.json` and exits with 1 when a check fails. Phases that change sls delete only the pairs they created.

Settings for `parity`: `PARITY_OUT` (where the screenshots and DOM dumps go), `PARITY_BASE` (a recorded set to compare with), `PARITY_ONLY` (comma-separated state names, such as `board,settings`), and `PARITY_PARTIAL=1` (do not wait for the wall and list). The DOM dumps ignore attribute order and keep text and whitespace. A pixel counts as different when a channel differs by more than 24 levels, because Chrome draws some anti-aliased edges a little differently from run to run.

The `Image` workflow runs `typecheck` and `check` on every pull request to `main`, then builds the image for amd64 and arm64. A published release does the same and pushes the image.

## Limits

- Lost packets: the page shows dropped packets (`dropped_pkts`). Packets lost and then retransmitted (`pktRcvLoss`) appear only in the old `legacy=1` format, and the page does not show them.
- SRTLA links: sls reports numbers per link (`peers`). The page shows the totals only.
- The sparkline history lives in the page. A reload or a second browser starts it again.
- API keys: sls has no endpoint to list or revoke keys, so the page does not manage keys.
- A key with `read` permission can sign in and list pairs. Create and delete then fail with the server's `403` message.

## License

MIT, see `LICENSE`.
