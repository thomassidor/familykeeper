# familykeeper in a container. The database lives in the /data volume:
# docs/setup.md is the way to use it, with compose.yaml. The first start makes the database and shows, in the
# log, the link to set the site up.
FROM node:24-slim
# The Claude Code CLI, for reading place names and photos on a Claude plan (server/llm.mjs). Pinned, and it never
# updates itself: a new version comes with a new image. It keeps its own files in the volume.
ARG CLAUDE_CODE_VERSION=2.1.353
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} && npm cache clean --force && claude --version
ENV CLAUDE_CONFIG_DIR=/data/claude DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 HOME=/tmp
# pdftotext, for the printed books that are read whole (core/research/printed-books.mjs)
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production FAMILYKEEPER_DB=/data/family.fkdb FAMILYKEEPER_CONTAINER=1
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
# `familykeeper` is the command line: docker compose exec familykeeper familykeeper status
RUN mkdir -p /data && chown node:node /data /app && chmod +x bin/familykeeper.mjs && ln -s /app/bin/familykeeper.mjs /usr/local/bin/familykeeper
USER node
VOLUME /data
EXPOSE 5175
# Docker's own health check, which platforms wait for before they switch to a new version: /healthz
# with Node's fetch, as the image has no curl
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5175/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# the site, sign-in and the admin pages, with the tree read from the database (changes show at once)
CMD ["node", "bin/familykeeper.mjs", "serve", "--host", "0.0.0.0"]
