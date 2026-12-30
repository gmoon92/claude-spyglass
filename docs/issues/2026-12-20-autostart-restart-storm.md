# 자동 기동 재시작 폭주 · 서버 부하 (2026-12-20)

다른 세션·다른 환경에서 이어서 개선할 수 있게 상황·근거·가설·과제를 남긴다. 측정값은 모두 2026-12-20 00:14~00:45 KST, 서버 5.2.0(`01267e31`) 기준이다.

## 1. 요약

- 증상: Claude Code 세션이 자꾸 "끊긴다"(API 호출 `ECONNRESET`). 같은 시간대에 허브의 UserPromptSubmit 훅이 5초 시간 초과로 버려진다.
- 직접 원인: 자동 기동 스크립트(`~/.claude/scripts/spyglass-ensure.sh`)가 **살아 있지만 바쁜 서버**를 "꺼짐"으로 오판하고 `bun run dev` 를 부른다. `dev` 의 마지막 단계는 `index.ts restart` 라서 **떠 있는 서버를 SIGTERM → 10초 뒤 SIGKILL 로 죽인다.** 프록시가 내려가는 순간 그 서버를 거치던 모든 Claude 세션의 스트림이 끊긴다.
- 악순환: 재시작 → 기동 비용(`ensure-deps`·`daily-cleanup`·`web:build`)과 재연결로 부하 상승 → `/health` 지연 → 다른 세션의 훅이 또 오판 → 또 재시작. `dev` 두 개가 겹치면 서로의 서버를 죽인다(로그 근거 4.2).
- 누적: 자동 기동 로그 기준 재시작 172회, 그중 11회가 2026-12-19 23:44 ~ 12-20 00:20 사이.
- 임시 조치(레포 밖, 적용됨): ensure 스크립트가 포트가 LISTEN 중이면 띄우지 않게 고쳤다(5절). **서버 자체의 부하(이벤트 루프 지연·메모리 증가)는 아직 그대로**라 6절 과제로 남긴다.

## 2. 측정값

| 항목 | 값 | 확인 방법 |
|---|---|---|
| 시스템 부하 | load average 15.38 / 12.23 / 10.12 (12코어), 로그인 57 | `uptime`, `sysctl -n hw.ncpu` |
| 서버 프로세스 CPU | 재기동 직후 97%, 22분 뒤 66% (한때 112%) | `ps -o pcpu,rss,etime -p <pid>` |
| 서버 RSS | 959MB(기동 1분 36초) → 1.5GB(22분 34초) | 같음 |
| TCP 연결 | 390개 ESTABLISHED: 로컬 클라이언트 317, api.anthropic.com 상류 47, 기타 외부 26 | `lsof -nP -p <pid> -iTCP -sTCP:ESTABLISHED` |
| 처리량 | 최근 30분 `requests` 1,446행 | `sqlite3 -readonly ... "select count(*) from requests where timestamp > ..."` |
| `/health` 응답 | 대부분 1ms 안팎, 5회 중 1회 0.91초 | `curl -w '%{time_total}' http://localhost:45277/health` |
| 데이터 크기 | `spyglass.db` 2.0G + WAL 100M, `graph/` 176M, `archive/` 255M | `du -sh ~/.spyglass/*` |
| 그래프 동기화 | `kuzu_outbox` 140,393행, dead 0, 커서 뒤 미처리 25행(따라잡음) | `sync_state.json` 의 cursor vs `max(id)` |
| 재시작 횟수 | 172회(전체), 23:44~00:20 사이 11회 | `grep -c "down → bun run dev" ~/.claude/logs/spyglass-autostart.log` |

같은 시각 다른 CPU 사용처: 보안 에이전트 2종(ESET 40%, Endpoint Protector 26%, 프로세스 생성마다 검사), node(Claude 세션) 여러 개, WindowServer 28%.

## 3. 관련 코드·파일

