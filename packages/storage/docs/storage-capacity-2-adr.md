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

## 결과 (운영 DB 실측)

§7 표 참조(`storage-profiler-findings.md`).

## 남은 것

- Archive 이주는 여전히 꺼져 있다(`SPYGLASS_ARCHIVE_DAYS` 미설정). 켤 조건과 proxy CAS 행 이주(ADR A7)를 정해야 한다 —
  꺼진 기능이 문서에만 남아 잊히지 않도록 별도 추적(이슈 등)이 필요하다.
- 일일 정리에서 `checkContentColumnLimits` 결과를 경고로 남기는 것은 후속.
