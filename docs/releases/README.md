# 릴리스

이 폴더의 `v<버전>.md` 는 그 버전의 배포 노트다. 태그를 만들기 전에 넣어 두면 공개할 때 그대로 실린다.

## 순서

`scripts/bump-version.sh X.Y.Z` 로 버전을 올린 커밋을 main 에 push 하면 나머지는 저절로 이어진다.

1. 태그를 만들고 릴리스를 초안으로 만든다.
2. 산출물을 빌드해 초안에 올린다. 그동안 같은 커밋의 시험(`test.yml`) 결과를 기다린다.
3. 시험 작업이 모두 success 일 때만 Homebrew tap 을 갱신하고 릴리스를 공개한다.

실패·취소·건너뜀·시간 초과가 하나라도 있거나, 시험 기록이 없거나, 결과를 조회하지 못하면 tap 을 건드리지 않고 초안으로 남긴다.
`scripts/release-local.sh <버전> --tap <경로>` 로 올려도 같은 확인을 거친다. 확인을 건너뛰는 옵션은 없다.

## 초안으로 남은 릴리스

이어서 공개하는 명령은 하나다. 다시 빌드하지 않고, 이미 올라간 산출물로 tap 갱신과 공개만 한다. 시험 확인은 똑같이 거친다.

```bash
gh workflow run release.yml --repo gmoon92/claude-spyglass -f tag=vX.Y.Z -f publish_only=true
```

먼저 왜 멈췄는지 본다. 릴리스 실행의 `Require passed tests` 작업에 통과하지 못한 시험 작업이 한 줄씩 적혀 있다.

| 까닭 | 할 일 |
|---|---|
| 러너를 못 받음, 취소, 일시적인 실패 | 아래 명령으로 시험을 다시 돌리고 곧바로 위 명령을 쓴다. 도는 중이면 45분까지 기다렸다가 공개한다 |
| 코드가 잘못되어 실패 | 고쳐서 새 버전으로 낸다. 초안은 지운다 |
| 이 커밋의 시험 기록이 없음 | 태그가 main 에 push 한 마지막 커밋에 있는지 본다. 아니면 새 버전으로 낸다 |
| 그 사이 더 새 버전이 공개됨 | 이 버전은 공개하지 않는다. tap 이 옛 버전으로 돌아가므로 명령도 거부한다. 초안은 지운다 |
| 결과를 조회하지 못함 | GitHub 상태를 보고 위 명령을 다시 쓴다 |
| 초안에 산출물이 없음 | `-f publish_only=true` 를 빼고 실행한다. 다시 빌드한 뒤 같은 확인을 거쳐 공개한다 |

```bash
gh run list --repo gmoon92/claude-spyglass --workflow test.yml --commit <40자리 커밋>
gh run rerun <실행 id> --repo gmoon92/claude-spyglass --failed
```

`gh release edit --draft=false` 로 직접 공개하지 않는다. 시험을 보지 않고 공개되고, tap 보다 업데이트 알림이 먼저 뜬다.
