#!/usr/bin/env bash
# 네트워크나 실제 릴리스를 건드리지 않고 대기·취소 경계와 노트 생성을 검사한다.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dir=$(mktemp -d)
trap 'rm -r "$dir"' EXIT
cd "$dir"
export GITHUB_REPOSITORY=example/project ATTEMPT=1 RUN_ID=42 GITHUB_OUTPUT="$dir/output"
sleep() { :; }
gh() {
  case "$*" in
    *'/cancel'*) touch cancelled ;;
    *'/jobs?'*)
      if [[ -f cancelled ]]; then
        printf 'completed\t%s\tcancelled\n' "$assigned"
      else
        printf '%s\n' "$job"
      fi ;;
    *) if [[ -f cancelled ]]; then printf '1\tcompleted\tcancelled\n'; else printf '%s\n' "$run"; fi ;;
  esac
}
export -f sleep gh
export assigned=0 job=$'queued\t0\t' run=$'1\tin_progress\t'
watch() { bash "$root/scripts/release-queue.sh"; }
for job in $'in_progress\t9\t' $'completed\t9\tfailure' $'queued\t9\t' ''; do
  watch
  [[ ! -e cancelled && ! -e output ]]
done
job=$'queued\t0\t'
for run in $'1\tcompleted\tcancelled' $'2\tin_progress\t'; do
  watch
  [[ ! -e cancelled && ! -e output ]]
done
run=$'1\tin_progress\t'
assigned=9
if watch > race.log; then exit 1; fi
[[ -f cancelled && ! -e output ]]
mv cancelled race
assigned=0
watch
grep -qx 'fallback=true' output

# 러너를 기다리는 동안 GitHub 는 run 전체를 queued 로 보고한다(5.1.2 run 49580871711 실측).
rm -f cancelled race output
run=$'1\tqueued\t'
for job in $'in_progress\t9\t' $'completed\t9\tfailure' $'queued\t9\t' ''; do
  watch
  [[ ! -e cancelled && ! -e output ]]
done
job=$'queued\t0\t'
assigned=9
if watch > race.log; then exit 1; fi
[[ -f cancelled && ! -e output ]]
rm cancelled
assigned=0
watch
[[ -f cancelled ]]
grep -qx 'fallback=true' output

git init -q
git config user.name test
git config user.email test@example.invalid
git config commit.gpgsign false
git config tag.gpgsign false
git commit -qm 'initial' --allow-empty
git tag v1.0.0
git commit -qm 'fix(web): 표 표시 지연 수정' --allow-empty
git commit -qm 'chore(release): 버전 1.0.1' --allow-empty
git tag v1.0.1
bash "$root/scripts/release-notes.sh" v1.0.1 > notes
grep -qx -- '- 표 표시 지연 수정' notes
grep -q 'compare/v1.0.0...v1.0.1' notes
! grep -q 'chore(release)' notes || exit 1
mkdir -p docs/releases
printf '%s\n' '맨 위 한 줄.' '' '```bash' 'brew update' '```' '' '- 작성한 "원고" $HOME \`그대로\`' > docs/releases/v1.0.2.md
git add docs/releases
git commit -qm 'docs: 원고'
git tag v1.0.2
bash "$root/scripts/release-notes.sh" v1.0.2 > notes
# 원고는 맨 위부터 글자 하나 바꾸지 않고 싣고, 그 뒤에 견주는 주소만 붙인다.
head -n "$(wc -l < docs/releases/v1.0.2.md)" notes | cmp - docs/releases/v1.0.2.md
grep -q 'compare/v1.0.1...v1.0.2' notes

# release-gate.sh — 시험이 모두 success 일 때만 통과한다. 가짜 gh 는 GitHub 응답 모양의 JSON 에 진짜 jq 를 돌린다.
sha=$(printf 'a%.0s' {1..40})
sed -n '/^EXPECTED=(/,/^)/s/^  "\(.*\)"$/\1/p' "$root/scripts/release-gate.sh" > expected
names=()
while IFS= read -r name; do names+=("$name"); done < expected
# 기대하는 작업 목록이 test.yml 의 작업 이름과 같다(행렬은 풀어서).
{
  sed -n 's/^    name: //p' "$root/.github/workflows/test.yml" | grep -v 'matrix.package'
  sed -n 's/^        package: \[\(.*\)\]$/\1/p' "$root/.github/workflows/test.yml" | tr -d ' ' | tr ',' '\n' | sed 's/.*/unit (&)/'
} | sort > actual
sort expected | diff - actual

