#!/usr/bin/env bash
#
# update-tap.sh — tap-template 을 단일 출처로 Homebrew tap(gmoon92/homebrew-spyglass)의
#   Formula/spyglass.rb(서버)·Casks/spyglass-app.rb(데스크톱 앱)를 다시 그린다. 릴리스마다 바뀌는 값은
#   version 과 sha256 4개뿐이고, 나머지(env·install·service·caveats …)는 전부 tap-template 에서 온다.
#
# 사용:
#   scripts/update-tap.sh <version> <tap 저장소 경로>   템플릿 → 값 채움 → 검증 → tap 에 덮어씀(커밋·푸시는 호출자)
#   scripts/update-tap.sh --check <tap 저장소 경로>     tap 이 템플릿과 version·sha256 말고 다른 곳이 다르면 exit 1
#   예) scripts/update-tap.sh 4.14.1 ../homebrew-spyglass
#
# 왜 템플릿을 통째로 쓰나: 예전엔 tap 파일에서 version·sha256 줄만 바꿨다. 4.14.0 에서 템플릿의 env 변경
#   (SPYGLASS_GRAPH_MODE 제거, SPYGLASS_HOOKS_ROOT 추가)이 tap 에 옮겨지지 않아 손으로 고쳤다.
#   → Formula·Cask 를 tap 에서 직접 고치지 말 것. tap-template 을 고치면 다음 릴리스 때 그대로 반영된다.
#
# 입력: 릴리스 자산의 .sha256 파일(release.yml build 잡이 올림)
#   spyglass-<v>-darwin-{arm64,x64}.tar.gz.sha256 / spyglass-app-<v>-{arm64,x64}.zip.sha256
#   UPDATE_TAP_SHA_DIR=<dir> 를 주면 내려받지 않고 그 디렉터리의 .sha256 을 쓴다(오프라인 검증용).
# 의존성: gh(UPDATE_TAP_SHA_DIR 없을 때), perl, awk, diff (macOS·Linux 공통)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
TPL="$ROOT/tap-template"
FILES=(Formula/spyglass.rb Casks/spyglass-app.rb)
REPO="gmoon92/claude-spyglass"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# 릴리스마다 바뀌는 값(version 줄, 64자리 sha256, 템플릿의 REPLACE_WITH_* 자리표시)을 지운 모양.
# 두 파일의 이 모양이 같으면 "템플릿과 같은 내용 + 값만 다름" 이다.
normalize() {
  perl -pe 's/^(  version )"[^"]*"/$1"<VERSION>"/; s/"(?:[0-9a-f]{64}|REPLACE_WITH_[A-Z0-9_]+)"/"<SHA256>"/g' "$1"
}

# tap 파일이 템플릿과 값 말고 다른 곳이 있으면 diff 를 보여 주고 1 을 돌려준다.
check_same_shape() {
  local tap="$1" rc=0 f
  for f in "${FILES[@]}"; do
    [[ -f "$tap/$f" ]] || { echo "[update-tap] $tap/$f 가 없다" >&2; rc=1; continue; }
    if ! diff -u --label "tap-template/$f" --label "tap/$f" <(normalize "$TPL/$f") <(normalize "$tap/$f") >&2; then
      echo "[update-tap] $f 가 tap-template 과 다르다(version·sha256 외). tap 을 직접 고쳤다면 그 변경을 tap-template 으로 옮길 것" >&2
      rc=1
    fi
  done
  return "$rc"
}

if [[ "${1:-}" == "--check" ]]; then
  check_same_shape "${2:?tap 저장소 경로}"
  echo "[update-tap] tap 이 tap-template 과 같다(version·sha256 제외)"
  exit 0
fi

V="${1:?version (예: 4.14.1)}"
TAP="${2:?tap 저장소 경로}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?$ ]] || { echo "[update-tap] 버전 형식이 아니다: $V" >&2; exit 1; }
[[ -d "$TAP" ]] || { echo "[update-tap] tap 경로가 없다: $TAP" >&2; exit 1; }

