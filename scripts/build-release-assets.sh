#!/usr/bin/env bash
#
# build-release-assets.sh — 한 버전의 릴리스 산출물을 **전부** 만든다 (CI 와 로컬 대체 빌드가 같은 절차를 쓰는 단일 진입점).
#
# 산출 (<out>/, 기본 dist/release-assets):
#   spyglass-<v>-darwin-{arm64,x64}.tar.gz(+.sha256)   서버 CLI — Homebrew formula / 직접 설치
#   spyglass-app-<v>-{arm64,x64}.{zip,dmg}(+.sha256)   데스크톱 앱 — Homebrew cask(zip) / 직접 설치(dmg)
#
# 사용: scripts/build-release-assets.sh <version> [out-dir]
#   version 은 루트 package.json 버전과 같아야 한다(다르면 중단 — 버전 기준은 package.json 하나).
#
# 호출: .github/workflows/release.yml(build·build-intel 잡) / scripts/release-local.sh(러너를 둘 다 못 받을 때 로컬에서)
# 의존성: bun, codesign(ad-hoc), electron-builder(워크스페이스 devDependency), shasum
set -euo pipefail

V="${1:?version (예: 4.12.2)}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${2:-$ROOT/dist/release-assets}"
cd "$ROOT"

PKG_V="$(bun -e "console.log(require('./package.json').version)")"
[[ "$V" == "$PKG_V" ]] || { echo "[assets] 버전 불일치: 요청 $V / package.json $PKG_V" >&2; exit 1; }
DESK_V="$(bun -e "console.log(require('./packages/desktop/package.json').version)")"
[[ "$V" == "$DESK_V" ]] || { echo "[assets] packages/desktop/package.json 버전($DESK_V)이 $V 와 다르다 — scripts/bump-version.sh 로 올릴 것" >&2; exit 1; }

bun test scripts/structure

rm -rf "$OUT" dist/release dist/desktop
mkdir -p "$OUT"

# 1) 서버 CLI tarball (bun 교차 컴파일 + ad-hoc 서명)
for arch in arm64 x64; do
  ./scripts/build-release-tarball.sh --version "$V" --os darwin --arch "$arch" --out-dir dist/release
done
cp dist/release/spyglass-"$V"-darwin-*.tar.gz dist/release/spyglass-"$V"-darwin-*.tar.gz.sha256 "$OUT"/

# 2) 데스크톱 앱 (두 arch, zip + dmg, ad-hoc 서명)
(
  cd packages/desktop
  bun run build:web
  bun run build:server-bins
  ../../node_modules/.bin/electron-builder --mac zip --arm64 --x64 --publish never --config electron-builder.yml
)
for arch in arm64 x64; do
  ./scripts/build-dmg.sh "$V" "$arch"
done
for f in dist/desktop/spyglass-app-"$V"-*.zip dist/desktop/spyglass-app-"$V"-*.dmg; do
  cp "$f" "$OUT"/
  (cd "$OUT" && shasum -a 256 "$(basename "$f")" > "$(basename "$f").sha256")
done

# 3) 만든 서버를 켜 본다 — 실패하면 여기서 멈춰 업로드하지 않는다
bun scripts/smoke-release.ts "$V"

echo "[assets] $V →"; ls -1 "$OUT"