| 무엇 | 위치 |
|---|---|
| 자동 기동 스크립트(레포 밖) | `~/.claude/scripts/spyglass-ensure.sh` — 전역 `~/.claude/settings.json` 의 SessionStart·UserPromptSubmit 훅(timeout 120)에서 세션마다 실행 |
| 자동 기동 로그 | `~/.claude/logs/spyglass-autostart.log`(판정), `~/.claude/logs/spyglass-autostart-server.log`(서버 stdout/stderr) |
| `dev` 스크립트 | `package.json` `scripts.dev` = `ensure-deps.ts && daily-cleanup.ts && web:build && packages/server/src/index.ts restart` |
| restart 동작 | `packages/server/src/runtime/daemon.ts: commandRestart()` — LISTEN 중인 PID 에 SIGTERM, `SHUTDOWN_TIMEOUT_MS` 안에 안 내려가면 SIGKILL |
| `/health` | `packages/server/src/runtime/dispatch.ts` — 상수 JSON 응답(DB 조회 없음) |
| 그래프 동기화 | `packages/storage-graph/src/sync/worker.ts`(200ms `setInterval`, BATCH_LIMIT 500, **메인 루프에서 실행**), `sync/cursor.ts` |

## 4. 원인 분석

### 4.1 오판 → `dev` → restart 가 살아 있는 서버를 죽인다 (확인)

1. ensure 의 `healthy()` 는 `curl --max-time 1 /health` 한 번이다. 1초를 넘기면 바로 "down".
2. down 이면 `bun run dev` 를 띄운다. `dev` 는 빌드 뒤 `restart` 로 끝나고, restart 는 포트를 LISTEN 중인 서버를 무조건 내린다.
3. `/health` 는 상수 응답이므로 1초 지연은 **이벤트 루프가 막혀 있었다**는 뜻이다(4.3). 즉 "바쁜 서버"를 "죽은 서버"로 보고 죽인다.

### 4.2 락 수명이 `dev` 수명보다 짧아 두 `dev` 가 서로 죽인다 (로그로 확인)

- ensure 의 락(`~/.claude/logs/spyglass-autostart.lock`)은 ensure 가 health 를 기다리는 동안(최대 90초)만 잡힌다. `dev` 는 `ensure-deps`·`daily-cleanup`·`web:build` 를 거쳐야 restart 에 닿으므로 부하가 높으면 90초를 넘긴다.
- 락이 풀린 뒤 다른 세션 프롬프트가 들어오면 또 `dev` 를 띄운다. 먼저 끝난 `dev` 가 서버를 띄우고, 늦게 끝난 `dev` 의 restart 가 그 서버를 죽인다.
- 서버 로그 근거(발췌): 두 PID 를 동시에 drain 하다 하나는 Force kill, 새로 뜬 서버(PID 92482)를 곧바로 다른 restart 가 다시 종료.

```
[Server] Draining PID 16190... (3s remaining)
[Server] Draining PID 90849... (9s remaining)
[Server] Force killing process (PID: 16190)...
[Server] Running on http://127.0.0.1:45277
[Server] Restarted (PID: 92482)
[Server] Force killing process (PID: 90849)...
[Server] Failed to release port 45277. Please check manually.
[Server] Stopping listening server(s): PID 92482
[Server] graceful shutdown timed out after 10000ms — forcing exit
[Server] Restarted (PID: 23366)
```

- 같은 로그에 `/bin/bash: line 1: <pid> Killed: 9  bun run packages/server/src/index.ts restart`(exit 137), `error: Failed to start server. Is port 45277 in use?` 도 여러 번 있다.

### 4.3 이벤트 루프 지연 (가설 — 측정 필요)

`/health` 가 상수 응답인데 0.9초가 걸렸다. 메인 루프를 막을 만한 후보:

