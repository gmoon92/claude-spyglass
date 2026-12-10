#!/usr/bin/env bash
# build-tray-icons.sh — 메뉴 막대 아이콘 SVG 원본 → macOS 템플릿 PNG(16px·32px @2x).
#
# 원본: packages/desktop/src/assets/tray/<모양>.svg — 사용자가 컨펌한 메뉴 막대 시안의 스프라이트(tray-pending·offline·
#   warning·normal)를 검정 선 + 투명 배경으로 옮긴 것. 모양을 바꾸면 SVG 를 고치고 이 스크립트를 다시 돌린다.
# 산출: 같은 폴더의 tray-<모양>Template.png(16px)·tray-<모양>Template@2x.png(32px).
#   파일 이름이 Template 로 끝나야 macOS 가 템플릿 이미지로 보고 메뉴 막대의 밝기·강조에 맞춰 색을 바꾼다
#   (Electron nativeImage — "Template Image" 규칙). @2x 는 Electron 이 Retina 화면에서 같은 이름으로 골라 쓴다.
# 도구: macOS 기본 sips(SVG 를 PNG 로 렌더). 다른 변환기를 깔지 않는다.
#
# 호출: bash scripts/build-tray-icons.sh   (저장소 루트 어디서든)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
DIR="$ROOT/packages/desktop/src/assets/tray"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for shape in pending offline warning normal; do
  src="$DIR/$shape.svg"
  sips -s format png "$src" --out "$DIR/tray-${shape}Template.png" >/dev/null
  sed -e 's/width="16" height="16"/width="32" height="32"/' "$src" > "$TMP/$shape@2x.svg"
  sips -s format png "$TMP/$shape@2x.svg" --out "$DIR/tray-${shape}Template@2x.png" >/dev/null
done
ls -1 "$DIR"/*.png
