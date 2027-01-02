#!/usr/bin/env bash
# build-icons.sh — 앱과 메뉴 막대와 브라우저 탭의 그림을 packages/desktop/brand 의 SVG 에서 모두 다시 만든다.
#
# 그림을 바꾸려면 brand 의 SVG 만 갈아 끼우고 이 스크립트를 돌린 뒤 바뀐 파일을 함께 커밋한다.
#   app-icon.svg(1024), app-icon-32.svg, app-icon-16.svg → build/icon.icns(앱, Dock, About, 설치 창)
#   favicon.svg → web/favicon.svg(브라우저 탭. 여백 없이 꽉 차게 따로 그렸고 밝은 탭과 어두운 탭에서 바탕이 다르다)
#   tray-<모양>.svg → src/assets/tray/tray-<모양>Template(@2x).png
#   SVG 모두 → docs/design/brand (문서가 보이는 사본)
# 32 와 16 은 따로 그린 것이다. 1024 를 줄이면 선 사이가 메워진다.
# SVG 에 filter 를 쓰지 않는다. sips 가 그리지 않아 그 자리가 사라진다. <svg> 에 width 와 height 도 적지 않는다.
# 메뉴 막대 그림은 검정 한 가지 색이다. 이름이 Template 로 끝나야 macOS 가 막대의 밝기에 맞춰 색을 바꾼다.
#
# 호출: bash scripts/build-icons.sh   (macOS 의 sips 와 iconutil 만 쓴다)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
DESKTOP="$ROOT/packages/desktop"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# 그림 하나를 한 변 $2 픽셀로 그린다. 크기를 SVG 에 적어야 그린 뒤 늘리지 않고 처음부터 그 크기로 그린다.
draw() {
  sed "s/<svg /<svg width=\"$2\" height=\"$2\" /" "$DESKTOP/brand/$1.svg" > "$TMP/one.svg"
  sips -s format png "$TMP/one.svg" --out "$3" >/dev/null
}

for shape in ok wait near; do
  draw "tray-$shape" 18 "$DESKTOP/src/assets/tray/tray-${shape}Template.png"
  draw "tray-$shape" 36 "$DESKTOP/src/assets/tray/tray-${shape}Template@2x.png"
done

SET="$TMP/icon.iconset"
mkdir "$SET"
draw app-icon-16 16 "$SET/icon_16x16.png"
draw app-icon-32 32 "$SET/icon_16x16@2x.png"
draw app-icon-32 32 "$SET/icon_32x32.png"
draw app-icon 64 "$SET/icon_32x32@2x.png"
for size in 128 256 512; do
  draw app-icon "$size" "$SET/icon_${size}x${size}.png"
  draw app-icon $((size * 2)) "$SET/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$SET" -o "$DESKTOP/build/icon.icns"

cp "$DESKTOP/brand/favicon.svg" "$ROOT/packages/web/favicon.svg"
cp "$DESKTOP"/brand/*.svg "$ROOT/docs/design/brand/"
