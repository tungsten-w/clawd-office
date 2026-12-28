#!/usr/bin/env sh
# Offline speech recognition for the dialogue page (web server only, x86-64):
# sherpa-onnx, a small French model that writes while you speak (70 MB) and
# Cohere Transcribe 2.0 Nano (14 languages, 950 MB), which corrects each sentence.
# Needs a C compiler for voice-live.c.
set -eu
DIR=${1:-$HOME/.local/share/clawd-office/voice}
BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download
LIVE=sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06
MODEL=sherpa-onnx-cohere-transcribe-2.0-nano-int8
[ "$(uname -m)" = x86_64 ] || { echo "x86-64 only" >&2; exit 1; }
command -v cc >/dev/null || { echo "a C compiler is needed (package gcc)" >&2; exit 1; }
SRC=$(dirname "$0")/voice-live.c
mkdir -p "$DIR"
TMP=$(mktemp -d "$DIR/tmp.XXXXXX"); # not /tmp: it is often in memory
trap 'rm -rf "$TMP"' EXIT
# v2.0.4 cannot run this corrector yet. The nightly changes, so it has no fixed
# checksum here: go back to a numbered release, with its own, from the next one.
curl -fL -o "$TMP/engine.tar.bz2" "$BASE/nightly/sherpa-onnx-nightly-linux-x64-shared.tar.bz2"
curl -fL -o "$TMP/live.tar.bz2" "$BASE/asr-models/$LIVE.tar.bz2"
curl -fL -o "$TMP/model.tar.bz2" "$BASE/asr-models/$MODEL.tar.bz2"
sha256sum -c <<EOF
e6ffd3dc43725cd6c8137b05c739f15607d0df946b9b90eb141e10059efca024  $TMP/live.tar.bz2
9ebcb7a6e2717f685111d515e39e872bc54e9c2bd45c2b16a52e8b619b9cafb3  $TMP/model.tar.bz2
EOF
mkdir "$TMP/e" "$TMP/l" "$TMP/m"
tar xjf "$TMP/engine.tar.bz2" -C "$TMP/e" --strip-components=1
tar xjf "$TMP/live.tar.bz2" -C "$TMP/l" --strip-components=1
tar xjf "$TMP/model.tar.bz2" -C "$TMP/m" --strip-components=1
mkdir -p "$DIR/bin" "$DIR/lib" "$DIR/live" "$DIR/corrector"
cp --remove-destination "$TMP/e/lib/libonnxruntime.so" "$TMP/e/lib/libsherpa-onnx-c-api.so" "$DIR/lib/"
cc -O2 -I"$TMP/e/include" "$SRC" -o "$DIR/bin/voice-live" -L"$DIR/lib" -lsherpa-onnx-c-api -lpthread -Wl,-rpath,"\$ORIGIN/../lib"
cp "$TMP/l/"*.onnx "$TMP/l/tokens.txt" "$DIR/live/"
cp "$TMP/m/"*.onnx "$TMP/m/tokens.txt" "$TMP/m/README.md" "$DIR/corrector/"
echo "ok: $DIR"
