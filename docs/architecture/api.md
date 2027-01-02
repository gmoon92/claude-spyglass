# API & SSE Contract

> HTTP 엔드포인트, SSE 이벤트, Hook 입력 명세.

---

## 문서 기준

| 항목 | 값 |
|------|-----|
| 시각 | 2026-06-06 16:44:03 KST |
| 커밋 | `21ba039` |
| 태그 | `v4.4.0` |

---

## 1. 개요

| 항목 | 값 |
|------|-----|
| 런타임 | Bun (`Bun.serve`) |
| 기본 포트 | **9999** (`SPGLASS_PORT`) |
| 기본 호스트 | **127.0.0.1** (`SPGLASS_HOST`) |
| 인증 | 없음 — 로컬 데몬 가정 |
| SSE 유지 | `idleTimeout: 0` |

---

## 2. 엔드포인트 인덱스

### 2.1 일반

| 메서드 | 경로 | 응답 |
|--------|------|------|
| GET | `/health` | `{ status: 'ok', timestamp, version }` |
| GET | `/` (Accept:json) | `{ name, version, endpoints }` |
| GET | `/` (Accept:html) | `packages/web/dist/index.html` |

### 2.2 Hook 수집

| 메서드 | 경로 | 본문 | 동작 |
|--------|------|------|------|
| POST | `/collect` | `ClaudeHookPayload` | dispatcher → handler → DB 저장 → SSE |
| POST | `/events` | raw hook JSON | `claude_events` 저장 |

### 2.3 SSE

| 메서드 | 경로 | 응답 헤더 | 이벤트 |
|--------|------|-----------|--------|
| GET | `/events` | `text/event-stream` | `new_request`, `new_proxy_request`, `session_update`, `token_update`, `stats_update`, `ping`, `server_shutdown` |

### 2.4 REST API (`/api/*`)

