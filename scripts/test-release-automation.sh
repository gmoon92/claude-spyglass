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
echo '작성한 원고' > docs/releases/v1.0.2.md
git add docs/releases
git commit -qm 'docs: 원고'
git tag v1.0.2
bash "$root/scripts/release-notes.sh" v1.0.2 > notes
grep -qx '작성한 원고' notes
echo 'release automation tests passed'
