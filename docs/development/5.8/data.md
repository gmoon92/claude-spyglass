# 데이터: 표, 쌓기, 채우기, 걸리는 시간

그림과 「또」가 읽는 값이 어디서 나오고 언제 쌓이는지 적는다. 기능 번호(T01, K05 …)는 [기획](../../product/5.8/)의 줄과 같다.
식과 칸의 뜻은 파일의 머리말에 있다. 여기에는 까닭과 조건만 적는다.

## 지키는 것

- **모르는 값은 비운다.** 원본이 지워졌거나 아직 기록하지 않던 때의 값은 0 이 아니라 null 이다. 화면은 둘을 다르게 말한다.
- **원본은 30일이다.** 대화의 글과 오류의 원문은 그보다 오래 두지 않는다. 그 뒤에 남는 것은 수, 날, 되돌릴 수 없는 지문뿐이다.
- **있는 표의 칸을 바꾸지 않는다.** 새 값은 새 표에 쌓는다. 옛 판으로 돌아가도 옛 판은 새 표를 모르고 지나간다.
- **트리거를 걸지 않는다.** 트리거는 옛 판으로 돌아간 뒤에도 계속 돈다. 쌓는 일은 쓰기 Worker 가 한다.
- **밖으로 나가는 글은 가린다.** 비밀번호와 키는 자르기 전에 가린다. 먼저 자르면 반만 남은 키를 알아보지 못한다([hide-secrets.ts](../../../packages/types/src/hide-secrets.ts)).

## 새 표

| 표 | 한 줄 | 쓰는 기능 | 만드는 곳 |
|---|---|---|---|
| `day_totals` | 날 × 프로젝트 | T03 T21 | [100-day-totals.sql](../../../packages/storage/migrations/100-day-totals.sql), [day-totals.ts](../../../packages/storage/src/queries/day-totals.ts) |
| `again_groups` | 되풀이된 것 하나 | 「또」 | [101-again.sql](../../../packages/storage/migrations/101-again.sql), [walls.ts](../../../packages/storage/src/queries/again/walls.ts), [said.ts](../../../packages/storage/src/queries/again/said.ts) |
| `again_days` | 묶음 × 날 × 대화 | 「또」 | 위와 같음, 나온 때는 [102-again-times.sql](../../../packages/storage/migrations/102-again-times.sql) |
| `again_marks` | 복사했거나 문서에 이은 일 | 「또」의 금 | [marks.ts](../../../packages/storage/src/queries/again/marks.ts) |
| `code_edits` | 끝난 편집과 명령 | 코드 변경 이력(K25). 줄의 지문만 담고 글은 담지 않는다 | [103-code-edits.sql](../../../packages/storage/migrations/103-code-edits.sql) |

나머지 그림은 있던 표로 읽는다. 옛 표의 설명은 [schema](../../architecture/schema/README.md)에 있다.

### 하루 합계

- 만든 파일, 끝낸 할 일, 누구의 대화였는지는 원본에만 있다. 30일이 지나면 셀 수 없어 하루 한 줄로 남긴다.
- 프로젝트가 빈 줄이 그날 전체다. 파일과 문서는 겹치지 않게 세므로 **프로젝트의 줄을 더해도 전체가 되지 않는다.**
- 내 것과 워커의 것을 더한 것보다 전체가 크면, 나머지는 누구의 것인지 모르는 양이다. 어느 쪽에도 넣지 않는다.
- 날은 셀 때의 시간대로 나누고 그 이름을 줄에 적는다.

### 「또」

- **오류는 들어올 때, 내 요청은 한 시간에 한 번까지 센다.** 요청은 모두 서로 견주는 식이라 새 요청 하나로 묶음이 바뀐다. 다시 묶은 뒤 지문으로 어제의 묶음과 잇는다.
- 세는 단위는 「그 대화의 그날」이다. 통째로 다시 세어 바꿔 넣으므로 몇 번을 세어도 값이 같다.
- 반복되는 오류의 열쇠는 그 오류에서 한 줄을 골라 경로와 숫자를 지운 것이다([wall-line.ts](../../../packages/storage/src/queries/again/wall-line.ts)). 내가 멈춘 것은 세지 않는다.
- 없는 파일을 연 것과 한 번 쓰고 버린 스크립트의 오류는 담되 세우지 않는다. 규칙 한 줄로 막을 수 없어서다.
- 까닭이 같은 오류는 원문이 달라도 **읽을 때** 한 줄로 합친다([explain.ts](../../../packages/storage/src/queries/again/explain.ts)). 쌓을 때 합치면 식을 고쳤을 때 되돌릴 수 없다. 나온 대화와 날의 문턱은 합친 뒤에 건다.
- 이름, 뜻, 규칙 문구는 화면의 언어 파일에 있고 표에는 열쇠만 있다. 글을 고치면 옛 묶음의 이름도 함께 바뀐다.
- 식을 고치면 `RULES_VERSION` 을 올린다. 원본이 남은 날만 다시 센다.

