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

# WITH_ONLYOFFICE=1 bundles the ONLYOFFICE Document Server into this same image (large build, needs
# ~2 GB RAM at runtime). The default image stays small and skips it.
FROM node:22-bookworm-slim AS runtime
ARG WITH_ONLYOFFICE=0
ENV NODE_ENV=production
ENV PORT=3400
ENV DATA_DIR=/app/data
ENV FRONTEND_DIST=/app/apps/frontend/dist
WORKDIR /app

RUN apt-get update \
	&& apt-get install -y --no-install-recommends p7zip-full ffmpeg \
	&& rm -rf /var/lib/apt/lists/*

RUN if [ "$WITH_ONLYOFFICE" = "1" ]; then \
	set -eux; \
	apt-get update; \
	DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends gnupg curl ca-certificates jq postgresql rabbitmq-server supervisor nginx; \
	curl -fsSL https://download.onlyoffice.com/GPG-KEY | gpg --dearmor -o /usr/share/keyrings/onlyoffice.gpg; \
	echo "deb [signed-by=/usr/share/keyrings/onlyoffice.gpg] https://download.onlyoffice.com/repo/debian squeeze main" > /etc/apt/sources.list.d/onlyoffice.list; \
	apt-get update; \
	service postgresql start; \
	sleep 5; \
	DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends onlyoffice-documentserver; \
	service postgresql stop || true; \
	rm -rf /var/lib/apt/lists/*; \
	fi

RUN useradd -m -u 10001 appuser && mkdir -p /app/data && chown -R appuser:appuser /app

COPY --from=build /app/package.json /app/package.json
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/apps/backend/dist /app/apps/backend/dist
COPY --from=build /app/apps/frontend/dist /app/apps/frontend/dist
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/packages/shared/package.json /app/packages/shared/package.json
COPY --from=build /app/apps/backend/package.json /app/apps/backend/package.json
COPY docker/entrypoint.sh /usr/local/bin/mfm-entrypoint.sh
RUN chmod +x /usr/local/bin/mfm-entrypoint.sh

EXPOSE 3400
VOLUME ["/app/data", "/mnt", "/media", "/volumes"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:3400/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["/usr/local/bin/mfm-entrypoint.sh"]
