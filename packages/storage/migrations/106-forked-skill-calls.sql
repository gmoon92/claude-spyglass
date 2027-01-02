-- =============================================================================
-- 106 — 갈라 실행된(forked) 스킬을 부른 것: forked_skill_calls
-- =============================================================================
-- 배경: 갈라 실행된 스킬은 도구 훅(PreToolUse, PostToolUse)이 오지 않아 requests 에 없고, 묶음 이벤트(PostToolBatch)의 결과 글에만 남는다.
--   requests 에 넣으면 도구 횟수, 오류율, 걸린 시간이 함께 바뀐다. 그래서 따로 적고 문서의 부른 수와 사용된 날에만 더한다.
--
-- 값(적는 규칙은 server hook/forked-skills.ts 에 있다):
--   called_at    결과가 온 때. 부른 때와 걸린 시간은 적혀 있지 않아 모른다.
--   in_requests  1 = 같은 호출이 requests 에도 들어와 거기서 센다. 읽는 쪽은 0 인 것만 센다.
--   project_name 적을 때 베낀다. 대화는 30일 뒤 지워진다.
--   turn_hit_summary.forked  1 = 이 판정의 called 는 갈라 부른 것뿐이다. 글이 그 대화에 실리지 않아 뒤 차례의 근거가 아니다.
--
-- 갱신: 아래 트리거 둘의 조건은 073 이 calls 를 올리는 조건과 같아야 한다. 다르면 두 번 세거나 빠진다.
-- 보존: 365일(queries/session/retention.ts pruneSummaryTables).
-- 재실행 안전: IF NOT EXISTS, ADD COLUMN 중복은 migrator 가 건너뛴다. 옛 판은 이 표와 칸을 모르고 지나간다.
-- =============================================================================

CREATE TABLE IF NOT EXISTS forked_skill_calls (
  tool_use_id  TEXT PRIMARY KEY,
  session_id   TEXT    NOT NULL,
  turn_id      TEXT,
  project_name TEXT,
  called_at    INTEGER NOT NULL,
  name         TEXT    NOT NULL,
  in_requests  INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_forked_skill_calls_at ON forked_skill_calls(called_at);

CREATE TRIGGER IF NOT EXISTS trg_forked_skill_after_insert_tool
AFTER INSERT ON requests
WHEN NEW.tool_name IN ('Skill', 'Agent') AND NEW.tool_detail IS NOT NULL
 AND (NEW.event_type IS NULL OR NEW.event_type != 'pre_tool')
BEGIN
  UPDATE forked_skill_calls SET in_requests = 1 WHERE tool_use_id = NEW.tool_use_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_forked_skill_after_update_tool
AFTER UPDATE OF event_type ON requests
WHEN OLD.event_type = 'pre_tool' AND NEW.event_type = 'tool'
 AND NEW.tool_name IN ('Skill', 'Agent') AND NEW.tool_detail IS NOT NULL
BEGIN
  UPDATE forked_skill_calls SET in_requests = 1 WHERE tool_use_id = NEW.tool_use_id;
END;

ALTER TABLE turn_hit_summary ADD COLUMN forked INTEGER;