| 라우터 | 주요 라우트 |
|--------|-------------|
| `routes/dashboard.ts` | `GET /api/dashboard?range=...` (응답 캐시) |
| `routes/session-summary.ts` | `GET /api/sessions/:id/summary`, `GET /api/sessions/summary?hub_role=&active=1&limit=` — 세션 한 장 요약(메타·토큰·스킬/에이전트/명령·컨텍스트 `latest_*`·마찰). 한 대화의 답에는 평소 대화의 사용량 `usual_weight`(견줄 수 없으면 null)와 편집 도구로 고친 파일의 수 `edited_files` 도 든다. `sessionsRouter` 의 `/:id` catch-all 보다 먼저 등록 |
| `routes/sessions.ts` | `GET /api/sessions/active`, `/:id`, `/:id/requests`, `/:id/turns`, `/by-project` — 세션 행에 `orca_terminal`·`hub_role`, `/:id` 의 `anomalies.context_saturation` 에 현재 컨텍스트 `latest_*` 포함. `/:id/turns` 는 `?payload=0`·`?limit=N`(최근 N턴)·`?since_turn=N`·`?since_version=`(지난 답의 `meta.version` 뒤에 바뀐 턴만, `domain/turn-versions.ts`)<br>`GET /api/tool-stats/turns?tool=&failed=1` — 그 도구를 쓴 요청, `failed=1` 이면 실패한 요청. 요청마다 한 줄, 새것부터 50개까지. 최근 30일 |
| `routes/requests.ts` | `GET /api/requests/recent`, `/:id`, `/top-tokens` |
| `routes/conversations.ts` | `GET /api/conversations?start=YYYY-MM-DD&end=YYYY-MM-DD&project=` 또는 `?from=&to=`(ms) — `fields=summary` 면 원문 대신 세션별 첫 줄 프롬프트·수·토큰·스킬 |
| `routes/stats.ts` | `GET /api/stats/sessions`, `/requests`, `/cache`, `/proxy`, `/proxy/by-model`, `/sessions/daily?from=&to=&tz=&project=&session_id=`(세션 × 일자 토큰·캐시 적중률, `usage_by_session_hour`), `/subagents?from=&to=&project=&max_tier=`(서브에이전트 종류 × 실제 모델, proxy 실측 우선, `over_cap`) |
| `routes/proxy.ts` | `GET /api/proxy/recent`, `/by-session/:id`, `/:id`<br>`GET /api/proxy-requests/first?session_id=&turn_id=` — 내 요청 하나의 첫 본체 호출의 id 와 몇 번째 요청인지. `turn_id` 가 없으면 마지막 요청, 수집을 거치지 않았으면 `callId` 가 null. `/:id/sent` — 그 호출에 실린 글의 이름과 크기를 네 묶음으로. `?part=` 를 주면 그 글의 전문(가린 뒤 100,000자까지). 모양은 `@spyglass/types` talk-sent.ts |
| `routes/friction.ts` | `GET /api/friction?from=&to=&session_id=&cwd_prefix=&limit=&repeat_min=&turns=` — 도구 실패·권한 요청/거부·API 실패·압축 집계(`claude_events` 위의 읽기 전용). `turns=1` 이면 연속 실패 묶음마다 턴 위치와 흔한 까닭(`cause`)을 붙인다. `GET /api/friction/week` — 지난주에 가장 길게 막힌 곳 3개와 지난주·그 앞 주에 막힌 일의 수(`run_count`, `prev_run_count`) |
| `routes/find.ts` | `GET /api/find?q=&kind=mine\|answer\|decision\|file&scope=all&before=&limit=50` — 내가 친 말, 답, 정한 것, 고친 파일을 글로 찾는다(`find_texts`). 여러 낱말은 모두 든 것, `%`·`_` 도 글자다. 기본은 워커가 아닌 대화의 턴 마지막 답과 임시 폴더 밖의 파일, `scope=all` 이면 나머지까지. `days` 는 찾은 날마다의 줄 수, `kinds` 는 종류마다의 줄 수(한 종류만 물어도 모두 센다). 모양은 `types/src/find.ts`. `GET /api/find/one?id=` — 찾은 줄 하나의 답, 그다음 부탁, 고르지 않은 보기. `GET /api/files/history?path=` — 편집 도구로 그 파일을 고친 턴과 그때 한 부탁, 30분 안에 두 대화가 겹친 때(`clashes`) |
| `routes/now.ts`, `routes/now-away.ts` | `GET /api/now?since=` — 나를 기다리는 대화(허락·물음·막힘), 그사이 끝난 대화, 도는 대화, 막 답한 대화(`settling`). 상태는 에이전트마다 마지막 기록으로 본다(`storage queries/session-state.ts`). 답하지 않은 물음은 하루 동안 기다리는 것이고, 그 뒤는 `/api/now/left` 가 잇는다. 화면에 보일 상태(입력 필요, 계속 실패, 작업 중, 답을 마침, 기록이 끊김, 창을 닫음)는 `storage queries/now.ts` 의 `shownStates` 한 곳이 정하고 `/api/talks`, `/api/picture/*` 도 그 값을 준다. 계속 실패하는 대화는 답을 마쳤을 때만 `stopped` 다. `GET /api/now/left` — 할 일이나 물음이 남은 채 멈춘 대화(이레). `POST /api/now/away` `{key, kind, at}` — 줄을 치운다. `at` 은 화면이 본 줄의 `at` 이라 그 뒤에 온 기록은 치우지 않는다. `DELETE /api/now/away?key=&kind=` — 되돌린다. 모양은 `types/src/now.ts` |
| `routes/repeats.ts` | `GET /api/repeats` — 이틀 이상, 세 번 이상 비슷하게 한 부탁과 그 턴에서 불린 스킬(`doc`), 불리지 않은 수(`missed`). 사람이 아닌 입력, 워커, `claude -p` 세션의 말은 뺀다. 모든 말을 서로 견주는 집계라 마지막 답을 들고 있다(`runtime/answer-cache.ts`). 「이건 아님」은 `POST /api/now/away` `{kind: 'repeat', key, at}`. 모양은 `types/src/repeats.ts` |
| `routes/again.ts` | `GET /api/again` — 「또」: 30일 동안 Claude 가 또 막힌 것과 내가 또 한 말, 문서에 넣은 날(금)과 그 뒤로 안 나온 날 수. 날마다 세어 둔 표(Migration 101)만 읽는다. `GET /api/again/one?id=` — 하나의 나온 때마다의 원문과 그다음에 한 일, 부탁할 글의 재료. 이때만 원본을 읽고, 글은 비밀번호와 키를 가려 보낸다(다 잡지는 못한다). 「이건 아님」은 `POST /api/now/away` `{kind: 'wall'\|'repeat', key: id, at: last}`. 모양은 `types/src/again.ts` |
| `routes/again-door.ts` | 「또」의 금. `POST /api/again/copied` `{id, line}` — 복사한 것을 적는다(`line` 이 null 이면 부탁할 글이고, 그때 문서들의 지문을 함께 적는다). `GET /api/again/docs?id=` — 금을 그을 수 있는 문서. `POST /api/again/door` `{id, doc, day}`, `DELETE /api/again/door?id=`, `POST /api/again/not-doc` `{id, doc}`, `POST /api/again/look` — 지금 본다. 문서는 그것이 나온 프로젝트(작업 복사본이면 본래 저장소)와 `~/.claude` 의 것만이고 읽기만 한다(`again/docs.ts`). 때맞춰 보는 것은 `again/watch.ts`, 바뀌면 SSE `again_update`. 모양은 `types/src/again.ts` |
| `routes/hook-tools.ts` | `GET /api/hook-tools` — 30일의 훅마다 걸린 시간과 시간 초과, 서버마다 도구 설명의 토큰(어림)과 사용 횟수. 모아 둔 표(Migration 104)만 읽는다. 모으기는 이 주소를 처음 부른 때부터 하고 그동안 `filling` 이 참이다. 횟수와 중앙값은 실행이 빠짐없이 기록된 훅에만 있다. 명령은 비밀번호와 키를 가려 보낸다. 모양은 `types/src/hook-tools.ts` |
| `routes/talks.ts` | `GET /api/talks?before=&limit=20` — 내가 말을 건 대화를 마지막으로 오간 때의 새것부터. 상태(`state`)와 아직 살아 있는지(`live`, 이어서 열기를 권해도 되는가), 나를 기다리는 까닭(`waiting`, `/api/now` 의 줄과 같다), 마지막 답의 첫 문장과 그 뒤. 워커와 `claude -p`, 답을 받지 못하고 끝난 대화는 뺀다(물음이 나를 기다리면 넣는다). `?id=` 는 그 대화 하나(빼는 대화도 준다). `?group=` 은 묶음 하나만: `open`(이어 간 대화와 하루 안의 것), `once`(한 번 묻고 하루가 지난 것), `given`(다른 Claude 에게 맡긴 것). `?sort=full` 은 컨텍스트가 많이 찬 순(모르는 대화는 맨 뒤). `GET /api/talks/folds` 는 접은 두 묶음의 수. 지난 기록을 담는 동안은 `filling` 이 true 이고, 그때의 `next: null` 은 끝이 아니다. 모양은 `types/src/talks.ts` |
| `routes/talk-asks.ts` | 대화의 「자세히」. `GET /api/talks/asks?id=` — 내가 한 부탁 모두, 새것부터. `/did?id=` — 부탁마다 한 일 가운데 가장 큰 것(마지막 부탁은 지금 상태가 먼저). `/steps?id=&turn=` — 그 부탁의 단계와 마지막 답의 첫 문장. `turn` 은 턴이나 부탁의 id 이고, 자동으로 이어 간 턴이면 그 앞의 부탁을 준다. `/turn?id=&turn=` — 차례 하나의 내 말과 답의 전문, 한 일, 막힌 원문, 쓴 양, 모델, 찬 정도, 걸린 시간. `/tools?id=` — 도구마다 부른 횟수, 막힌 수, 걸린 시간의 합, 몇 번째 차례에서 썼나(`turns`), 가장 오래 걸린 하나. `/tool-turns?id=&tool=&from=&to=` — `from` 번째부터 `to` 번째까지의 차례 가운데 그 도구를 쓴 것과 한 일의 이름 셋까지. `tool` 은 여러 번 줄 수 있다. `/subagents?id=` — 서브에이전트에게 맡긴 일마다의 쓴 양, 걸린 시간, 모델, 맡긴 요청(모르면 `turnId` 가 null). 쓴 양의 합(`used`)과 대화 전체(`of`)는 같은 셈이다. `/reads?id=` — 저절로 실린 규칙 파일과 불린 스킬. `/length?id=` — 담을 수 있는 길이 가운데 쓴 몫과 여덟 칸 막대. `/raw?id=` — 마지막으로 보낸 글의 끝 20,000자. 모양은 `types/src/talk-asks.ts` |
| `routes/code-history.ts` | `GET /api/code/line?q=&path=&project=` — 코드 한 줄을 추가한 고침과 그 줄이 든 명령. 앞뒤 빈칸만 빼고 글자까지 같은 것만이다. `GET /api/code/change?id=&q=` — 그 하나의 요청, 앞뒤의 답, 바뀐 줄, 사용량. `GET /api/code/file?path=` — 지금 그 파일의 줄마다 마지막으로 추가한 고침. 고친 기록이 있는 파일만 연다. 지난 기록을 아직 모으는 중이라 모르면 404 대신 `filling` 이다. `GET /api/code/commit?path=&q=` — 지금 그 줄이 든 커밋, 알 수 없으면 `null`. 모양은 `types/src/code-history.ts` |
| `routes/talk-files.ts` | `GET /api/talks/files?id=` — 그 대화가 편집 도구로 만들고 고친 파일. 만든 것 먼저, 새것부터. 지금 있는지(`state`)를 붙이되, 맥이 허락을 묻는 폴더 안은 보지 않고 `unseen` 으로 준다. `GET /api/talks/file-saved?id=&path=` — 그 파일이 커밋돼 있나. 저장소가 아니거나 git 을 쓸 수 없으면 `null`. 모양은 `types/src/talk-files.ts` |
| `routes/talk-savings.ts` | `GET /api/talks/savings?id=` — 줄일 수 있는 사용량(K26). 까닭마다의 양과 가장 큰 것들, 요청마다의 칸. 명령 원문은 비밀번호와 키를 가려서 준다. 모르는 대화면 404. 모양은 `types/src/talk-savings.ts` |
| `routes/alerts.ts` | `GET /api/alerts` — 최근 알림 50개와 그만 보기로 한 종류. `POST /api/alerts/mute` `{kind, muted}` — 종류별 그만 보기. 무엇을 알리는지는 `alerts/judge.ts`. 같은 1분마다, 물어 둔 채 꺼진 것이 확실한 대화를 끝난 것으로 적는다(`this-computer/closed-talks.ts`) |
| `routes/usage-today.ts` | `GET /api/usage/today`(오늘 사용량과 평소 대비, 최근 14일), `GET /api/usage/top-sessions?from=&to=&limit=&project=`(기간 안 사용량 큰 세션과 그 이름), `GET /api/usage/top-asks?from=&to=&limit=3`(기간 안 많이 쓴 부탁 — 기간에서 차지한 몫, 부른 횟수, 쌓인 대화를 다시 읽은 몫. `types/src/top-asks.ts`), `GET /api/usage/long-talks`(이어 쓸 수 있는 내 대화를 긴 것부터. `types/src/long-talks.ts`), `GET /api/usage/tool-calls?from=&to=&limit=30&failed=1`(도구 호출과 그 끝, 모두와 실패의 수. `types/src/tool-calls.ts`), `GET /api/usage/week`(지난주 월~일의 사용량·그 전주·하루 7개·많이 쓴 프로젝트 3개 — 주간 요약) |
| `routes/instructions.ts` | `GET /api/instructions/footprint?from=&to=&path_prefix=&limit=&trend=` — 지침 문서(CLAUDE.md·rules·메모리 색인)별 컨텍스트 주입 바이트와 로드 횟수(`proxy_requests.system_reminder` 블록 파싱 + `InstructionsLoaded` 이벤트, 읽기 전용)<br>`GET /api/instructions/at-start?from=&to=` — 대화를 열 때 실린 규칙 파일과 실린 대화 수, 마지막으로 실린 크기(`bytes`, 모르면 null), 요즘 대화 다섯(`recent`). 많이 실린 것부터. 기본 최근 30일, 작업 복사본은 뺀다 |
| `routes/project-aliases.ts` | `GET/POST /api/projects/aliases`, `DELETE /api/projects/aliases/:alias` — 이름이 바뀐 프로젝트의 이력을 합쳐 조회(`project` 필터가 별칭 포함) |
| `routes/docs-health-cases.ts` | `GET /api/docs-health/docs/:docId/cases?from=&to=&project=` — 문서 하나의 판정 대기(설명 매칭 놓침 후보·넓은 규칙 사례, 최대 5)·판정 기록·히트율 구성(`rate`, 개요 `docs[].rate` 와 같은 정의). 후보는 문서 건강 계산(Worker, 5분 캐시)에서 이 Mac 안 낱말·글자 조각 겹침으로 고르고 저장하지 않는다. 판정은 매 요청 읽음<br>`GET /api/docs-health/docs/:docId/asks?from=&to=&project=` — 문서를 부른 요청(`called`, 요청마다 하나이고 `times` 는 부를 때마다의 때. 수는 `/pairs?doc=` 의 `turns` 와 같고 200개까지)과 불렀어야 했던 요청(`missed`), 지금 설명, 설명에 넣을 만한 낱말(`words`). 기간과 상태는 `/cases` 와 같다<br>`GET /api/docs-health/docs/:docId/runs?from=&to=&project=` — 에이전트 문서의 실행 횟수(`runs`), 쓴 양(`weight`), 모델마다의 값(`models`), 모델을 확인하지 못한 수(`guessed`). 기간은 `/cases` 와 같다 |
| `routes/docs-health-verdicts.ts` | `POST /api/docs-health/verdicts` `{turn_id, doc_id, verdict: yes\|no\|unknown}`, `DELETE ?turn_id=&doc_id=` — 놓침 후보 판정 쓰기·되돌리기(사람 턴 묶음 × 문서, `miss_judgments` 365일). `GET /api/docs-health` 의 `docs[].rate` 가 판정 "맞음" 을 분모에 넣는다 |
| `routes/docs-health-flow.ts` | `GET /api/docs-health/flow?from=&to=&project=` — 연계 흐름 기간 집계(사람 턴 묶음, 선 child·same·next·co, 손으로 한 실행 K11, 상위 3), `GET /api/docs-health/flow/evidence?key=&limit=` — 선의 근거 묶음과 프롬프트 발췌, `GET /api/docs-health/pairs?from=&to=&project=&doc=` — 같은 요청에서 함께 사용된 문서와 차례, `doc=종류:이름` 이면 그 문서의 앞뒤(요청 목록은 `links[].key` 로 `/flow/evidence`). 문서 건강과 같은 계산·캐시 |
| `routes/home.ts` | `GET /api/home/summary?today=<자정 ms>` — 홈 「요청」(최근 30분: 요청 수·P95·오류율)과 「토큰」(오늘) 칸. 칸 이름과 값은 같은 기간의 `/api/dashboard` summary 와 같다 |
| `routes/system-prompts.ts` | `GET /api/system-prompts`, `/:hash` (lazy fetch) |
| `routes/meta-docs.ts` | `GET /api/meta-docs`(`?group=name` 이면 (type,name) 당 1행, `source_roots[]`), `GET /api/meta-docs/usage/daily?from=&to=&tz=&project=&kind=&name=`(호출·실패·실패율, `stats_meta_usage_hourly`), `POST /api/meta-docs/refresh` |
| `routes/graph.ts` | `GET /api/graph/{status,unified-flow}`, `/sessions/:id/initial`, `/turns/:id/{neighbors,path}` |
| `routes/settings.ts` | `GET /api/settings/{diag,sqlite/info,logs}`, `GET/POST /api/settings/{hooks,proxy,graph,graph-db}/*` |
| `routes/version.ts` | `GET /api/version` (current + latest) |
| `metrics/router.ts` | `GET /api/metrics/{model-usage,cache-matrix,context-usage,activity-heatmap,turn-distribution,agent-depth,tool-categories,anomalies-timeseries,burn-rate,cache-trend,proxy-trend}` |

