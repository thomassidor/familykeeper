# familykeeper in a container. The database lives in the /data volume:
#   docker compose run --rm familykeeper node bin/familykeeper.mjs init --demo   (once; note the codes)
#   docker compose up -d
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production FAMILYKEEPER_DB=/data/family.fkdb
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN mkdir -p /data && chown node:node /data /app
USER node
VOLUME /data
EXPOSE 5175
# Docker's own health check, which platforms wait for before they switch to a new version: /healthz
# with Node's fetch, as the image has no curl
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:5175/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# the site, sign-in and the admin pages, with the tree read from the database (changes show at once)
CMD ["node", "bin/familykeeper.mjs", "serve", "--host", "0.0.0.0"]
