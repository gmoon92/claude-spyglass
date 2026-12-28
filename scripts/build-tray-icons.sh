#!/usr/bin/env bash
# build-tray-icons.sh — 메뉴 막대 아이콘 SVG 원본 → macOS 템플릿 PNG(16px·32px @2x). 끝에서 앱 아이콘 icns 도 다시 만든다.
#
# 원본: packages/desktop/src/assets/tray/<모양>.svg — 앱 아이콘·파비콘과 같은 흑백 조준 렌즈를 16px 에 맞춘 것(검정 선 + 투명 배경).
#   normal 두 원 + 네 눈금, pending 끝이 열린 원, warning 느낌표, offline 끊긴 원 + 빗금. 모양을 바꾸면 SVG 를 고치고 이 스크립트를 다시 돌린다.
# 산출: 같은 폴더의 tray-<모양>Template.png(16px)·tray-<모양>Template@2x.png(32px).
#   파일 이름이 Template 로 끝나야 macOS 가 템플릿 이미지로 보고 메뉴 막대의 밝기·강조에 맞춰 색을 바꾼다
#   (Electron nativeImage — "Template Image" 규칙). @2x 는 Electron 이 Retina 화면에서 같은 이름으로 골라 쓴다.
# 색 점(기획자 대장 결정 2026-12-11): 주의·끊김은 같은 모양 + 오른쪽 위 5px 색 점. 점 둘레 1px 는 비운다(시안 menubar.css
#   .mb-indicator — box-shadow 로 막대 색 고리). 색 이미지는 템플릿이 아니라 macOS 가 색을 바꿔 주지 않으므로 두 벌을 만든다:
#   tray-<모양>-light.png(밝은 막대 — 진한 선 + 진한 점 #ae7700·#bf303c),
#   tray-<모양>-dark.png(어두운 막대 — 흰 선 + 밝은 점 #e8b94e·#fa7882). 선 불투명도 0.85 는 템플릿이 그려지는 농도에 맞춘 추정값.
# 도구: macOS 기본 sips(SVG 를 PNG 로 렌더, mask 지원 확인). 다른 변환기를 깔지 않는다.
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

# 색 점 두 벌 — 원본 SVG 의 안쪽 그림을 mask(점 둘레 비움)로 감싸고 선 색을 막대 밝기에 맞춘다.
dot_svg() { # <모양> <선 색> <점 색> <크기>
  local inner
  inner="$(sed -e 's#<svg[^>]*>##' -e 's#</svg>##' "$DIR/$1.svg" | sed -e "s/#000/$2/g")"
  printf '%s' "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"$4\" height=\"$4\" viewBox=\"0 0 16 16\">"
  printf '%s' "<defs><mask id=\"m\"><rect width=\"16\" height=\"16\" fill=\"#fff\"/><circle cx=\"13.5\" cy=\"3.5\" r=\"3.5\" fill=\"#000\"/></mask></defs>"
  printf '%s' "<g mask=\"url(#m)\" fill=\"none\" stroke=\"$2\" stroke-opacity=\".85\" stroke-width=\"1.4\" stroke-linecap=\"round\">$inner</g>"
  printf '%s' "<circle cx=\"13.5\" cy=\"3.5\" r=\"2.5\" fill=\"$3\"/></svg>"
}
for spec in "warning light #000 #ae7700" "warning dark #fff #e8b94e" "offline light #000 #bf303c" "offline dark #fff #fa7882"; do
  read -r shape look ink dot <<<"$spec"
  dot_svg "$shape" "$ink" "$dot" 16 > "$TMP/$shape-$look.svg"
  dot_svg "$shape" "$ink" "$dot" 32 > "$TMP/$shape-$look@2x.svg"
  sips -s format png "$TMP/$shape-$look.svg" --out "$DIR/tray-$shape-$look.png" >/dev/null
  sips -s format png "$TMP/$shape-$look@2x.svg" --out "$DIR/tray-$shape-$look@2x.png" >/dev/null
done
ls -1 "$DIR"/*.png

# 앱 아이콘 — build/icon.icns. 16x16 한 장만 icon-16.svg, 나머지(16@2x 부터)는 icon.png 를 줄인 것.
#   icon-16.svg 는 16px 로 바로 그린다. 크게 그려 줄이면 두 원 사이가 다시 흐려진다.
APP="$ROOT/packages/desktop/build"
SET="$TMP/icon.iconset"
mkdir "$SET"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$APP/icon.png" --out "$SET/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$APP/icon.png" --out "$SET/icon_${size}x${size}@2x.png" >/dev/null
done
sips -s format png "$APP/icon-16.svg" --out "$SET/icon_16x16.png" >/dev/null
iconutil -c icns "$SET" -o "$APP/icon.icns"
echo "$APP/icon.icns"