**허브 요약 테이블** — 원본(30일)과 별개로 **365일** 보존(`SPYGLASS_SUMMARY_RETENTION_DAYS`, `queries/session/retention.ts` `pruneSummaryTables`). 시간 버킷으로 저장하고 일자는 API 가 `tz` 로 묶는다.

| 테이블 | 갱신 | 쓰는 API |
|---|---|---|
| `usage_by_session_hour` (Migration 094) | 쓰기 Worker(`runtime/usage-worker.ts`)가 `api_calls` 에서 더한다 | `/api/stats/sessions/daily`, `/api/stats/proxy`, `/api/sessions/*/summary`, `/api/conversations?fields=summary` |
| `stats_meta_usage_hourly` (Migration 073) | 호출: `requests` 트리거(pre_tool → tool 확정 시). 실패: `events.ts` 가 `PostToolUseFailure`(Skill/Agent, 중단 제외)를 받을 때 + 서버 기동 시 1회 백필 | `/api/meta-docs/usage/daily` |
| `forked_skill_calls` (Migration 106) | 갈라 실행된(forked) 스킬. 도구 훅이 오지 않아 `events.ts` 가 `PostToolBatch` 의 결과 글에서 적고, 지난 30일은 쓰기 Worker 가 한 번 채운다. 같은 호출이 `requests` 에도 들어오면 트리거가 표시해 한 번만 센다 | 문서의 부른 수와 사용된 날(걸린 시간, 도구 횟수, 실패율에는 넣지 않는다) |

