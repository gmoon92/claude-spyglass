# ADR — 저장 용량 2차: 구조 가드 + CAS 오버헤드 제거 (2026-12-07)

> 상위: [`storage-evolution-roadmap.md`](./storage-evolution-roadmap.md) · 측정: [`storage-profiler-findings.md`](./storage-profiler-findings.md) §7

## Context

Phase 0~7(측정 → 조각 단위 CAS → 압축 → Archive) 이후 운영 DB 가 627MB 로 다시 커졌다. 테이블별로 재보니 원인은
CAS 본문이 아니라 **CAS 를 관리하는 비용**과 **게이트 밖 컬럼**이었다.

| 대상 | 크기 | 원인 |
|---|---|---|
| `proxy_requests.system_reminder` | 160MB | 요청마다 같은 주입문(평균 27KB)을 평문 저장, 96% 중복. v21(05-02) 컬럼이라 codec(05-31) 대상 목록에서 빠짐 |
| `proxy_request_chunks` + 인덱스 2개 | 344MB | 조각 1개당 1행(141만 행). 본문(artifacts 66MB)의 5배 |
| `kuzu_outbox` | 4.5MB(증가 중) | 그래프 반영 뒤에도 지우지 않음 |
| `auto_vacuum` | NONE | 065 의 PRAGMA 가 다른 연결이라 무효 + NONE 은 freelist 작으면 전환 시도 안 함 |

공통 원인: "대용량 본문은 게이트를 거친다", "측정은 전체를 본다", "꺼진 기능은 켤 조건을 추적한다"가 **문서·메모리에만** 있었다.

## 결정

### B1. 규칙을 테스트로 강제한다
- `content-columns.ts` 레지스트리 + `content-columns.test.ts`: 미등록 TEXT/BLOB 컬럼이 생기면 실패.
- `storage-budget.test.ts`: 실제 저장 경로로 append 대화 60건을 쌓아 요청당 관리 오버헤드 ≤ 2KB(수정 전 36.9KB → 후 1.1KB).
- `packages/storage/CLAUDE.md` 는 규칙을 다시 쓰지 않고 테스트를 가리킨다.

### B2. 조각 목록을 요청당 1행으로 (Migration 074, manifest `chunks/v2`)
- `proxy_requests.payload_manifest` = 조각 순서대로의 `artifacts.id` 를 쉼표로 이은 TEXT. 펼칠 때는 `json_each`.
- `artifacts.id` 는 **컬럼 값**(VACUUM 에도 불변)이고 새 id 는 `artifact_id_seq`(AUTOINCREMENT)에서 받는다 — GC 로 지운 id 를 재사용하지 않아 캐시·manifest 가 엉뚱한 본문을 읽지 않는다.
- 테이블 재생성 방식은 **기각**: migrator 의 버전 후퇴 복구 경로에서 다시 돌면 id 가 새로 매겨져 manifest 가 깨진다(테스트로 발견).

### B3. system_reminder 를 CAS 로 (Migration 075)
- 별도 테이블 대신 `artifacts` 재사용 — 압축·중복 제거·ref_count GC 를 그대로 쓰고 게이트를 하나로 유지.
- `createProxyRequest` 인터페이스는 그대로, 저장소 안에서 CAS 로 보낸다(호출자 무변경). 읽기는 `resolveSystemReminders`.
- SQLite 에 SHA-256 이 없어 기존 행 이관은 서버 기동 시 1회(`migrateSystemRemindersToCas`, metadata 키).

### B4. VACUUM 전환을 실제로 일어나게
- NONE 이면 freelist 크기와 무관하게 1회 `convert`, `PRAGMA auto_vacuum = INCREMENTAL` 은 같은 연결에서 VACUUM 직전.

### B5. 작은 누수 2건
- transcript 백필이 보존 기간 밖 메시지를 매 Stop 마다 재삽입 → 건너뜀.
- `kuzu_outbox`: id ≤ cursor 이고 보존 기간 밖인 행 정리(dead 는 남김).

### B6. 테스트 격리
- 모든 bun test 패키지에 HOME 을 임시 폴더로 바꾸는 preload. 사고: 격리 전 storage-graph·server 테스트가 실제 운영 DB 를 열어,
  병합 전 브랜치의 074·075 가 운영 DB 에 적용됐다(2026-12-07 22:26, proxy 기록 약 70초 누락, 데이터 손상 없음 — 4,902건 재조립·reminder 해시 전수 일치 확인).

## 결과 — 전/후 실측 (2026-12-07)

### 측정 방법

- 데이터: 운영 DB 를 마이그레이션 **직전**에 뜬 복사본(proxy 4,931건, `user_version=73`) 두 벌.
- 전: 예전 코드(`742d743`)로 그대로, 후: 새 코드로 074·075 마이그레이션 + reminder 이관 후. 같은 머신(Apple Silicon), 같은 작업.
- 스크립트가 순서대로: VACUUM 후 크기 → 같은 300건 원문 재조립 → 실제 대화 50건을 새 요청으로 다시 저장 → CAS 통계 5회 →
  요청 많은 세션 5개 턴 조회 → 가장 오래된 5일치 보존 기간 정리.

### 용량

