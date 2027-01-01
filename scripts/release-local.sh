#!/usr/bin/env bash
#
# release-local.sh — CI(release.yml)가 macOS 러너를 arm64·Intel 둘 다 못 받았을 때, 같은 산출물을 이 Mac 에서 만들어 올린다.
#   (2026-12-08 v4.12.1~4.14.1: macOS arm64 호스티드 러너 용량 부족 — release.yml 머리 주석)
#
# 사용: scripts/release-local.sh <version> [--tap <tap 저장소 경로>] [--no-upload]
#   --tap <경로>   업로드 뒤 scripts/update-tap.sh 로 tap 을 그리고 커밋·푸시까지 한 번에 한다(빌드·업로드·tap 을 끊지 않기 위해).
#                  상대 경로는 **실행한 위치** 기준이다. 빌드 전에 경로·git 저장소·origin·깨끗한 상태를 확인하고, 아니면 멈춘다.
#   --no-upload    빌드만 하고 산출물 위치를 알려 준다(GitHub 에 아무것도 쓰지 않음 — 빌드 확인용). --tap 과 함께 쓸 수 없다.
#   어느 체크아웃에서 실행해도 된다 — 빌드는 아래 임시 워크트리에서 한다.
#
# 순서:
#   0) 사전 확인(하나라도 걸리면 아무것도 하지 않고 멈춘다)
#      - 태그 v<version> 이 있다(없으면 origin 에서 가져온다)
#      - 이 Mac 에서 다른 릴리스 빌드가 돌고 있지 않다(build-release-assets·electron-builder 프로세스)
#      - CI 릴리스 run(auto-release·release·release-fallback)이 대기·실행 중이 아니다 → 있으면 먼저 그 run 을 취소하라고 안내
#        (둘 다 올리면 나중 업로드가 sha 를 바꿔 tap 과 어긋난다)
#      - tap 이 아직 이 버전을 가리키지 않는다 → 이미 가리키면 재업로드 거부(빌드는 재현되지 않아 sha 가 바뀌고 brew 설치가 깨진다)
#   1) 태그를 detach 로 체크아웃한 임시 워크트리를 만들고 bun install --frozen-lockfile
#      — 공유 체크아웃에서 빌드하면 다른 세션의 미커밋 변경이 electron-builder 산출물에 섞인다(실제로 일어남)
#   2) build-release-assets.sh 로 CI 와 같은 산출물 생성
#   3) GitHub Release(없으면 draft 로 생성)에 --clobber 업로드
#   4) (--tap) 태그 코드의 release-gate.sh 로 시험 통과 확인(도는 중이면 45분까지 기다린다)
#      → update-tap.sh 로 tap 갱신 → 커밋 → 푸시 → 릴리스 공개(draft 해제)
#      시험이 통과하지 않았거나 --tap 이 없으면 draft 로 남기고, 이어서 공개하는 명령을 알려 준다(docs/releases/README.md).
#   공개를 tap 뒤로 미루는 이유는 release.yml 머리 주석 "공개 순서" — 공개된 최신 릴리스가 곧 업데이트 알림이다.
#   임시 워크트리는 성공·실패와 상관없이 지운다(--no-upload 면 산출물을 보도록 남긴다). 종료 코드는 그대로 남긴다 —
#   tap 단계가 실패하면 업로드는 끝났어도 0 이 아닌 값으로 끝난다(4.15.0 실측: tap 경로를 못 찾았는데 0 으로 끝남).
set -euo pipefail

V=""; TAP=""; UPLOAD=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --tap)       TAP="${2:?--tap <경로>}"; shift 2 ;;
    --no-upload) UPLOAD=0; shift ;;
    -h|--help)   sed -n '2,28p' "$0"; exit 0 ;;
    -*)          echo "[release-local] 모르는 옵션: $1" >&2; exit 1 ;;
    *)           [[ -z "$V" ]] || { echo "[release-local] 버전은 하나만" >&2; exit 1; }; V="$1"; shift ;;
  esac
