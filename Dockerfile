FROM node:22-bookworm
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends docker.io ca-certificates postgresql-client \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production
# Mayfly runs as the image's unprivileged "node" user (uid 1000), not root. It reaches Docker over TCP through the
# guard, so it needs no docker group. It writes only data/ (mounted; setup.sh hands it to uid 1000), the Next.js
# cache and /tmp (build checkouts).
RUN mkdir -p /app/data /app/.next/cache && chown -R node:node /app/data /app/.next/cache
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
