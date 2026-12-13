#!/usr/bin/env sh
# Cross-compiles fm-agent for every supported target into agent/dist/.
# CGO_ENABLED=0 keeps the binaries static; PAM is reached at runtime via purego.
set -eu

cd "$(dirname "$0")/.."

VERSION="${VERSION:-$(git describe --tags --always --dirty 2>/dev/null || echo dev)}"
GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
BUILD_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
LDFLAGS="-s -w -X main.version=$VERSION -X main.gitSHA=$GIT_SHA -X main.buildDate=$BUILD_DATE"
OUT_DIR="dist"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

# build <goos> <goarch> <goarm> <output name>
build() {
	echo "building $4"
	CGO_ENABLED=0 GOOS="$1" GOARCH="$2" GOARM="$3" \
		go build -trimpath -ldflags "$LDFLAGS" -o "$OUT_DIR/$4" ./cmd/fm-agent
}

build linux amd64 "" fm-agent-linux-amd64
build linux arm64 "" fm-agent-linux-arm64
build linux arm 7 fm-agent-linux-armv7
build darwin arm64 "" fm-agent-darwin-arm64
build darwin amd64 "" fm-agent-darwin-amd64
build windows amd64 "" fm-agent-windows-amd64.exe

echo "done: $(ls "$OUT_DIR" | wc -l) binaries in agent/$OUT_DIR"
