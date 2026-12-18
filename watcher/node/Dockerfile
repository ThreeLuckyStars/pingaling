# The pingaling watcher for a computer of your own. Built
# from watcher/:
#   docker build -f node/Dockerfile -t pingaling-watcher:dev .
# The published image: ghcr.io/threeluckystars/pingaling-watcher
# (docs/build-and-run.md). Nothing is pushed from here.
# The same image runs three ways: beside a Tailscale container (PINGALING_SERVE,
# the compose file), on its own tailnet address, or on Fly.io (PINGALING_PUBLIC=fly,
# 1.3.5: the app makes the Machine, with its secrets and a volume on /data, and Fly's
# proxy passes plain HTTP to port 8080).
# node:24-slim, pinned (the multi-platform index); a release bumps the pin.
FROM node:24-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
ARG VERSION=dev
LABEL org.opencontainers.image.title="pingaling watcher" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      io.pingaling.image="1.0.0"
ENV NODE_ENV=production
WORKDIR /app
# The same bundle the app uploads to Cloudflare: one build, two hosts.
COPY dist/watcher.js dist/manifest.json ./bundle/
COPY node/*.mjs node/package.json node/LICENSE node/THIRD-PARTY-NOTICES ./
COPY node/licenses/node-LICENSE.txt node/licenses/lists_vpn-LICENSE.txt assets/fonts/Michroma-OFL.txt assets/fonts/ChakraPetch-OFL.txt ./licenses/
RUN printf '#!/bin/sh\nexec node --disable-warning=ExperimentalWarning /app/pair.mjs "$@"\n' > /usr/local/bin/pair && chmod 755 /usr/local/bin/pair \
 && mkdir /data && chown node:node /data
VOLUME /data
USER node
# node:sqlite's "experimental" warning is Node's, not something to act on: kept out of the pair QR and the logs.
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD ["node", "--disable-warning=ExperimentalWarning", "/app/healthcheck.mjs"]
ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "/app/launcher.mjs"]
