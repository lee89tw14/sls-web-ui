# sls web UI: static files served by unprivileged nginx (uid 101).
# config.js is written from the environment at start; run with --read-only --tmpfs /tmp.
FROM nginxinc/nginx-unprivileged:1.29-alpine-slim
COPY docker/nginx.conf /etc/nginx/sls-ui.conf
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/sls-ui
COPY index.html app.js api.js demo.js i18n.js lib.js style.css /srv/sls-ui/
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/sls-ui"]
