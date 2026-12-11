-- =============================================================================
-- 085 — 도구가 넣은 프롬프트를 자동 턴으로 다시 분류 (5.1, 기획 hitrate-plan 1절 1번)
-- =============================================================================
-- 배경:
--   DF3 출처 분류(server hook/prompt-origin.ts)가 `orca orchestration check` 명령이 든 프롬프트(메인 세션·Orca 가 워커에
--   넣은 "메일함에 새 메일(…)이 있다. orca orchestration check 로 읽고…" 같은 지시)를 사람으로 셌다. 규칙을 고쳤으니
--   이미 저장된 출처도 다시 매긴다. 분류는 TS 함수라 SQL 로는 못 한다 → 출처를 NULL(미분류)로 되돌리면 서버 시작 때
--   도는 배경 채우기(hook/prompt-origin-backfill.ts)가 새 규칙으로 다시 매긴다. 그동안 읽는 쪽은 NULL 행을 같은 분류기로
--   본다(hit-rate events·match-inputs) — 결과는 채우기 전후가 같다.
--
-- 대상: 사람으로 저장된 프롬프트 중 미리보기에 알림·명령이 있을 수 있는 행만.
--   - 평문 미리보기: 'orchestration' 이 든 행(알림 문장·명령 모두 이 낱말을 품는다).
--   - 압축·암호화 미리보기(preview_algo 있음): SQL 로 못 읽으니 모두 — 다시 매겨도 사람 글은 사람 그대로다.
--
-- 턴 단위 히트 요약(080, E4): 다시 분류로 묶음 경계가 바뀌므로 스냅숏 표지를 지워 다음 유지보수가 보존 기간 전체를
--   다시 판정하게 한다(docs-health/turn-snapshot.ts 첫 실행 경로). 자동이 된 턴을 머리로 한 옛 요약 행은 배경 채우기가
--   그 턴을 자동으로 매길 때 지운다. 보존 기간(원본 30일)을 지나 원본이 없는 요약 행은 다시 매길 수 없어 그대로 둔다.
-- 재실행 안전: 다시 돌아도 같은 행을 NULL 로 되돌릴 뿐이고 채우기가 같은 값을 다시 쓴다.
-- =============================================================================

UPDATE requests
   SET prompt_origin = NULL
 WHERE type = 'prompt'
   AND prompt_origin = 'human'
   AND (preview_algo IS NOT NULL OR preview LIKE '%orchestration%');

DELETE FROM metadata WHERE key IN ('turn_hit_summary.backfilled_at', 'turn_hit_summary.snapshot_to');
