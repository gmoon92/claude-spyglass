# packages/storage — 저장소 불변식 (작업 전 읽을 것)

저장소 용량·안전 규칙은 문서가 아니라 **테스트가 강제**한다. 아래 테스트가 실패하면 규칙을 어긴 것이다. 고치기 전에 이유를 이해할 것.

## 불변식 → 지키는 테스트

| 규칙 | 테스트 | 실패하면 |
|---|---|---|
| 모든 TEXT/BLOB 컬럼은 저장 정책을 가진다(본문은 codec·CAS 경유, 평문 직접 저장 금지) | `src/__tests__/content-columns.test.ts` | `src/content-columns.ts` `CONTENT_COLUMNS` 에 정책 등록. 본문이면 codec 또는 CAS |
| 요청 1건당 관리 오버헤드(행·목록·인덱스) ≤ 2KB, 반복 본문은 한 번만 | `src/__tests__/storage-budget.test.ts` | 새 컬럼·인덱스·manifest 형식이 요청당 비용을 키웠는지 `dbstat` 으로 확인 |
| 마이그레이션은 재실행해도 결과가 같다(버전 후퇴 복구 경로) | `src/__tests__/migration-074-075-cas-compaction.test.ts` | 테이블 재생성·id 재부여처럼 두 번 돌면 결과가 바뀌는 문장 금지 |
| auto_vacuum 은 실제로 INCREMENTAL 이 된다 | `src/__tests__/vacuum-conversion.test.ts` | `runtime/vacuum.ts` — PRAGMA 는 같은 연결에서 VACUUM 직전에 |
| 테스트는 실제 `~/.spyglass` 에 닿지 않는다 | `src/__tests__/test-isolation.test.ts` | 패키지 `bunfig.toml` 의 preload(`scripts/test-isolate-home.ts`) 확인 |

## 대용량 본문 쓰기 경로 (단일 게이트)

- TEXT 본문: `payload-codec.ts` `encodeText` (zstd-b64 / aes256gcm)
- 반복되는 본문·조각: `artifacts/artifact-store.ts` `SqliteArtifactStore` (내용 주소 + zstd + ref_count)
  - proxy 대화 조각: `queries/proxy-payload.ts` `storeProxyPayloadChunks` → `proxy_requests.payload_manifest`
  - system-reminder: `queries/system-reminder.ts` `storeSystemReminder` → `proxy_requests.system_reminder_ref`
- artifact 를 참조하는 새 컬럼을 만들면 `queries/session/retention.ts` 1b 의 ref_count 차감에도 넣는다.

## 용량 측정

- 테이블·인덱스별: `sqlite3 -readonly ~/.spyglass/spyglass.db "SELECT name, SUM(pgsize)/1048576.0 FROM dbstat GROUP BY name ORDER BY 2 DESC"`
- 컬럼 상한 위반: `checkContentColumnLimits(db)` (`src/content-columns.ts`)
- 경과·결정: `docs/storage-profiler-findings.md`, `docs/storage-capacity-2-adr.md`

> 같은 내용이 로컬 `packages/storage/CLAUDE.md` 로도 있다(저장소 정책상 CLAUDE.md 는 추적하지 않음).
