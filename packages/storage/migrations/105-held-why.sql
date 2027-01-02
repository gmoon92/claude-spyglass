-- =============================================================================
-- 105 — 보류한 까닭(turn_hit_summary.held_why)
-- =============================================================================
-- 배경: 앞서 부른 문서도 대화가 압축되면 아직 실려 있는지 모를 때가 있다. 그것은 놓침으로 세지 않고 보류한다.
--   보류에는 누가 보냈는지 모르는 것과 저장소를 못 정한 것도 있어 까닭을 가른다.
--
-- 값: 'compacted' = 압축되어 실려 있는지 모른다. 그 밖은 NULL. verdict 가 'held' 일 때만 뜻이 있다 — 옛 판이 같은 행을 다시 판정하면
--   verdict 만 바뀌고 이 칸은 남는다.
-- 지난 판정: 스냅숏 표지를 지워 server docs-health/turn-snapshot.ts 가 켠 뒤에 다시 셈하게 한다. 저장된 요청과 이벤트는 바꾸지 않는다.
-- 재실행 안전: ADD COLUMN 중복은 migrator 가 건너뛴다. 옛 판은 이 칸을 모르고 지나간다.
-- =============================================================================

ALTER TABLE turn_hit_summary ADD COLUMN held_why TEXT;

DELETE FROM metadata WHERE key IN ('turn_hit_summary.backfilled_at', 'turn_hit_summary.snapshot_to');
