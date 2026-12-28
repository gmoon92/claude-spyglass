#!/usr/bin/env bash
#
# build-dmg.sh — 이미 만든 앱으로 dmg 하나를 만든다. 디스크 이미지를 떼지 못해 멈추면(Resource busy) 두 번까지 다시 한다.
#
# 왜: 러너에서 가끔 나는 실패인데, 5.3.6 때 이것 하나로 빌드 전체를 처음부터 다시 돌렸다. 다른 실패는 다시 해도 같으므로 바로 멈춘다.
#
# 사용: scripts/build-dmg.sh <version> <arm64|x64>
# 호출: scripts/build-release-assets.sh
set -euo pipefail

V="${1:?version}"
ARCH="${2:?arm64 또는 x64}"
RETRIES=2
WAIT_SECONDS=10

cd "$(dirname "$0")/../packages/desktop"
DIST=../../dist/desktop
case "$ARCH" in
  arm64) APP="$DIST/mac-arm64/Claude Spyglass.app" ;;
  x64)   APP="$DIST/mac/Claude Spyglass.app" ;;
  *) echo "[dmg] 모르는 구조: $ARCH" >&2; exit 1 ;;
esac
DMG="$DIST/spyglass-app-$V-$ARCH.dmg"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

for (( retry = 0; ; retry++ )); do
  rm -f "$DMG" "$DMG.blockmap" # 만들다 만 파일
  if ../../node_modules/.bin/electron-builder --mac dmg "--$ARCH" --prepackaged "$APP" --publish never --config electron-builder.yml 2>&1 | tee "$LOG"; then
    exit 0
  fi
  if ! grep -q "Resource busy" "$LOG"; then
    echo "[dmg] $ARCH 실패" >&2
    exit 1
  fi
  if (( retry == RETRIES )); then
    echo "[dmg] $ARCH 실패 — 두 번 다시 해도 디스크 이미지를 떼지 못했다" >&2
    exit 1
  fi
  echo "[dmg] $ARCH 디스크 이미지를 떼지 못했다 — ${WAIT_SECONDS}초 뒤 다시 한다($((retry + 1))/$RETRIES)" >&2
  sleep "$WAIT_SECONDS"
done
