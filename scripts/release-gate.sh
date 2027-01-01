#!/usr/bin/env bash
#
# release-gate.sh — 릴리스 커밋의 시험(test.yml)이 모두 통과했을 때만 0 으로 끝난다. tap 갱신과 공개 바로 앞에서 부른다.
#   (5.5.0 은 unit (server) 가 맥 러너를 못 받아 취소됐는데도 공개됐다 — 릴리스 워크플로가 시험 결과를 보지 않았다)
#
# 사용: scripts/release-gate.sh <40자리 커밋>
#   건너뛰는 옵션은 없다. 멈추면 릴리스는 초안으로 남는다 — 이어서 공개하는 법은 docs/releases/README.md.
#
# 통과: 그 커밋의 main push 로 돈 test.yml 의 마지막 attempt 가 끝났고, 아래 EXPECTED 작업이 모두 있고, 목록의 모든 작업이 success.
#   실행의 결론만 보지 않는다 — 건너뛴(skipped) 작업이 있어도 실행은 success 일 수 있다.
# 기다림: 시험이 도는 동안 45분까지. 맥 러너를 못 받으면 GitHub 가 약 15분 뒤 취소하고, 받으면 길어야 10분을 기다렸다(2026-12-27~30 기록).
#   서버 시험은 arm64 맥에서 길어야 248초였다. Intel 맥에서 네 배 걸려도 대기까지 30분 안에 끝난다.
# 멈춤: 하나라도 success 가 아님, 45분 넘김, 3분이 지나도 실행이 없음, 조회가 다섯 번 이어서 실패.
#
# 호출: .github/workflows/release.yml(tests 잡), scripts/release-local.sh(--tap). gh 토큰에 actions: read 가 필요하다.
set -uo pipefail

SHA="${1:-}"
[[ "$SHA" =~ ^[0-9a-f]{40}$ && $# -eq 1 ]] || { echo "사용: scripts/release-gate.sh <40자리 커밋>" >&2; exit 1; }
API="repos/${GITHUB_REPOSITORY:-gmoon92/claude-spyglass}/actions"

# test.yml 의 작업 이름. 어긋나면 scripts/test-release-automation.sh 가 실패한다.
EXPECTED=(
  "structure"
  "unit (storage)"
  "unit (server)"
  "unit (storage-graph)"
  "unit (web — Vitest)"
  "web typecheck (checkJs, blocking)"
  "read-endpoint contract"
  "Release automation (offline)"
  "isolation gate (grep)"
)

POLL_SECONDS=20
MAX_POLLS=135        # 45분
MAX_MISSING=9        # 실행이 아직 목록에 없을 때 — 3분
MAX_ERRORS=5         # 이어서 실패한 조회

say() { echo "[release-gate] $*"; }
stop() {
  [[ "${GITHUB_ACTIONS:-}" != true ]] || echo "::error::$1 — 릴리스는 초안으로 남긴다"
  say "$1" >&2
  [[ -z "${2:-}" ]] || printf '%s\n' "$2" >&2
  say "시험을 통과시킨 뒤 이어서 공개한다: docs/releases/README.md" >&2
  exit 1
}

# 통과하지 못한 작업을 PROBLEMS 에 한 줄씩 적는다. 조회하지 못하면 1.
read_problems() { # <실행 id> <attempt>
  local jobs name
  jobs="$(gh api "$API/runs/$1/attempts/$2/jobs?per_page=100" \
    --jq '.jobs[] | [(.conclusion // .status), .name] | @tsv')" || return 1
  PROBLEMS="$(awk -F'\t' '$0 != "" && $1 != "success" { print "  " $2 ": " $1 }' <<<"$jobs")"
  for name in "${EXPECTED[@]}"; do
    cut -f2- <<<"$jobs" | grep -qxF -- "$name" || PROBLEMS+="${PROBLEMS:+$'\n'}  $name: 목록에 없음"
  done
}

# STATE: pass · fail · wait · missing · error
look() {
  local run id attempt status conclusion
  STATE=error
  run="$(gh api "$API/workflows/test.yml/runs?head_sha=$SHA&event=push&per_page=1" \
    --jq '.workflow_runs[] | [.id, .run_attempt, .status, (.conclusion // "-")] | @tsv')" || return
  [[ -n "$run" ]] || { STATE=missing; return; }
  IFS=$'\t' read -r id attempt status conclusion <<<"$run"
  WHERE="실행 $id attempt $attempt"
  [[ "$status" == completed ]] || { STATE=wait; return; }
  read_problems "$id" "$attempt" || return
  if [[ "$conclusion" == success && -z "$PROBLEMS" ]]; then STATE=pass; else STATE=fail; WHERE+=" $conclusion"; fi
}

missing=0; errors=0; before=""; WHERE=""; PROBLEMS=""
for ((poll = 0; poll < MAX_POLLS; poll++)); do
  (( poll == 0 )) || sleep "$POLL_SECONDS"
  look
  [[ "$STATE $WHERE" == "$before" ]] || say "$STATE $WHERE"
  before="$STATE $WHERE"
  [[ "$STATE" == error ]] || errors=0
  case "$STATE" in
    pass) say "시험이 모두 통과했다"; exit 0 ;;
    fail) stop "시험이 통과하지 않았다($WHERE)" "$PROBLEMS" ;;
    missing) (( ++missing < MAX_MISSING )) || stop "이 커밋의 시험 기록이 없다($SHA)" ;;
    error) (( ++errors < MAX_ERRORS )) || stop "시험 결과를 조회하지 못했다" ;;
  esac
done
stop "시험이 $((MAX_POLLS * POLL_SECONDS / 60))분 안에 끝나지 않았다($WHERE)"