## 쌓기

| 언제 | 무엇을 | 어디서 |
|---|---|---|
| 기록이 들어온 뒤 | 오류를 이어 센다 | `countWalls` |
| 한 시간에 한 번까지 | 반복한 요청을 다시 묶는다 | `countSaid` |
| 기록이 들어온 뒤 | 편집과 명령의 줄마다 지문을 만든다 | [code-edits.ts](../../../packages/storage/src/queries/code-edits.ts) |
| 날이 끝난 뒤 | 하루 합계. 이레 동안 날마다 다시 세고 굳힌다 | `backfillDayTotals` |
| 원본을 지우기 바로 앞 | 밀린 날을 마저 센다 | [settle.ts](../../../packages/storage/src/queries/usage/settle.ts) |

위의 것은 모두 [usage-sync.ts](../../../packages/server/src/runtime/usage-sync.ts)가 차례로 부른다. 어디까지 셌는지는 `metadata` 에 적는다.
이레 동안 다시 세는 까닭: 늦게 오는 기록이 있고, 요청을 누가 했는지와 워커인지가 나중에 정해지는 대화가 있다.

## 채우기

처음 깔았거나 판을 올렸을 때, 남아 있는 30일을 뒤에서 채운다.

- 이어 세는 것과 **같은 길**로 채운다. 채우는 코드를 따로 두면 두 식이 어긋난다.
- 작은 걸음으로 나눈다. 원본은 쓰기 잠금 밖에서 읽고, 걸음 사이에 들어온 기록이 먼저 쓰인다.
- 채우는 동안 「또」의 목록은 세는 중임을 함께 준다. 화면은 이때 「없음」이라고 하지 않는다.
- 하루라도 원본이 지워진 날은 다시 세지 않는다. 다시 세면 줄어든 값으로 덮는다.
- **옛 판으로 돌아간 동안 지워진 날의 하루 합계는 빈다.** 오류는 30일 안이면 원본에서 다시 센다.

## 조회

| 주소 | 기능 | 읽는 곳 |
|---|---|---|
| `/api/picture/day` | T01 T02 T12 | [picture-day.ts](../../../packages/storage/src/queries/picture-day.ts) |
| `/api/picture/rewind` | T24 | [picture-rewind.ts](../../../packages/storage/src/queries/picture-rewind.ts) |
| `/api/picture/asks`, `/api/picture/ask` | 방울, 비싼 까닭 | [picture-asks.ts](../../../packages/storage/src/queries/picture-asks.ts) |
| `/api/picture/talk`, `/api/picture/talk-mini` | K05 K06 K16, K03 | [picture-talk.ts](../../../packages/storage/src/queries/picture-talk.ts) |
| `/api/talks`, `/api/talks/folds` | K02 | [talks.ts](../../../packages/storage/src/queries/talks.ts) |
| `/api/talks/asks`, `/api/talks/turn` | K11, K12 K14 | [talk-asks.ts](../../../packages/storage/src/queries/talk-asks.ts) |
| `/api/talks/step` | K12 의 넣은 것과 받은 것 | [talk-step.ts](../../../packages/storage/src/queries/talk-step.ts) |
| `/api/find` | K01 | [find.ts](../../../packages/storage/src/queries/find.ts) |
| `/api/code/line`, `/change`, `/file`, `/commit` | K25 | [code-history.ts](../../../packages/storage/src/queries/code-history.ts), 커밋은 [server](../../../packages/server/src/domain/code-history.ts) |
| `/api/sessions/:id/summary` | K08 K18 K22 | [session-summary.ts](../../../packages/server/src/routes/session-summary.ts) |
| `/api/picture/docs` | 문서의 결 | [picture-docs.ts](../../../packages/storage/src/queries/picture-docs.ts) |
| `/api/again`, `/api/again/one` | 「또」 | [read.ts](../../../packages/storage/src/queries/again/read.ts), [one.ts](../../../packages/storage/src/queries/again/one.ts) |
| `/api/docs-health/docs/:id/asks` | 문서 하나의 요청(L08~L11) | [docs-health-cases.ts](../../../packages/server/src/routes/docs-health-cases.ts) |
| `/api/docs-health/flow`, `/flow/evidence` | 함께 사용된 문서(L14) | [flow.ts](../../../packages/server/src/docs-health/flow.ts) |
| `/api/instructions/at-start` | 항상 포함되는 문서(L15) | [rules-at-start.ts](../../../packages/storage/src/queries/rules-at-start.ts) |
| `/api/tool-stats`, `/api/tool-stats/turns` | 도구의 실패와 걸린 시간(L16) | [aggregate-tool.ts](../../../packages/storage/src/queries/request/aggregate-tool.ts), [tool-turns.ts](../../../packages/storage/src/queries/request/tool-turns.ts) |
| `/api/usage/limits` | 한도 | [usage-limits.ts](../../../packages/storage/src/queries/usage-limits.ts) |

