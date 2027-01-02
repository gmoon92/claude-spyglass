#!/usr/bin/env bash
# 태그에 포함된 원고가 있으면 우선한다. 없으면 직접 푸시한 커밋도 보이도록 변경 목록을 만든다.
set -euo pipefail
tag=${1:?vX.Y.Z}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.-]+)?$ ]] || exit 2
git rev-parse --verify "refs/tags/$tag^{commit}" >/dev/null
previous=$(git describe --tags --match 'v[0-9]*.[0-9]*.[0-9]*' --abbrev=0 "$tag^" 2>/dev/null || true)
file="docs/releases/$tag.md"
# 네 언어 가운데 하나라도 빠진 글은 공개하지 않는다. 원고가 없으면 빈 글로 읽혀 여기서 멈춘다.
node "$(dirname "$0")/check-release-notes.mjs" "$tag" <(git show "$tag:$file" 2>/dev/null || true)
if git cat-file -e "$tag:$file" 2>/dev/null; then
  notes=$(git show "$tag:$file")
  [[ -n "${notes//[[:space:]]/}" ]] || { echo "빈 릴리스 노트 $file" >&2; exit 1; }
else
  range=$tag
  [[ -z "$previous" ]] || range="$previous..$tag"
  changes=$(git log --no-merges --format='%s' "$range" | sed -E '/^chore\(release\):/d; s/^[a-z]+(\([^)]*\))?!?: //; s/^/- /')
  notes=$(printf '## 변경 사항 / Changes\n\n%s' "${changes:-- $tag}")
fi
printf '%s\n' "$notes"
if [[ -n "$previous" && "$notes" != *"Full Changelog"* ]]; then
  printf '\n**Full Changelog**: https://github.com/%s/compare/%s...%s\n' "${GITHUB_REPOSITORY:-gmoon92/claude-spyglass}" "$previous" "$tag"
fi
