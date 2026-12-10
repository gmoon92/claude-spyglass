-- =============================================================================
-- 078 — requests.prompt_origin: 턴 출처(사람/자동) (4.17 DF3, ADR-008 결정 1)
-- =============================================================================
-- 배경:
--   히트율 분모는 "사람이 친 턴" 이다. 그런데 프롬프트 행에는 사람 입력과 자동 입력(백그라운드 작업 알림
--   `<task-notification>`, 오케스트레이션 메일 알림 등)이 섞여 있다 — 샌드박스 사본 1,027행 중 504건이 자동.
--   훅 payload 에 출처 표지가 없어(키: session_id·cwd·prompt 등) 서버가 프롬프트 앞부분 규칙으로 가른다.
--
-- 값(server hook/prompt-origin.ts classifyPromptOrigin 이 단일 출처):
--   'human' | 'auto' | 'unknown'(판정 보류 — 사람으로 세지 않는다, CON-027). NULL = 이 컬럼 이전 행(미분류).
--   프롬프트 행(type='prompt')만 채운다. 다른 행은 늘 NULL.
--
-- 채우기: 새 행은 UserPromptSubmit 핸들러가 저장할 때. 이전 행은 서버 시작 뒤 배경 작업
--   (server hook/prompt-origin-backfill.ts)이 preview 를 TS 로 풀어(평문·zstd·암호화 가능 — SQL 로는 못 푼다)
--   배치로 채운다. 같은 행을 두 번 써도 결과가 같다(CON-028). 보관(archive) 파일로 옮겨진 행은 채우지 않는다.
--
-- 색인: 미분류 프롬프트 행만 담는 부분 색인 — 배경 채우기가 남은 행을 표 전체를 훑지 않고 찾는다.
--   채우기가 끝나면 비어 있어 공간을 거의 쓰지 않는다.
--
-- 재실행 안전: ADD COLUMN 중복은 migrator 가 건너뛰고, 색인은 IF NOT EXISTS.
-- =============================================================================

ALTER TABLE requests ADD COLUMN prompt_origin TEXT;

CREATE INDEX IF NOT EXISTS idx_requests_prompt_origin_pending
  ON requests(timestamp) WHERE type = 'prompt' AND prompt_origin IS NULL;
