# Ein Image für Web-App und Worker (gleicher Code, anderer Startbefehl).
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends zip && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && npm run plugin:zip

FROM node:22-bookworm-slim AS run
WORKDIR /app
# Chromium aus Debian für die JavaScript-Stichprobe im Website-Audit
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core ca-certificates tzdata && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 TZ=Europe/Vienna CHROMIUM_PATH=/usr/bin/chromium
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/.next ./.next
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/public-plugin ./public-plugin
COPY --from=build /app/next.config.mjs ./
RUN mkdir -p /app/data/media && chown -R node:node /app/data
USER node
EXPOSE 3000
CMD ["sh", "-c", "node dist/db/migrate.js && npx next start -p 3000"]
