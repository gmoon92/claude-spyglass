#!/usr/bin/env bash
# 기본 브랜치의 자동 릴리스만 감시한다. 원래 실행이 종료되기 전에는 대체 빌드를 허용하지 않는다.
set -euo pipefail
api="repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID"
build() {
  gh api "$api/attempts/$ATTEMPT/jobs?per_page=100" --jq '.jobs[] | select(.name == "release / Build release assets (macos-latest)") | [.status, (.runner_id // 0), .conclusion] | @tsv'
}
state() {
  gh api "$api" --jq '[.run_attempt,.status,.conclusion] | @tsv'
}
# 잡이 러너를 기다리는 동안 GitHub 는 run 전체를 queued 로 보고한다. 감시 대상이 바로 그 구간이므로 queued 도 진행 중이다.
# waiting(환경 승인 대기)·requested·pending·completed 는 러너 대기가 아니거나 끝난 것이라 진행 중으로 보지 않는다.
active() {
  case "$(state)" in
    "$ATTEMPT"$'\tqueued\t' | "$ATTEMPT"$'\tin_progress\t') return 0 ;;
    *) return 1 ;;
  esac
}
# 태그 생성과 초안 준비에 걸린 시간은 대기 시간에서 제외한다.
for _ in {1..20}; do
  active || exit 0
  job=$(build)
  [[ -z "$job" ]] || break
  sleep 5
done
queued=$'queued\t0\t'
[[ "$job" == "$queued" ]] || exit 0
for _ in {1..12}; do
  sleep 10
  [[ "$(build)" == "$queued" ]] || exit 0
done
active || exit 0
[[ "$(build)" == "$queued" ]] || exit 0
gh api --method POST "$api/cancel" --silent
for _ in {1..30}; do
  sleep 3
  if [[ "$(state)" == "$ATTEMPT"$'\tcompleted\tcancelled' ]]; then
    [[ "$(build)" == $'completed\t0\tcancelled' ]] || {
      echo "::error::러너가 취소 직전에 배정됐다. 업로드 여부를 확인한 뒤 수동으로 재개해야 한다."
      exit 1
    }
    echo "fallback=true" >> "$GITHUB_OUTPUT"
    exit 0
  fi
done
echo "::error::기존 실행의 취소가 확인되지 않아 대체 빌드를 중단한다."
exit 1