| 후보 | 근거 | 확인 방법 |
|---|---|---|
| 프록시 스트림 처리량 | 동시 연결 390, 상류 스트림 47, 30분 1,446 요청. 세션·워커 수가 많을 때 몰린다 | 요청 수와 `/health` 지연의 상관, 스트림 파싱·저장 구간 타이밍 로그 |
| SQLite 동기 쓰기 | `bun:sqlite` 는 동기 API. DB 2.0G + WAL 100M | 쓰기 구간별 소요, WAL checkpoint 시점과 지연 비교 |
| 그래프 동기화 tick | `worker.ts` 가 메인 루프에서 200ms 마다 outbox 500행 SELECT + Ladybug MERGE(네이티브 호출). 주석에 "worker thread 분리는 추후 측정 후 결정" | 재기동 직후 bootstrap 구간과 평시 비교. 이번엔 미처리 25행이라 평시 주범은 아니었음 |
| 재기동 직후 일괄 작업 | 재기동마다 CPU 97% | 기동 후 N분 CPU 프로파일 |

권장 측정: `bun --inspect` 로 CPU 프로파일 수집, 또는 서버에 이벤트 루프 지연 계측(예: 100ms `setInterval` 드리프트 기록)을 넣고 `/health` 지연과 같이 본다.

### 4.4 메모리 증가 (관찰 — 누수 여부 미확인)

RSS 959MB → 1.5GB(22분). 연결 수·캐시 때문인지 누수인지 모른다. 장시간(수 시간) 추이와 힙 스냅샷이 필요하다.

### 4.5 부수 발견

- **`markBootstrapComplete()` 호출처가 없다.** `packages/storage-graph/src/sync/cursor.ts` 에 정의만 있고 레포 안에서 부르는 곳이 없어 `sync_state.json` 의 `bootstrap_completed_at` 이 항상 `null` 이다. UI 의 graph-ready 표시가 이 값을 쓴다면 영영 준비 안 됨으로 보일 수 있다.
- **`EPERM reading ".../packages/meta-docs/src/known-cwds.ts"`** 로 `dev` 가 실패한 기록이 있다. 보안 에이전트의 파일 접근 차단으로 의심하지만 확인하지 못했다.
- 수집 훅(`hooks/spyglass-collect.sh`)이 이벤트마다 bash + python3 를 새로 띄운다(ps 에서 동시에 여러 개 관찰). 보안 에이전트가 프로세스 생성마다 검사하는 환경에서는 비용이 크다.
- 허브의 UserPromptSubmit 훅(5초 제한) 시간 초과는 훅 코드 문제가 아니다(평소 0.04~0.13초). 같은 시간대 시스템 부하의 증상이다.

## 5. 임시 조치 (적용됨, 레포 밖)

`~/.claude/scripts/spyglass-ensure.sh` 의 판정부를 아래처럼 바꿨다. 1초 health 실패 뒤 3초 제한으로 두 번 더 묻고, 그래도 실패여도 **포트를 LISTEN 중인 프로세스가 있으면 띄우지 않는다**(바쁘거나 기동 중인 서버를 restart 로 죽이지 않기 위함). 포트가 비었을 때만 `bun run dev` 로 간다.

```bash
healthy() { curl -sf --max-time 1 "$HEALTH_URL" >/dev/null 2>&1; }
# 부하가 높으면 /health 가 1초를 넘길 수 있다. 한 번 늦었다고 down 으로 보지 않고 3초 제한으로 두 번 더 묻는다.
healthy_patient() { local i; for i in 1 2; do curl -sf --max-time 3 "$HEALTH_URL" >/dev/null 2>&1 && return 0; done; return 1; }
# 포트를 LISTEN 중인 프로세스가 있으면 서버가 살아 있다(바쁘거나 기동 중). `bun run dev` 는 restart 로 그 서버를 죽이므로 띄우지 않는다.
port_listening() { lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t >/dev/null 2>&1; }

healthy && exit 0
healthy_patient && exit 0
port_listening && exit 0
```

남은 구멍: 서버가 LISTEN 은 하지만 완전히 멈춘(hang) 경우 자동 복구되지 않는다. 그 경우는 사람이 `bun run dev` 로 다시 띄운다. 이 스크립트는 지금 레포에 없고 개인 `~/.claude/scripts/` 에만 있다(6절 P2).

## 6. 개선 과제