**도구 집계용 좁은 사본** — `tool_calls`(Migration 092)는 합계가 아니라 끝난 도구 행(`requests` 의 `event_type='tool'` 등)에서 집계에 쓰는 열만 옮긴 사본이다. 원본이 지워지면 함께 지워진다. `requests` 트리거 3개가 맞추고, 092 이전 행은 서버가 뒤에서 최신부터 채운다(`runtime/tool-calls-sync.ts`). 어디까지 채웠는지는 `metadata.tool_calls_covered_from`(0 = 전부)에 있고, 채우지 않은 기간은 조회가 `requests` 에서 세므로 값은 같다. 하루 한 번 최근 하루와 지난 하루를 원본과 견줘 다르면 고치고, 건수를 `metadata.tool_calls_checked` 에 남긴다. 쓰는 곳: `/api/dashboard`, 도구 탭, `/api/metrics/tool-categories`, `/api/home/summary`.

수치 출처가 다르다: `/api/dashboard` 는 `sessions`·`requests`(훅) 기준, 위 요약 API 는 `proxy_requests`(실제 API 호출) 기준이라 세션·요청 수가 다를 수 있다.

### 2.5 프록시 (opt-in)

| 메서드 | 경로 | 동작 |
|--------|------|------|
| `*` | `/v1/*` | Anthropic 또는 `ANTHROPIC_BASE_URL` upstream으로 forward + 메타 수집 |

