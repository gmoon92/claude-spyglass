#!/usr/bin/env bash
#
# bump-version.sh — 배포 버전을 올린다. 버전 기준은 루트 package.json 하나이고,
#   앱 버전으로 쓰이는 packages/desktop/package.json 을 같은 값으로 맞춘다(다르면 릴리스 빌드가 중단된다).
#
# 사용: scripts/bump-version.sh <X.Y.Z>
#   파일만 고친다. 커밋 `chore(release): 버전 X.Y.Z` 을 main 에 푸시하면 auto-release 워크플로가
#   태그 vX.Y.Z → 릴리스 빌드 → tap 갱신을 이어서 한다.
set -euo pipefail

V="${1:?X.Y.Z}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "형식: X.Y.Z" >&2; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for f in "$ROOT/package.json" "$ROOT/packages/desktop/package.json"; do
  # 첫 "version" 한 곳만 바꾼다(포맷 유지). perl 은 macOS·Linux 에서 같은 문법으로 동작한다.
  V="$V" perl -0pi -e 's/"version":\s*"[^"]+"/"version": "$ENV{V}"/' "$f"
  echo "$f → $(grep -m1 '"version"' "$f" | tr -d ' ,')"
done
