# familykeeper in a container. The database lives in the /data volume:
#   docker compose run --rm familykeeper node bin/familykeeper.mjs init --demo   (once; note the codes)
#   docker compose up -d
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production FAMILYKEEPER_DB=/data/family.fkdb
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
RUN mkdir -p /data && chown node:node /data /app
USER node
VOLUME /data
EXPOSE 5175
# build the site from the database, then serve it with sign-in and the admin pages
CMD ["sh", "-c", "node bin/familykeeper.mjs build && exec node bin/familykeeper.mjs serve --host 0.0.0.0"]