# 초안으로 남은 옛 버전을 나중에 공개하면 tap 이 옛 버전으로 돌아간다.
TAP_V="$(sed -nE 's/^  version "([^"]+)".*/\1/p' "$TAP/Formula/spyglass.rb" | head -1)"
[[ -n "$TAP_V" ]] || { echo "[update-tap] tap 의 지금 버전을 읽지 못했다: $TAP/Formula/spyglass.rb" >&2; exit 1; }
# sort -V 는 ~ 를 가장 앞에 둔다 — 5.6.0-rc.1 을 5.6.0 보다 옛 버전으로 본다. 변수로 넣어야 bash 3.2 에서도 ~ 하나로 바뀐다.
pre='~'
newest="$(printf '%s\n' "${TAP_V/-/$pre}" "${V/-/$pre}" | sort -V | tail -1)"
[[ "$newest" == "${V/-/$pre}" ]] || { echo "[update-tap] tap 이 이미 더 새 버전($TAP_V)이다 — $V 로 되돌리지 않는다" >&2; exit 1; }

SHA_DIR="${UPDATE_TAP_SHA_DIR:-}"
if [[ -z "$SHA_DIR" ]]; then
  SHA_DIR="$TMP/sha"
  # 다운로드가 끊기는 일이 있다(4.15.0 실측: connection reset by peer) — 3번까지 다시 받는다.
  for try in 1 2 3; do
    if gh release download "v$V" --repo "$REPO" --dir "$SHA_DIR" --pattern '*.sha256' --clobber; then break; fi
    (( try < 3 )) || { echo "[update-tap] v$V 의 .sha256 을 3번 시도했지만 받지 못했다" >&2; exit 1; }
    echo "[update-tap] 다운로드 실패 — $((try * 5))초 뒤 다시(${try}/3)" >&2
    sleep $((try * 5))
  done
fi
sum() {
  local s; s="$(cut -d' ' -f1 "$SHA_DIR/$1")"
  [[ "$s" =~ ^[0-9a-f]{64}$ ]] || { echo "[update-tap] $1 의 sha256 이 이상하다: '$s'" >&2; exit 1; }
  printf '%s' "$s"
}

SRV_ARM="$(sum "spyglass-$V-darwin-arm64.tar.gz.sha256")"
SRV_X64="$(sum "spyglass-$V-darwin-x64.tar.gz.sha256")"
APP_ARM="$(sum "spyglass-app-$V-arm64.zip.sha256")"
APP_X64="$(sum "spyglass-app-$V-x64.zip.sha256")"

# 다시 올리다 끊긴 초안에는 새 .sha256 과 옛 산출물이 섞일 수 있다. 그대로 tap 에 적으면 brew 설치가 깨진다.
if [[ -z "${UPDATE_TAP_SHA_DIR:-}" ]]; then
  DIGESTS="$(gh release view "v$V" --repo "$REPO" --json assets --jq '.assets[] | select(.state == "uploaded") | .name + " " + (.digest // "")')"
  for f in spyglass-"$V"-darwin-{arm64,x64}.tar.gz spyglass-app-"$V"-{arm64,x64}.{zip,dmg}; do
    want="$(sum "$f.sha256")"
    grep -qxF -- "$f sha256:$want" <<<"$DIGESTS" || { echo "[update-tap] 릴리스의 $f 이 없거나 .sha256 과 다르다 — 다시 빌드해 올려야 한다" >&2; exit 1; }
  done
fi

OUT="$TMP/out"
mkdir -p "$OUT/Formula" "$OUT/Casks"
F="$OUT/Formula/spyglass.rb"
C="$OUT/Casks/spyglass-app.rb"
cp "$TPL/Formula/spyglass.rb" "$F"
cp "$TPL/Casks/spyglass-app.rb" "$C"

# Formula: version 1줄 + arch 블록마다 sha256 1줄(arm → intel 순서).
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

# 검증 — 하나라도 어긋나면 tap 에 쓰지 않는다.
#   1) 치환이 version·sha256 말고 다른 곳을 건드리지 않았다(템플릿과 같은 모양)
#   2) 자리표시가 남지 않았고, 값이 정확히 들어갔다
check_same_shape "$OUT"
! grep -n 'REPLACE_WITH_' "$F" "$C" >&2 || { echo "[update-tap] 자리표시가 남았다" >&2; exit 1; }
expect() { # <파일> <고정 문자열> <기대 횟수>
  local n; n="$(grep -cF -- "$2" "$1" || true)"
  [[ "$n" == "$3" ]] || { echo "[update-tap] $(basename "$1"): '$2' 가 ${n}번(기대 $3번)" >&2; exit 1; }
}
expect "$F" "  version \"$V\"" 1
expect "$F" "sha256 \"$SRV_ARM\"" 1
expect "$F" "sha256 \"$SRV_X64\"" 1
expect "$C" "  version \"$V\"" 1
expect "$C" "\"$APP_ARM\"" 1
expect "$C" "\"$APP_X64\"" 1

mkdir -p "$TAP/Formula" "$TAP/Casks"
cp "$F" "$TAP/Formula/spyglass.rb"
cp "$C" "$TAP/Casks/spyglass-app.rb"
echo "[update-tap] $V — formula arm64=$SRV_ARM x64=$SRV_X64 / cask arm64=$APP_ARM x64=$APP_X64 (tap-template 기준)"
