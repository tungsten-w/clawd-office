#!/usr/bin/env sh
# Offline speech recognition for the dialogue page (web server only, x86-64):
# sherpa-onnx, a small French model that writes while you speak (70 MB) and
# Parakeet TDT 0.6B v3 (25 languages, 670 MB), which corrects each sentence.
# Needs a C compiler for voice-live.c.
set -eu
DIR=${1:-$HOME/.local/share/clawd-office/voice}
BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download
LIVE=sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06
MODEL=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
[ "$(uname -m)" = x86_64 ] || { echo "x86-64 only" >&2; exit 1; }
command -v cc >/dev/null || { echo "a C compiler is needed (package gcc)" >&2; exit 1; }
SRC=$(dirname "$0")/voice-live.c
mkdir -p "$DIR"
TMP=$(mktemp -d "$DIR/tmp.XXXXXX"); # not /tmp: it is often in memory
trap 'rm -rf "$TMP"' EXIT
curl -fL -o "$TMP/engine.tar.bz2" "$BASE/v2.0.4/sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2"
curl -fL -o "$TMP/live.tar.bz2" "$BASE/asr-models/$LIVE.tar.bz2"
curl -fL -o "$TMP/model.tar.bz2" "$BASE/asr-models/$MODEL.tar.bz2"
sha256sum -c <<EOF
941e4d2617bd6cc7a57c0b5db13d1066cecaf1972c500e885bbfd754d441f4d0  $TMP/engine.tar.bz2
e6ffd3dc43725cd6c8137b05c739f15607d0df946b9b90eb141e10059efca024  $TMP/live.tar.bz2
45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d  $TMP/model.tar.bz2
EOF
mkdir "$TMP/e" "$TMP/l" "$TMP/m"
tar xjf "$TMP/engine.tar.bz2" -C "$TMP/e" --strip-components=1
tar xjf "$TMP/live.tar.bz2" -C "$TMP/l" --strip-components=1
tar xjf "$TMP/model.tar.bz2" -C "$TMP/m" --strip-components=1
mkdir -p "$DIR/bin" "$DIR/lib" "$DIR/live" "$DIR/model"
cp "$TMP/e/lib/libonnxruntime.so" "$TMP/e/lib/libsherpa-onnx-c-api.so" "$DIR/lib/"
cc -O2 -I"$TMP/e/include" "$SRC" -o "$DIR/bin/voice-live" -L"$DIR/lib" -lsherpa-onnx-c-api -lpthread -Wl,-rpath,"\$ORIGIN/../lib"
cp "$TMP/l/"*.onnx "$TMP/l/tokens.txt" "$DIR/live/"
cp "$TMP/m/"*.onnx "$TMP/m/encoder.int8.weights" "$TMP/m/ort.config" "$TMP/m/tokens.txt" "$TMP/m/README.md" "$DIR/model/"
echo "ok: $DIR"