# jobs <attempt> [작업=결론]... — 그 attempt 의 작업 목록. 적지 않은 작업은 success, 결론이 none 이면 목록에서 뺀다.
jobs() {
  local attempt=$1 name result change
  shift
  for name in "${names[@]}"; do
    result=success
    for change in "$@"; do [[ "${change%=*}" != "$name" ]] || result=${change##*=}; done
    case "$result" in
      none) ;;
      queued|in_progress) jq -n --arg n "$name" --arg s "$result" '{name: $n, status: $s, conclusion: null}' ;;
      *) jq -n --arg n "$name" --arg c "$result" '{name: $n, status: "completed", conclusion: $c}' ;;
    esac
  done | jq -s '{jobs: .}' > "jobs.$attempt"
}
sleep() { echo >> slept; }
gh() {
  local at line attempt status conclusion
  [[ "$1" == api && "$3" == --jq ]] || return 99
  case "$2" in
    "repos/example/project/actions/workflows/test.yml/runs?head_sha=$sha&event=push&per_page=1")
      # 기다릴 때마다 timeline 의 다음 줄로 넘어가고, 마지막 줄에 머문다.
      at=$(( $(wc -l < slept) + 1 ))
      line=$(head -n "$at" timeline | tail -n 1)
      read -r attempt status conclusion <<<"$line"
      case "$attempt" in
        error) return 1 ;;
        none) echo '{"workflow_runs": []}' ;;
        *) jq -n --argjson a "$attempt" --arg s "$status" --arg c "$conclusion" \
             '{workflow_runs: [{id: 7, run_attempt: $a, status: $s, conclusion: (if $c == "" then null else $c end)}]}' ;;
      esac | jq -r "$4" ;;
    "repos/example/project/actions/runs/7/attempts/"*"/jobs?per_page=100")
      attempt=${2#*attempts/}
      [[ -f "jobs.${attempt%%/*}" ]] || return 1
      jq -r "$4" "jobs.${attempt%%/*}" ;;
    *) return 99 ;;
  esac
}
export -f sleep gh
export sha
# gate <pass|stop> <로그에 있어야 할 글> <timeline 줄>...
gate() {
  local want=$1 text=$2 got=pass
  shift 2
  printf '%s\n' "$@" > timeline
  : > slept
  bash "$root/scripts/release-gate.sh" "$sha" > gate.log 2>&1 || got=stop
  [[ "$got" == "$want" ]] && grep -qF -- "$text" gate.log || {
    echo "release-gate: $want 를 기대했는데 $got — '$text' / $*" >&2
    cat gate.log >&2
    exit 1
  }
}
jobs 1
gate pass '모두 통과' '1 completed success'
[[ ! -s slept ]]
gate pass '모두 통과' '1 queued' '1 in_progress' '1 completed success'
gate pass '모두 통과' 'none' '1 in_progress' '1 completed success'
gate pass '모두 통과' 'error' 'error' '1 completed success'
gate stop '45분 안에 끝나지 않았다' '1 queued'
gate stop '45분 안에 끝나지 않았다' '1 in_progress'
gate stop '시험 기록이 없다' 'none'
gate stop '조회하지 못했다' 'error'
gate stop '실행 7 attempt 1 failure' '1 completed failure'
for result in failure cancelled skipped timed_out queued; do
  jobs 1 "read-endpoint contract=$result"
  gate stop "read-endpoint contract: $result" '1 completed success'
done
jobs 1 'read-endpoint contract=none'
gate stop 'read-endpoint contract: 목록에 없음' '1 completed success'
jobs 1 'unit (server)=cancelled' 'read-endpoint contract=skipped'
gate stop 'unit (server): cancelled' '1 completed failure'
# 다시 돌린 시험은 같은 실행의 attempt 가 올라간다 — 마지막 것만 본다.
jobs 2
gate pass '모두 통과' '2 in_progress' '2 completed success'
jobs 1
jobs 2 'unit (server)=failure'
gate stop 'unit (server): failure' '2 completed failure'
rm jobs.1
gate stop '조회하지 못했다' '1 completed success'
! bash "$root/scripts/release-gate.sh" "${sha:0:8}" 2> /dev/null || exit 1
! bash "$root/scripts/release-gate.sh" "$sha" --force 2> /dev/null || exit 1
echo 'release automation tests passed'
