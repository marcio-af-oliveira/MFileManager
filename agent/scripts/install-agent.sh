#!/usr/bin/env sh
# Installs fm-agent from a GitHub release on Linux or macOS.
#
#   curl -fsSL https://github.com/marcio-af-oliveira/MFileManager/releases/latest/download/install-agent.sh | sudo sh
#
# Environment overrides:
#   FM_AGENT_VERSION   release tag to install (default: latest)
#   FM_AGENT_REPO      GitHub repository (default: marcio-af-oliveira/MFileManager)
#   FM_AGENT_BASE_URL  directory holding the binaries and SHA256SUMS; overrides repo and version
#   FM_AGENT_BIN_DIR   install directory (default: /usr/local/bin)
#   FM_AGENT_CONFIG    config file path (default: per OS, see below)
#   FM_AGENT_SERVICE_DIR  directory for the service unit or launchd plist
#                         (default: /etc/systemd/system on Linux, /Library/LaunchDaemons on macOS)
set -eu

REPO="${FM_AGENT_REPO:-marcio-af-oliveira/MFileManager}"
VERSION="${FM_AGENT_VERSION:-latest}"
BIN_DIR="${FM_AGENT_BIN_DIR:-/usr/local/bin}"

if [ -n "${FM_AGENT_BASE_URL:-}" ]; then
	BASE_URL="$FM_AGENT_BASE_URL"
elif [ "$VERSION" = "latest" ]; then
	BASE_URL="https://github.com/$REPO/releases/latest/download"
else
	BASE_URL="https://github.com/$REPO/releases/download/$VERSION"
fi

die() {
	echo "error: $*" >&2
	exit 1
}

command -v curl >/dev/null 2>&1 || die "curl is required"

case "$(uname -s)" in
Linux)
	OS=linux
	DEFAULT_CONFIG=/etc/fm-agent/config.yaml
	;;
Darwin)
	OS=darwin
	DEFAULT_CONFIG="/Library/Application Support/fm-agent/config.yaml"
	;;
*)
	die "unsupported OS: $(uname -s); on Windows, download fm-agent-windows-amd64.exe from the release"
	;;
esac
CONFIG="${FM_AGENT_CONFIG:-$DEFAULT_CONFIG}"

case "$(uname -m)" in
x86_64 | amd64)
	ARCH=amd64
	;;
aarch64 | arm64)
	ARCH=arm64
	;;
armv7l | armv7 | armhf)
	[ "$OS" = linux ] || die "unsupported architecture for $OS: $(uname -m)"
	ARCH=armv7
	;;
*)
	die "unsupported architecture: $(uname -m)"
	;;
esac
ASSET="fm-agent-$OS-$ARCH"

if command -v sha256sum >/dev/null 2>&1; then
	sha256_of() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
	sha256_of() { shasum -a 256 "$1" | awk '{print $1}'; }
else
	die "sha256sum or shasum is required"
fi

# A target is writable when it exists and is writable, or when its nearest existing parent is.
writable_target() {
	dir=$1
	while [ ! -e "$dir" ]; do
		dir=$(dirname "$dir")
	done
	[ -w "$dir" ]
}

writable_target "$BIN_DIR" || die "$BIN_DIR is not writable; run the installer with sudo"
writable_target "$(dirname "$CONFIG")" || die "$(dirname "$CONFIG") is not writable; run the installer with sudo"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "downloading $ASSET from $BASE_URL"
curl -fsSL -o "$TMP/$ASSET" "$BASE_URL/$ASSET"
curl -fsSL -o "$TMP/SHA256SUMS" "$BASE_URL/SHA256SUMS"

expected=$(awk -v name="$ASSET" '$2 == name {print $1}' "$TMP/SHA256SUMS")
[ -n "$expected" ] || die "$ASSET is not listed in SHA256SUMS"
actual=$(sha256_of "$TMP/$ASSET")
[ "$expected" = "$actual" ] || die "checksum mismatch for $ASSET; nothing was installed"
echo "checksum verified"

mkdir -p "$BIN_DIR"
install -m 0755 "$TMP/$ASSET" "$BIN_DIR/fm-agent"
echo "installed $BIN_DIR/fm-agent"
"$BIN_DIR/fm-agent" version

