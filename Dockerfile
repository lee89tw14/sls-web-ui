# sls web UI: built with Node, then served as static files by unprivileged nginx (uid 101).
# config.js is written from the environment at start; run with --read-only --tmpfs /tmp.

# The build output is static files: build on the build machine's platform, never under QEMU.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.29-alpine-slim
COPY docker/nginx.conf /etc/nginx/sls-ui.conf
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/sls-ui
COPY --from=build /src/dist/ /srv/sls-ui/
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/sls-ui"]