### 2.6 정적

| 경로 | 매핑 |
|------|------|
| `/assets/*` | `packages/web/dist/assets/*` |
| `/locales/*` | `packages/web/locales/*` |
| `/favicon.svg`, `/favicon.ico` | `packages/web/favicon.*` |

---

## 3. SSE 페이로드

### 3.1 `new_request`

```jsonc
{
  "type": "new_request",
  "timestamp": 1716000000000,
  "data": {
    "id": "req-abc123",
    "session_id": "sess-xyz",
    "type": "tool_call",
    "tool_name": "Read",
    "tool_detail": "Read:/path/to/file.ts",
    "tool_use_id": "tu_01",
    "event_type": "tool",
    "tokens_input": 1200,
    "tokens_output": 80,
    "cache_creation_tokens": 0,
    "cache_read_tokens": 9000,
    "model": "claude-opus-4-7",
    "model_fallback_applied": false,
    "sub_type": null,
    "trust_level": "trusted",
    "duration_ms": 32,
    "preview": "...",
    "session_total_tokens": 45200,
    "event_phase": "created"
  }
}
```

`event_phase`: `'created'` | `'updated'` — 클라이언트는 `data-request-id` 매칭으로 in-place vs prepend를 분기합니다.

### 3.2 `new_proxy_request`