done
[[ -n "$V" ]] || { echo "사용: scripts/release-local.sh <version> [--tap <tap 경로>] [--no-upload]" >&2; exit 1; }
V="${V#v}"
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+ ]] || { echo "[release-local] 버전 형식이 아니다: $V" >&2; exit 1; }
(( UPLOAD == 1 )) || [[ -z "$TAP" ]] || { echo "[release-local] --no-upload 와 --tap 은 함께 쓸 수 없다" >&2; exit 1; }

REPO="gmoon92/claude-spyglass"
TAP_REPO="gmoon92/homebrew-spyglass"
TAG="v$V"
die() { echo "[release-local] $*" >&2; exit 1; }

# --tap 은 cd 하기 전에, 실행한 위치 기준 절대 경로로 바꾼다(뒤에서 임시 워크트리로 cd 한다).
if [[ -n "$TAP" ]]; then
  TAP_ABS="$(cd "$TAP" 2>/dev/null && pwd -P)" || die "--tap 경로가 없다: $TAP (실행한 위치 $(pwd -P) 기준)"
  TAP="$TAP_ABS"
  git -C "$TAP" rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "--tap 이 git 저장소가 아니다: $TAP"
  [[ "$(git -C "$TAP" remote get-url origin 2>/dev/null)" == *"$TAP_REPO"* ]] || die "--tap 저장소의 origin 이 $TAP_REPO 가 아니다: $TAP"
  [[ -f "$TAP/Formula/spyglass.rb" && -f "$TAP/Casks/spyglass-app.rb" ]] || die "--tap 에 Formula/spyglass.rb·Casks/spyglass-app.rb 가 없다: $TAP"
  [[ -z "$(git -C "$TAP" status --porcelain)" ]] || die "--tap 저장소에 커밋 안 된 변경이 있다: $TAP"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$ROOT"

# --- 0) 사전 확인 -------------------------------------------------------------
git rev-parse -q --verify "refs/tags/$TAG^{commit}" >/dev/null || git fetch -q origin "refs/tags/$TAG:refs/tags/$TAG" \
  || die "태그 $TAG 가 없다 — 먼저 bump-version 커밋을 푸시해 auto-release 가 태그를 만들게 할 것"

if pgrep -fl "build-release-assets|electron-builder" >&2; then
  die "다른 릴리스 빌드가 이 Mac 에서 돌고 있다(위 프로세스) — 끝난 뒤 다시"
fi