답의 모양은 [picture.ts](../../../packages/types/src/picture.ts)와 [again.ts](../../../packages/types/src/again.ts) 한곳에 있다. 서버와 화면이 함께 쓴다.

- **사용량**은 토큰의 종류마다 무게를 달리해 더한 값이다([usage-weight.ts](../../../packages/storage/src/domain/usage-weight.ts)). 요금이 아니다.
- **작은 그림(K03)은 호출마다 한 칸이다.** 대화는 대개 한 시간 안에 끝나 시간으로 묶으면 막대 하나가 된다. 아주 긴 대화는 서버가 칸을 묶어 보낸다. 사용량 기록이 없는 대화에는 마지막으로 오간 때의 빈 칸 하나를 준다.
- 「오늘」의 **평소**는 보는 날의 앞 14일 가운데 쓴 날의 가운뎃값이다. 보는 날 자신은 들지 않는다. 그래야 같은 시각이 언제 보아도 같은 값이다. 이전 시각 보기에는 어제와 오늘의 것을 따로 준다([token-usage.ts](../../../packages/storage/src/queries/request/token-usage.ts) 의 `USUAL_DAYS`).
- 대화의 **평소**는 가운뎃값이다. 아주 큰 대화 몇 개가 평균을 끌어올린다. 한 번 묻고 끝난 대화는 세지 않고, 그런 대화는 견주지도 않는다. 함께 세면 일을 한 대화가 모두 지나치게 크게 나온다. 견줄 대화가 모자라면 null 을 주고 화면은 견주는 말을 뺀다([usual-talk.ts](../../../packages/storage/src/queries/usual-talk.ts)).
- **대화의 요청은 칸마다 고르게 나눈다.** 오래 쉰 곳에서 먼저 자르고, 남은 칸은 요청이 많이 든 토막에 준다. 그래서 쉰 곳은 언제나 칸의 앞이다.
- **안 사용된 수는 한 곳에서 센다.** 목록의 수, 날마다의 수(`missed_days`), 요청의 목록이 모두 같은 판정([judge.ts](../../../packages/server/src/hit-rate/judge.ts))에서 나온다. 화면에서 따로 세지 않는다.
- **실패한 도구의 요청은 시각으로 찾는다.** 실패 기록에는 어느 요청인지가 없어, 그 대화에서 바로 앞에 온 요청에 잇는다.
- **한도의 %는 사용량에서 셈하지 않는다.** 같은 양을 써도 차는 %가 때마다 다르다. 한도의 그림은 실제로 차 온 %만 잇고, 계정이 바뀌면 앞의 길에 잇지 않는다.

## 걸리는 시간

한 사람의 한 달 기록에서 잰 어림이다. 견주는 금으로만 쓴다.

| 무엇 | 두 번째부터 | 처음 |
|---|---|---|
| 하루, 한 주, 한 달의 그림 | 0.02초 안 | 0.5초 안 |
| 대화 타임라인 하나 | 대개 0.01초 안, 아주 긴 대화 0.1초 안 | 아주 긴 대화 1초쯤 |
| 작은 그림 한 화면 | 0.1초 안 | 0.2초 안 |
| 문서의 결 | 0.01초 안 | 0.2초 안 |
| 「또」의 목록 | 0.05초 안. 센 표만 읽어 원본이 커도 느려지지 않는다 | 0.1초 안 |
| 코드 한 줄 찾기 | 0.1초 안 | 0.3초 안 |
| 고침 하나 펴기 | 0.3초 안 | 0.3초쯤 |
| 파일 하나의 이력 | 대개 0.3초 안 | 0.5초 안, 긴 파일은 더 |

- 처음이 느린 것은 디스크에서 읽어서다. 재는 글에는 처음과 두 번째를 따로 적는다.
- **1분에 한 번 묻는 값은 하루를 다시 읽지 않는다.** 마지막으로 읽은 곳 뒤의 새 기록만 읽어 잇는다. 실패한 호출은 눌러 담겨 있어 하루치를 풀면 오래 걸린다.

## 값이 맞는지 보는 법

1. 기록의 사본을 만든다. 도는 서버의 기록을 바로 열지 않는다.
2. 제품의 식을 부르지 않고 원본 표에서 따로 센다. 같은 식을 두 번 부르면 같은 잘못이 두 번 나온다.
3. 칸마다 견준다. 합만 견주면 한 칸이 옆으로 밀린 것을 놓친다.
4. 가장 바쁜 날, 가장 긴 대화, 기록이 없는 날, 압축이 이어진 대화를 꼭 넣는다.
5. 글에는 어떻게 쟀는지만 적고 수, 이름, 글은 적지 않는다.

대화 상세와 문서, 「또」의 자세한 조건은 [기획](../../product/5.8/)과 [「문서」](documents.md)에 있다.
