#!/usr/bin/env bash
#
# release-local.sh — GitHub macOS 러너를 못 받아 릴리스 빌드가 취소됐을 때, 같은 산출물을 이 Mac 에서 만들어 올린다.
#   (2026-12-08 v4.12.1: "not acquired by Runner … even after multiple attempts" — macOS arm64 용량 부족)
#
# 사용: scripts/release-local.sh <version>
#   1) 태그 v<version> 의 코드인지 확인(HEAD 가 그 태그여야 함 — 다른 코드로 빌드해 올리는 사고 방지)
#   2) build-release-assets.sh 로 CI 와 같은 산출물 생성
#   3) GitHub Release(없으면 생성)에 --clobber 업로드
# 이후 tap 갱신: scripts/update-tap.sh <version> <tap 경로>
set -euo pipefail

V="${1:?version}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

[[ "$(git describe --tags --exact-match HEAD 2>/dev/null)" == "v$V" ]] || { echo "[release-local] HEAD 가 v$V 태그가 아니다" >&2; exit 1; }
[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "[release-local] 커밋 안 된 변경이 있다" >&2; exit 1; }

./scripts/build-release-assets.sh "$V"
gh release view "v$V" >/dev/null 2>&1 || gh release create "v$V" --title "v$V" --generate-notes
gh release upload "v$V" --clobber dist/release-assets/*
echo "[release-local] v$V 업로드 완료"