if (( UPLOAD == 1 )); then
  # 워크플로 이름으로 거른다(--workflow 는 아직 main 에 없는 파일이면 오류라 쓰지 않는다).
  ACTIVE="$(gh run list --repo "$REPO" --limit 30 --json databaseId,workflowName,status,displayTitle,url \
      --jq '.[] | select(.status != "completed") | select(.workflowName | IN("auto-release","release","release-fallback"))
            | "\(.databaseId)\t\(.workflowName)\t\(.status)\t\(.displayTitle)\t\(.url)"')"
  if [[ -n "$ACTIVE" ]]; then
    echo "$ACTIVE" >&2
    die "CI 릴리스 run 이 아직 끝나지 않았다 — 기다리거나(러너를 못 받으면 release-fallback 이 Intel 로 이어 감) gh run cancel <id> 로 취소한 뒤 다시"
  fi

  TAP_V="$(gh api "repos/$TAP_REPO/contents/Formula/spyglass.rb" -H "Accept: application/vnd.github.raw" \
            | sed -nE 's/^  version "([^"]+)".*/\1/p' | head -1)"
  [[ -n "$TAP_V" ]] || die "tap 의 Formula 버전을 읽지 못했다"
  if [[ "$TAP_V" == "$V" ]]; then
    die "tap 이 이미 $V 를 가리킨다 — 다시 빌드해 올리면 sha256 이 바뀌어 brew 설치가 깨진다. 고칠 것이 있으면 새 버전으로"
  fi
fi

# --- 1) 태그 전용 임시 워크트리 ------------------------------------------------
T="${TMPDIR:-/tmp}"; WT="$(mktemp -d "${T%/}/spyglass-release-$V.XXXXXX")"
rmdir "$WT"
cleanup() {
  local rc=$?
  if (( UPLOAD == 0 )) && [[ -d "$WT/dist/release-assets" ]]; then
    echo "[release-local] 빌드만 했다 — 산출물: $WT/dist/release-assets (확인 뒤 git worktree remove --force $WT)"
  else
    git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || true
  fi
  exit "$rc"
}
trap cleanup EXIT
git worktree add -q --detach "$WT" "$TAG"
cd "$WT"
echo "[release-local] $TAG 를 임시 워크트리에서 빌드: $WT"
bun install --frozen-lockfile

# --- 2) 빌드 -------------------------------------------------------------------
./scripts/build-release-assets.sh "$V"
(( UPLOAD == 1 )) || exit 0

bash "$ROOT/scripts/release-notes.sh" "$TAG" > "$WT/release-notes.md"

# --- 3) 업로드 -----------------------------------------------------------------
# 없으면 draft 로 만든다(CI 와 같은 기준). 이미 있으면 공개 여부와 상관없이 그대로 쓴다.
PRE=""; LATEST="--latest"; [[ "$TAG" == *-* ]] && { PRE="--prerelease"; LATEST=""; }
gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1 \
  || gh release create "$TAG" --repo "$REPO" --title "$TAG" --generate-notes --draft $PRE
gh release upload "$TAG" --repo "$REPO" --clobber dist/release-assets/*
echo "[release-local] $TAG 업로드 완료"

# --- 4) tap → 공개 ---------------------------------------------------------------
# 이어서 공개하는 명령 — CI 가 시험을 다시 확인하고 tap 갱신부터 공개까지 한다. 릴리스를 손으로 공개하면 시험을 건너뛰게 된다.
PUBLISH_CMD="gh workflow run release.yml --repo $REPO -f tag=$TAG -f publish_only=true"
if [[ -z "$TAP" ]]; then
  echo "[release-local] tap 은 갱신하지 않았다(릴리스는 아직 공개 전일 수 있다) — 이어서 공개(다시 업로드하지 말 것): $PUBLISH_CMD"
  exit 0
fi
# 여기서부터 실패하면 업로드는 끝났고 tap·공개만 남은 상태다 — 다시 업로드하지 말고 tap 만 마무리하라고 알린다.
tap_die() { die "tap 단계 실패: $* — 업로드는 끝났다. 다시 올리지 말고: $PUBLISH_CMD"; }
GITHUB_REPOSITORY="$REPO" bash ./scripts/release-gate.sh "$(git rev-parse HEAD)" || tap_die "시험 통과를 확인하지 못했다"
[[ -z "$(git -C "$TAP" status --porcelain)" ]] || tap_die "커밋 안 된 변경이 생겼다($TAP)"
git -C "$TAP" pull -q --ff-only origin main || tap_die "git pull 실패"
./scripts/update-tap.sh "$V" "$TAP" || tap_die "update-tap.sh 실패"
if git -C "$TAP" diff --quiet; then
  echo "[release-local] tap 변경 없음"
else
  git -C "$TAP" add Formula/spyglass.rb Casks/spyglass-app.rb || tap_die "git add 실패"
  printf 'chore(tap): spyglass %s 로 갱신\n\n- tap-template 기준으로 Formula·Cask 를 다시 그리고 릴리스 %s 의 버전·sha256 을 채움\n' "$V" "$TAG" \
    | git -C "$TAP" commit -q -F - || tap_die "git commit 실패"
  git -C "$TAP" push -q origin HEAD:main || tap_die "git push 실패"
  echo "[release-local] tap 푸시 완료: $(git -C "$TAP" log --oneline -1)"
fi
# tap 이 이 버전을 가리킨 뒤에만 공개한다. 이미 공개된 릴리스면 아무것도 바뀌지 않는다.
gh release edit "$TAG" --repo "$REPO" --notes-file "$WT/release-notes.md" --draft=false $LATEST || die "공개 실패 — tap 은 끝났다. 이어서: $PUBLISH_CMD"
echo "[release-local] $TAG 공개"
