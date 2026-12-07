-- =============================================================================
-- 075 — proxy_requests.system_reminder 를 CAS(artifacts) 참조로 이관
-- =============================================================================
-- 배경 (2026-12-07 운영 실측):
--   system_reminder(user 메시지 안 <system-reminder> 원문 — CLAUDE.md·메모리·규칙 주입)를 요청마다
--   평문 TEXT 로 저장해 160MB. 서로 다른 값은 ~3.5%(96% 중복). v21(2026-05-02)에 생긴 컬럼이라
--   이후(2026-05-31) 만든 payload-codec 게이트의 대상 목록에서 빠졌다.
--
-- 변경:
--   - system_reminder_ref   : artifacts.id (내용 주소 저장 — 같은 reminder 는 한 번만, zstd, ref_count)
--   - system_reminder_bytes : 평문 바이트 수(footprint 집계가 본문을 읽지 않고 크기만 쓰도록)
--   - system_reminder       : retired(content-columns.ts). 새 행은 NULL.
--
-- 기존 행 이관: SQLite 에 SHA-256 이 없어 SQL 로는 할 수 없다. 서버 기동 시
--   storage migrateSystemRemindersToCas 가 metadata 키로 1회 옮기고 원문 컬럼을 NULL 로 비운다.
--   그 전까지 읽기 경로는 system_reminder_ref 가 없으면 원문 컬럼으로 폴백한다.
-- =============================================================================

ALTER TABLE proxy_requests ADD COLUMN system_reminder_ref INTEGER;
ALTER TABLE proxy_requests ADD COLUMN system_reminder_bytes INTEGER;