| 우선 | 과제 | 내용 | 완료 기준 |
|---|---|---|---|
| P1 | 자동 기동 경로에서 restart 쓰지 않기 | 자동 기동은 "없으면 띄우고 있으면 아무것도 안 함" 이어야 한다. `dev`(restart) 와 분리된 진입점(예: `bun run ensure` = 빌드 산출물이 최신이면 빌드 생략 + `start`, 이미 LISTEN 이면 no-op)을 만든다 | 서버가 떠 있는 동안 ensure 를 여러 세션이 동시에 불러도 서버 PID 가 바뀌지 않는다 |
| P1 | 서버 차원 단일 기동 락 | `start`/`restart` 가 PID 파일·포트 외에 기동 중 락을 잡아, 기동 중인 다른 인스턴스가 있으면 기다리거나 물러난다. 기동 중인 서버를 다른 restart 가 죽이지 않는다 | `dev` 두 개를 동시에 실행해도 최종 서버 하나, 중간 Force kill 없음 |
| P1 | 이벤트 루프 지연 측정·원인 제거 | 4.3 후보를 계측으로 가린다. 루프 지연 지표를 `/health` 또는 `/api/...` 에 노출하면 ensure·대시보드가 "바쁨" 과 "죽음" 을 구분할 수 있다 | 부하 시간대(동시 세션 수십 개)에도 `/health` p99 < 200ms |
| P2 | `web:build` 매번 하지 않기 | dist 가 소스보다 새로우면 건너뛴다. 재기동 비용·CPU 를 줄인다 | 변경 없는 재기동에서 web:build 생략 |
| P2 | ensure 스크립트를 레포에서 관리 | `~/.claude/scripts/spyglass-ensure.sh` 를 레포(예: `hooks/` 또는 `scripts/`)로 옮기고 설치 가이드·`doctor` 가 설치·갱신하게 한다. 5절 판정 로직 포함 | 새 환경에서 설치만으로 같은 스크립트가 깔린다 |
| P2 | 메모리 추이 확인 | 수 시간 RSS 추이, 힙 스냅샷으로 누수 여부 판정 | 누수면 원인 수정, 아니면 상한 근거 문서화 |
| P3 | `markBootstrapComplete()` 연결 | cold rebuild 완료 지점에서 호출하거나, 안 쓰면 필드·UI 참조 정리 | `bootstrap_completed_at` 이 채워지거나 제거됨 |
| P3 | 수집 훅 프로세스 비용 | 이벤트마다 bash+python 기동을 줄인다(단일 실행 파일, 배치 전송 등) | 이벤트당 프로세스 수 감소 측정 |

## 7. 재현·확인 명령

```bash
# 재시작 이력
grep "down → bun run dev" ~/.claude/logs/spyglass-autostart.log | tail -20
grep -n -E "SIGTERM|Force killing|Killed: 9|Failed to start|EPERM" ~/.claude/logs/spyglass-autostart-server.log | tail -40

# 서버 상태
cat ~/.spyglass/run/server.json
lsof -nP -iTCP:45277 -sTCP:LISTEN
ps -o pid,pcpu,rss,etime -p "$(lsof -nP -iTCP:45277 -sTCP:LISTEN -t)"
for i in $(seq 1 20); do curl -s -m 5 -o /dev/null -w "%{time_total}\n" http://localhost:45277/health; sleep 1; done

# 연결·처리량
lsof -nP -p "$(lsof -nP -iTCP:45277 -sTCP:LISTEN -t)" -iTCP -sTCP:ESTABLISHED | wc -l
sqlite3 -readonly "file:$HOME/.spyglass/spyglass.db?mode=ro" \
  "select count(*) from requests where timestamp > (strftime('%s','now')-1800)*1000;"

# 그래프 동기화 밀림
cat ~/.spyglass/graph/sync_state.json
sqlite3 -readonly "file:$HOME/.spyglass/spyglass.db?mode=ro" "select max(id), sum(dead) from kuzu_outbox;"
```

재현(4.2): 서버가 떠 있는 상태에서 다른 터미널 두 곳에서 거의 동시에 `bun run dev` 를 실행하면, 하나가 띄운 서버를 다른 하나의 restart 가 내리는 것을 서버 로그로 볼 수 있다. 운영 데이터가 아닌 샌드박스 HOME 에서 할 것.
