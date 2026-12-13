# syntax=docker/dockerfile:1.7

FROM --platform=$BUILDPLATFORM node:22-bookworm AS deps
WORKDIR /app
COPY package.json ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/shared/package.json ./packages/shared/package.json
RUN npm install --include=dev

FROM deps AS build
WORKDIR /app
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3400
ENV DATA_DIR=/app/data
ENV FRONTEND_DIST=/app/apps/frontend/dist
WORKDIR /app

RUN apt-get update \
	&& apt-get install -y --no-install-recommends p7zip-full \
	&& rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 10001 appuser && mkdir -p /app/data && chown -R appuser:appuser /app

COPY --from=build /app/package.json /app/package.json
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/apps/backend/dist /app/apps/backend/dist
COPY --from=build /app/apps/frontend/dist /app/apps/frontend/dist
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/packages/shared/package.json /app/packages/shared/package.json
COPY --from=build /app/apps/backend/package.json /app/apps/backend/package.json

EXPOSE 3400
VOLUME ["/app/data", "/mnt", "/media", "/volumes"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:3400/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["sh", "-c", "mkdir -p \"$DATA_DIR\" && chown -R appuser:appuser \"$DATA_DIR\" && exec su -s /bin/sh appuser -c 'node apps/backend/dist/server.js'"]
