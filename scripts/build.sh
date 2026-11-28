#!/usr/bin/env sh
# Cross-compile static clawd-office binaries into dist/.
set -eu
cd "$(dirname "$0")/.."
VERSION=${VERSION:-$(git describe --tags --always --dirty 2>/dev/null || echo dev)}
mkdir -p dist
for arch in amd64 arm64; do
	out="dist/clawd-office-linux-$arch"
	CGO_ENABLED=0 GOOS=linux GOARCH=$arch \
		go build -trimpath -ldflags "-s -w -X main.version=$VERSION" -o "$out" ./cmd/clawd-office
	echo "$out"
done
