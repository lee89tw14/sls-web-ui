# sls-web-ui

A management page for SRT Live Server (sls) and the [irl-receiver](https://github.com/lee89tw14/irl-receiver) bundle. It lists stream ID pairs, creates and deletes them, shows live publisher stats, and gives you copyable publish, play, and stats URLs.

The page is plain HTML, CSS, and ES modules. There is no build step and no npm dependency. Any static web server can serve it.

It is a clean-room implementation, written from `srt-live-server/API.md`, the sls source (`slscore/SLSApiServer.cpp`, `slscore/SLSManager.cpp`), and the srtla-receiver packaging. No code, markup, or text of `sls-management-ui` was used.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page shell. Loads `config.js`, then `app.js`. |
| `config.js` | Runtime settings (`window.SLS_UI_CONFIG`). |
| `app.js` | Views: sign-in, pair list, create form, live stats, settings panel. |
| `api.js` | HTTP client for the sls API. Parses every response into plain objects. |
| `demo.js` | In-memory fake API for demo mode. |
| `lib.js` | Pure helpers: config resolution, URL building, ID generation, formatting. |
| `style.css` | Layout, light and dark theme. |
| `Dockerfile`, `docker/` | Container image: unprivileged nginx, `config.js` written from the environment. |

## Run it from a folder

1. Serve the folder over HTTP. For example, run `python3 -m http.server 8000` in this folder.
2. Open `http://<host>:8000/`.
3. Paste the admin API key. sls prints it once, on first start: `Generated default admin API key: ...`.

The page keeps the key in `localStorage` under `sls-ui.api-key`. **Log out** removes it.

A page opened as a `file://` URL does not work, because browsers do not load ES modules from files.

## Preview without a server

Open the page with `?demo=1`, for example `http://<host>:8000/?demo=1`. Demo mode uses fake pairs and fake stats and sends no request to sls. When the API does not answer, the sign-in screen offers the same link.

## Settings

`config.js` sets `window.SLS_UI_CONFIG`. The page reads it once at load. The **Settings** panel shows the values in use and any problem with them.

| Field | Default | Meaning |
|---|---|---|
| `apiBase` | empty | Base URL of the sls HTTP API. Empty means `http://<page host>:8080` on an `http:` page, and the page's own origin on an `https:` page. A value that starts with `/` is a path on the page's origin. |
| `srtHost` | empty | Host name in `srt://` and `srtla://` URLs. Empty means the host of `apiBase`. |
| `srtSenderPort` | `4001` | SRT publish port. |
| `srtPlayerPort` | `4000` | SRT play port. |
| `srtlaPort` | `5000` | SRTLA publish port. Empty, `0`, or `off` hides the SRTLA URL. |

Set `srtHost` when the API sits behind an HTTP proxy or a tunnel. SRT and SRTLA are UDP, and HTTP proxies do not carry them.

## Run the container

Build the image and run it with a read-only root file system:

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

## Behind HTTPS

sls speaks plain HTTP. Browsers block calls from an `https:` page to an `http:` API. On an `https:` page the UI therefore calls its own origin. Your reverse proxy must send `/api/`, `/stats/`, and `/health` to sls port 8080, and everything else to this UI.

sls counts its rate limits per client IP. Behind a proxy, every browser and every NOALBS instance that goes through the proxy shares one budget: 30 API requests and 300 stats requests per minute.

## How the page talks to sls

- **CORS.** sls sends `Access-Control-Allow-Origin: *` on its API, stats, and health responses, error responses included, and answers `OPTIONS` preflights with `204`. A UI on another port or host works without a proxy.
- **Stats polling.** Each card asks `GET /stats/<player>` every 2 seconds while the card is on screen and the tab is visible. With more than 8 cards on screen, the interval grows so the page stays under 240 requests per minute. After a `429` answer, polling pauses for 15 seconds.
- **Stats requests carry no `Authorization` header.** sls does not need one there, and without it the browser sends no preflight.
- **Stream IDs in URLs.** The page encodes IDs with `encodeURIComponent` in `streamid=` and in URL paths.
- **Copy buttons.** On `http:` pages the browser has no Clipboard API, so the page falls back to a selection copy.
- **Untrusted text.** The page builds all elements with `createElement` and `textContent`. It never assigns server data to `innerHTML`.

## Limits

- Lost packets: the default stats format has `dropped_pkts` only. The page shows lost packets (`pktRcvLoss`) only when sls answers in the old `legacy=1` format.
- API keys: sls has no endpoint to list or revoke keys, so the page does not manage keys.
- A key with `read` permission can sign in and list pairs. Create and delete then fail with the server's `403` message.

## License

MIT, see `LICENSE`.