if [ -e "$CONFIG" ]; then
	echo "kept existing config $CONFIG"
	grep -q '^token:' "$CONFIG" || echo "warning: $CONFIG has no token; fm-agent will not start until one is set"
else
	mkdir -p "$(dirname "$CONFIG")"
	# 32 random bytes as 64 hex characters. The config holds the token, so it is readable by root only.
	token=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
	(
		umask 077
		cat >"$CONFIG" <<EOF
# fm-agent configuration.
# token authenticates the app. Keep it secret; it is required and must be at least 32 characters.
token: $token
# listen is the address the agent serves on.
# listen: ":7070"
# path must be an absolute path to an existing directory.
# mode is rw (read and write, the default) or ro (read only).
roots:
  # - path: /mnt/data
  #   mode: rw
EOF
	)
	echo "created $CONFIG with a generated token"
fi

TOKEN=$(sed -n 's/^token:[[:space:]]*//p' "$CONFIG" | head -n 1 | tr -d "\"' \r")
LISTEN=$(sed -n 's/^listen:[[:space:]]*//p' "$CONFIG" | head -n 1 | tr -d "\"' \r")
PORT=${LISTEN##*:}
[ -n "$PORT" ] || PORT=7070

if [ -n "$TOKEN" ]; then
	echo
	echo "connection details for the app's Agent form:"
	echo "  port:  $PORT"
	echo "  token: $TOKEN"
fi

# Run the agent as a service: it starts at boot and restarts if it stops.
case "$OS" in
linux)
	SERVICE_DIR="${FM_AGENT_SERVICE_DIR:-/etc/systemd/system}"
	if command -v systemctl >/dev/null 2>&1 && [ -d "$SERVICE_DIR" ]; then
		cat >"$SERVICE_DIR/fm-agent.service" <<EOF
[Unit]
Description=MFileManager agent
After=network-online.target local-fs.target
Wants=network-online.target

[Service]
ExecStart="$BIN_DIR/fm-agent" serve --config "$CONFIG"
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
		if systemctl daemon-reload && systemctl enable fm-agent; then
			if [ -n "$TOKEN" ]; then
				if systemctl restart fm-agent; then
					echo "service fm-agent enabled and running"
				else
					echo "warning: service fm-agent did not start; see: journalctl -u fm-agent"
				fi
			else
				echo "service fm-agent enabled; it starts once a token is set in $CONFIG"
			fi
		else
			echo "warning: could not enable the fm-agent service"
		fi
	else
		echo "warning: systemd not found; run: $BIN_DIR/fm-agent serve --config \"$CONFIG\" under your init system"
	fi
	;;
darwin)
	SERVICE_DIR="${FM_AGENT_SERVICE_DIR:-/Library/LaunchDaemons}"
	PLIST="$SERVICE_DIR/dev.mfilemanager.fm-agent.plist"
	if command -v launchctl >/dev/null 2>&1 && [ -d "$SERVICE_DIR" ]; then
		cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
<key>Label</key>
<string>dev.mfilemanager.fm-agent</string>
<key>ProgramArguments</key>
<array>
<string>$BIN_DIR/fm-agent</string>
<string>serve</string>
<string>--config</string>
<string>$CONFIG</string>
</array>
<key>RunAtLoad</key>
<true/>
<key>KeepAlive</key>
<true/>
</dict>
</plist>
EOF
		launchctl bootout system "$PLIST" >/dev/null 2>&1 || true
		if [ -n "$TOKEN" ]; then
			if launchctl bootstrap system "$PLIST"; then
				echo "service dev.mfilemanager.fm-agent loaded and running"
			else
				echo "warning: service dev.mfilemanager.fm-agent did not load"
			fi
		else
			echo "service dev.mfilemanager.fm-agent installed; it starts once a token is set in $CONFIG"
		fi
	else
		echo "warning: launchctl not found; run: $BIN_DIR/fm-agent serve --config \"$CONFIG\" under your init system"
	fi
	;;
esac

cat <<EOF

next steps:
  1. optional: add a root to $CONFIG; mounted removable drives are served automatically, as rw
  2. run: $BIN_DIR/fm-agent doctor --config "$CONFIG"
  3. enter the port and token above in the app's Agent form

The service runs as root so it can read and write every configured root and drive.
EOF
