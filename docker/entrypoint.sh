#!/bin/sh
# Writes /tmp/config.js from the environment, then runs nginx in the foreground.
set -eu

API_BASE=${API_BASE-}
SRT_HOST=${SRT_HOST-}
SRT_SENDER_PORT=${SRT_SENDER_PORT-4001}
SRT_PLAYER_PORT=${SRT_PLAYER_PORT-4000}
SRTLA_PORT=${SRTLA_PORT-5000}
COMPOSE_PROFILES=${COMPOSE_PROFILES-}
LEGACY_UI_PORT=${LEGACY_UI_PORT:-8124}

fail() {
  echo "sls-ui: $*" >&2
  exit 1
}

# The values end up inside a JavaScript file: allow URL and host characters only.
case $API_BASE in *[!]A-Za-z0-9._~:/%@[-]*) fail "API_BASE has an unsupported character: $API_BASE" ;; esac
case $SRT_HOST in *[!]A-Za-z0-9.:[-]*) fail "SRT_HOST has an unsupported character: $SRT_HOST" ;; esac
for port in "$SRT_SENDER_PORT" "$SRT_PLAYER_PORT" "$SRTLA_PORT"; do
  case $port in off) ;; *[!0-9]*) fail "ports must be numbers, empty or 'off', got: $port" ;; esac
done

# The old UI runs only with the compose profile legacy-ui; the page then links to it.
legacy_ui_port=
case ",$(printf '%s' "$COMPOSE_PROFILES" | tr -d ' \t')," in
  *,legacy-ui,*)
    case $LEGACY_UI_PORT in *[!0-9]*) fail "LEGACY_UI_PORT must be a port number, got: $LEGACY_UI_PORT" ;; esac
    [ "$LEGACY_UI_PORT" -ge 1 ] && [ "$LEGACY_UI_PORT" -le 65535 ] || fail "LEGACY_UI_PORT must be 1-65535, got: $LEGACY_UI_PORT"
    legacy_ui_port=$LEGACY_UI_PORT
    ;;
esac

cat > /tmp/config.js <<EOF
window.SLS_UI_CONFIG = {
  "apiBase": "$API_BASE",
  "srtHost": "$SRT_HOST",
  "srtSenderPort": "$SRT_SENDER_PORT",
  "srtPlayerPort": "$SRT_PLAYER_PORT",
  "srtlaPort": "$SRTLA_PORT",
  "legacyUiPort": "$legacy_ui_port"
};
EOF
echo "sls-ui: wrote /tmp/config.js:"
cat /tmp/config.js
exec nginx -c /etc/nginx/sls-ui.conf -g 'daemon off;'