`ProxyBroadcastPayload` + `source='proxy'`.

### 3.3 `session_update`

```jsonc
{
  "type": "session_update",
  "data": {
    "session_id": "sess-xyz",
    "action": "started"
  }
}
```

---

## 4. Hook 입력 명세

### 4.1 `/collect` 페이로드

```jsonc
{
  "hook_event_name": "PreToolUse",
  "session_id": "abc-123",
  "transcript_path": "~/.claude/...",
  "cwd": "/Users/.../project",
  "permission_mode": "default",
  "tool_name": "Bash",
  "tool_input": { "command": "ls" },
  "tool_use_id": "toolu_01XYZ",
  "duration_ms": 134,
  "agent_id": "subagent-uuid",
  "agent_type": "general-purpose"
}
```

### 4.2 `/events` 페이로드

세션 라이프사이클 이벤트(SessionStart/Stop/SessionEnd)는 `events.ts`의 `RawHookPayload` 형상을 따릅니다.

---

## 5. 에러 응답

표준 envelope:

```json
{ "success": false, "error": "message", "code": 400 }
```

일반 상태 코드:
- `200` 성공
- `400` 잘못된 요청 (JSON 파싱 실패 등)
- `404` 엔드포인트 없음
- `502` 프록시 upstream 실패

---

> **문서 기준**
> - 시각: 2026-06-06 16:44:03 KST
> - 커밋: `21ba039`
> - 태그: `v4.4.0`
