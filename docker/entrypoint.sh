#!/bin/sh
# Container entrypoint: prepares the data dir, starts the bundled ONLYOFFICE Document Server when
# the image was built with WITH_ONLYOFFICE=1, and finally runs the app as the unprivileged user.
set -e

mkdir -p "$DATA_DIR"
chown -R appuser:appuser "$DATA_DIR"

if [ -d /var/www/onlyoffice/documentserver ]; then
	echo "Starting the bundled ONLYOFFICE Document Server..."
	service postgresql start > /dev/null 2>&1 || true
	service rabbitmq-server start > /dev/null 2>&1 || true

	# The Document Server only accepts editors that present a JWT when its token check is enabled,
	# so mirror the app's ONLYOFFICE_JWT_SECRET into its config.
	if [ -n "$ONLYOFFICE_JWT_SECRET" ] && [ -f /etc/onlyoffice/documentserver/local.json ] && command -v jq > /dev/null; then
		jq '.services.CoAuthoring.token.enabled.inbox = true
			| .services.CoAuthoring.token.enabled.outbox = true
			| .services.CoAuthoring.secret.inbox.string = $s
			| .services.CoAuthoring.secret.outbox.string = $s
			| .services.CoAuthoring.secret.session.string = $s' \
			--arg s "$ONLYOFFICE_JWT_SECRET" \
			/etc/onlyoffice/documentserver/local.json > /etc/onlyoffice/documentserver/local.json.tmp
		mv /etc/onlyoffice/documentserver/local.json.tmp /etc/onlyoffice/documentserver/local.json
		echo "OnlyOffice JWT secret applied to the Document Server."
	fi

	# The Document Server package registers its services (docservice, converter, nginx) with supervisord.
	supervisord -c /etc/supervisor/supervisord.conf > /var/log/mfm-documentserver.log 2>&1 || true

	# The app talks to the Document Server over loopback; port 80 stays internal to the container.
	ONLYOFFICE_URL="${ONLYOFFICE_URL:-http://127.0.0.1}"
	export ONLYOFFICE_URL
fi

exec su -s /bin/sh appuser -c 'node apps/backend/dist/server.js'
