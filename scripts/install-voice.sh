#!/usr/bin/env sh
# Offline speech recognition for the dialogue page (web server only, x86-64):
# sherpa-onnx and the Parakeet TDT 0.6B v3 model (25 languages, 670 MB).
set -eu
DIR=${1:-$HOME/.local/share/clawd-office/voice}
BASE=https://github.com/k2-fsa/sherpa-onnx/releases/download
MODEL=sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8
[ "$(uname -m)" = x86_64 ] || { echo "x86-64 only" >&2; exit 1; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
curl -fL -o "$TMP/engine.tar.bz2" "$BASE/v2.0.4/sherpa-onnx-v2.0.4-linux-x64-shared.tar.bz2"
curl -fL -o "$TMP/model.tar.bz2" "$BASE/asr-models/$MODEL.tar.bz2"
sha256sum -c <<EOF
941e4d2617bd6cc7a57c0b5db13d1066cecaf1972c500e885bbfd754d441f4d0  $TMP/engine.tar.bz2
45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d  $TMP/model.tar.bz2
EOF
mkdir "$TMP/e" "$TMP/m"
tar xjf "$TMP/engine.tar.bz2" -C "$TMP/e" --strip-components=1
tar xjf "$TMP/model.tar.bz2" -C "$TMP/m" --strip-components=1
mkdir -p "$DIR/bin" "$DIR/lib" "$DIR/model"
cp "$TMP/e/bin/sherpa-onnx-offline" "$DIR/bin/"
cp "$TMP/e/lib/libonnxruntime.so" "$DIR/lib/"
cp "$TMP/m/"*.onnx "$TMP/m/encoder.int8.weights" "$TMP/m/ort.config" "$TMP/m/tokens.txt" "$TMP/m/README.md" "$DIR/model/"
echo "ok: $DIR"
