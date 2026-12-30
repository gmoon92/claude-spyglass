-- =============================================================================
-- 097 — requests.prompt_instruction: 사람이 치지 않은 새 지시의 종류
-- =============================================================================
-- 배경:
--   다른 세션이 보낸 메시지와 예약 실행이 사람 턴(prompt_origin='human')으로 저장됐다. 사람이 친 글이 아니므로 출처는
--   'auto' 가 맞다. 그런데 완료 알림 같은 자동 턴과 달리 하던 일의 이어짐이 아니라 새 지시라서, 히트율 판정에서는 앞 묶음에
--   합치지 않고 새 묶음을 시작해야 한다. 그 구분을 이 열에 둔다.
--
-- 값(server hook/prompt-origin.ts classifyPrompt 가 단일 출처):
--   'peer'      다른 세션이 보낸 메시지
--   'scheduled' CronCreate·ScheduleWakeup 이 등록한 글이 실행됨
--   NULL        그 밖 — prompt_origin 만 본다. 값이 있으면 prompt_origin 은 늘 'auto' 다.
--
-- 과거 행: server hook/prompt-origin-backfill.ts 가 서버 시작 뒤 배경에서 사람 행을 한 번 훑어, 두 종류에 걸리는 행만 고친다.
--   예약 등록 기록은 원본 보존 기간이 지나면 지워지므로 이미 정한 값을 다시 매기지 않는다.
-- 재실행 안전: ADD COLUMN 중복은 migrator 가 건너뛴다.
-- =============================================================================

ALTER TABLE requests ADD COLUMN prompt_instruction TEXT;
