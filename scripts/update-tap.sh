#!/usr/bin/env bash
#
# update-tap.sh — GitHub Release 의 sha256 으로 Homebrew tap(gmoon92/homebrew-spyglass)의
#   Formula/spyglass.rb(서버) 와 Casks/spyglass-app.rb(데스크톱 앱) 버전·체크섬을 갱신한다.
#
# 사용: scripts/update-tap.sh <version> <tap 저장소 경로>
#   예) scripts/update-tap.sh 4.12.1 ../homebrew-spyglass
#   갱신만 한다 — 커밋·푸시는 호출자가 한다.
#
# 입력: 릴리스 자산의 .sha256 파일(release.yml build·desktop 잡이 올림)
#   spyglass-<v>-darwin-{arm64,x64}.tar.gz.sha256 / spyglass-app-<v>-{arm64,x64}.zip.sha256
# 의존성: gh, perl, awk (macOS·Linux 공통)
set -euo pipefail

V="${1:?version (예: 4.12.1)}"
TAP="${2:?tap 저장소 경로}"
REPO="gmoon92/claude-spyglass"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

gh release download "v$V" --repo "$REPO" --dir "$TMP" --pattern '*.sha256'
sum() { cut -d' ' -f1 "$TMP/$1"; }

SRV_ARM="$(sum "spyglass-$V-darwin-arm64.tar.gz.sha256")"
SRV_X64="$(sum "spyglass-$V-darwin-x64.tar.gz.sha256")"
APP_ARM="$(sum "spyglass-app-$V-arm64.zip.sha256")"
APP_X64="$(sum "spyglass-app-$V-x64.zip.sha256")"

F="$TAP/Formula/spyglass.rb"
C="$TAP/Casks/spyglass-app.rb"

# Formula: version 1줄 + arch 블록마다 sha256 1줄(arm → intel 순서).
# perl -pi: macOS·Linux(CI) 공통 in-place 치환.
V="$V" perl -pi -e 's/^  version "[^"]+"/  version "$ENV{V}"/' "$F"
awk -v a="$SRV_ARM" -v x="$SRV_X64" '
  /on_arm do/   { blk = "arm" } /on_intel do/ { blk = "intel" }
  /^ *sha256 "/ { sub(/sha256 "[^"]*"/, "sha256 \"" (blk == "arm" ? a : x) "\"") }
  { print }' "$F" > "$TMP/f" && cat "$TMP/f" > "$F"

# Cask: version + sha256 arm:/intel:
V="$V" A="$APP_ARM" X="$APP_X64" perl -pi -e '
  s/^  version "[^"]+"/  version "$ENV{V}"/;
  s/(sha256 arm: +)"[^"]*"/$1"$ENV{A}"/;
  s/^( +intel: +)"[^"]*"/$1"$ENV{X}"/;' "$C"

echo "[update-tap] $V — formula arm64=$SRV_ARM x64=$SRV_X64 / cask arm64=$APP_ARM x64=$APP_X64"