| 항목 | 전 | 후 | 변화 |
|---|---|---|---|
| DB 크기 (VACUUM 후) | 613.9MB | **142.1MB** | −77% |
| `proxy_requests` | 173.2MB | 20.0MB | −88% |
| 조각 목록 + 인덱스 2개 | 320.7MB | 0 (manifest 는 `proxy_requests` 안 ~7.5MB) | −98% |
| `artifacts` (본문) | 65.9MB | 68.4MB | +2.5MB (reminder 170종) |
| **새 요청 1건당 증가량** | **65.8KB** | **1.8KB** | **36분의 1** |
| 하루 증가 추정 (요청 1,531건/일, 11-24 실측 피크) | ~98MB/일 | ~2.7MB/일 | 30일 보존 기준 정상 상태 ~2.9GB → ~0.1GB |
| `auto_vacuum` | 0 (빈 공간 회수 안 됨) | 2 (일일 정리마다 회수) | |
| 운영 DB 파일 | 627MB (사고 시점 704MB) | **153MB** | −76% |

### 성능

| 작업 | 전 avg / p95 | 후 avg / p95 | 변화 |
|---|---|---|---|
| 요청 1건 저장(proxy 응답 후 기록) | 19.04 / 47.83ms | **5.37 / 15.06ms** | 3.5배 빠름 — 이미 있는 조각은 재인코딩하지 않고, 조각마다 행을 쓰지 않음 |
| 원문 재조립 1건(대화 보기) | 5.42 / 12.93ms | 4.11 / 9.36ms | −24% — 조각 일괄 로드 |
| CAS 통계(설정 > 저장소 패널) | 323.3 / 342.7ms | **33.8 / 35.8ms** | 9.5배 — 조각 목록 조인 대신 ref_count 합 |
| 세션 턴 조회(5개 세션) | 4.83 / 12.70ms | 3.51 / 8.85ms | −27% |
| 보존 기간 정리(5일치) | 911ms | **129ms** | 7배 |

### 1회성 비용

- 074 마이그레이션 5.3초(141만 행 → 요청당 1행), reminder 이관 0.44초(4,568행), 직후 VACUUM 약 1.3초.
- 운영 적용: 서버 기동 시 1회. 이후 추가 비용 없음.

### 무손상 검증

이관 전 복사본(4,902건)과 이관 후 운영 DB 를 행별로 비교 — payload 재조립·system_reminder 원문 SHA-256 **전수 일치**.

### 측정에서 빠진 것

- 동시 쓰기 부하(여러 세션이 동시에 요청)는 재지 않았다. 쓰기 경로가 짧아져 나빠질 이유는 없지만 수치는 없다.
- `kuzu_outbox` 정리 효과는 다음 일일 정리 후에 확인(보존 기간 밖 2.8만 행 대상).

### B7. proxy 본문을 Archive 로 — 기본 켬, 7일 (2026-12-08 추가)

- 설정: 보존 30일(`SPYGLASS_RETENTION_DAYS`), Archive 경계 7일(`SPYGLASS_ARCHIVE_DAYS`). 값은
  `~/.spyglass/config/spyglass.properties` 한 곳에서 읽는다(환경변수가 우선, `@spyglass/types` settings).
- 옮기는 것은 **본문 조각만**(`archive/archive-proxy-bodies.ts`). proxy_requests 행은 Hot 에 남아 기존 조회는 그대로이고,
  원문을 다시 열 때만 Archive 를 읽는다. 요청 행·이벤트 행 통째 이주는 기본 경로에서 뺐다 — Hot 만 읽는 조회
  (턴·세션 요약·서브에이전트·도구 통계)가 7~30일치를 잃기 때문이다.
- 공유 조각: 옮기는 요청이 쓰는 조각을 그날 Archive 파일에 복사하고 메인 DB 참조 수만 뺀다. 보존 정리(1b)는
  `chunks/v2` 행만 차감해 이중 차감이 없다.
- 형식: UTC 날짜별 SQLite 파일 `<YYYY-MM-DD>.proxy_bodies.db`(조각 id PK, 메인 DB 저장 형태 그대로 — 암호화 시 암호문).
  보존 기간이 지나면 `deleteExpiredArchive` 가 날짜 파일째 지운다.

형식 비교 (운영 DB 복사본, proxy 4,338건 이주, 원문 5,359건 전수 sha256 일치):

| 형식 | 메인 DB | Archive | 옮긴 요청 열기 | 비고 |
|---|---|---|---|---|
| 이주 전 | 148MB | – | 6ms | |
| 날짜별 JSONL+zstd(평문) | 95MB | 24.7MB | warm 1.4ms / cold 130ms | 파일 통째 해제, 4천 건 연속 시 메모리 1.9GB |
| 시간별 JSONL+zstd | 95MB | 44.9MB | 80~88ms | 바쁜 한 시간 파일이 풀면 42MB |
| **날짜별 SQLite(채택)** | **91MB** | 79MB | **평균 5.8ms / p95 13ms** | Hot(6.0ms)과 같음, 이주 1.7초 |

채택 이유: 목적은 메인 DB 를 가볍게 하는 것이고(-39%), 옮긴 원문을 여는 비용이 Hot 과 같아야 한다. 통파일 압축은
디스크가 가장 작지만 요청 하나를 위해 파일 전체를 풀어야 해 상주 서버의 메모리·지연을 감당할 수 없었다.
대가는 디스크 총량 +22MB(조각 단위 압축이라 파일 전체 압축보다 크다).

## 남은 것

- 서버 재시작 후 다음 일일 정리에서 운영 Archive 실측(메인 DB 크기·Archive 폴더 크기)을 이 표에 덧붙인다.
- 일일 정리에서 `checkContentColumnLimits` 결과를 경고로 남기는 것은 후속.
