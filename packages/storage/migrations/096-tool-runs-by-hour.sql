-- =============================================================================
-- 096 — 도구 실행의 시간 합계 tool_runs_by_hour
-- =============================================================================
-- 배경: 도구 탭은 볼 때마다 기간의 도구 행을 모두 올려 센다. 좁은 사본(092)으로도 기간과 기록이 늘면 함께 느려진다.
--
-- 값: tool_calls 를 (정각, 세션, 도구, 종류)로 더한 것이다. 읽을 때 세션으로 프로젝트를 푼다. project_name 은 세션 행이 지워진 뒤에 쓴다.
--   durations 는 실행 시간(ms, 0 보다 큰 것)을 작은 것부터 4바이트씩 이어 붙인 것이다. 중앙값·P95 를 어림하지 않고 그대로 낸다.
--   토큰은 그 시간 안에서 응답마다 한 번 더한다(같은 응답의 도구 행은 같은 토큰을 갖는다). 앞 시간에도 행이 있는 응답은 그 직전 행의
--   시각과 더한 값을 carried 에 적어 둔다. 읽는 쪽이 직전 행이 기간 안에 있을 때만 뺀다 — 한 응답이 몇 시간에 걸쳐도, 기간이 그 가운데서
--   시작해도 맞다.
--   failures 는 도구 실패(claude_events 의 PostToolUseFailure. 사용자가 멈춘 것은 뺀다) 수다. 실패한 호출은 tool_calls 에 행이 없으므로
--   실패만 있는 도구는 runs = 0 인 줄이 된다. 그 payload 는 넓고 암호문일 수도 있어 색인 대신 여기에 센다.
--
-- 갱신: 트리거는 바뀐 정각만 recount_queue(094, kind = 'tools')에 적는다. 그 시간을 통째로 다시 세는 일은 서버가 뒤에서 한다
--   (queries/request/tool-hours.ts). 표시가 남은 시간은 조회가 tool_calls 에서 세므로 늦어도 값은 맞다. 끝나지 않은 지금 시간도 그렇다.
--   092 의 트리거가 고칠 때 지우고 다시 넣으므로 넣기·지우기만 본다.
-- 보존: 원본이 지워져도 남는다(요약 보존 기간). 정리가 지우는 행은 다시 셀 것으로 적지 않는다. 경계는 metadata 의 tool_hours_kept_from 이고,
--   정리(session/retention.ts)가 지우기 전에 적는다. 5.3.3 으로 되돌린 동안에는 경계 없이 지우므로 하루 넘은 행의 삭제도 적지 않는다 —
--   적으면 다시 올렸을 때 지워진 날이 0 이 된다. 보존 기간은 하루보다 짧을 수 없고, 하루 넘은 도구 행을 지우는 것은 정리뿐이다.
--
-- 재실행 안전: IF NOT EXISTS, DROP TRIGGER IF EXISTS, INSERT OR IGNORE.
-- =============================================================================

CREATE TABLE IF NOT EXISTS tool_runs_by_hour (
    hour            INTEGER NOT NULL, -- 정각(UTC, ms)
    session_id      TEXT NOT NULL,
    tool_name       TEXT NOT NULL,    -- '' = 이름 없는 행. 전체 토큰에만 든다
    tool_detail     TEXT NOT NULL,    -- Agent·Skill 의 종류. 없으면 ''
    project_name    TEXT,             -- 센 때의 이름
    runs            INTEGER NOT NULL,
    durations       BLOB NOT NULL,
    low_runs        INTEGER NOT NULL, -- tokens_confidence = 'low'
    error_runs      INTEGER NOT NULL, -- tokens_confidence = 'error'
    tokens          INTEGER NOT NULL, -- (도구·종류, 응답)마다 이 시간에 한 번
    token_runs      INTEGER NOT NULL, -- 위에 더한 응답 수
    response_tokens INTEGER NOT NULL, -- 응답마다 이 시간에 한 번 — 전체 대비 비중의 분모
    carried         TEXT,             -- [[직전 행의 시각, tokens, token_runs, response_tokens 에서 뺄 값], …]. 없으면 NULL
    failures        INTEGER NOT NULL,
    PRIMARY KEY (hour, session_id, tool_name, tool_detail)
) WITHOUT ROWID;

-- 같은 응답의 다른 행을 찾는 색인. 식은 queries/request/response-key.ts 의 RESPONSE_KEY_EXPR 과 같아야 쓰인다.
CREATE INDEX IF NOT EXISTS idx_tool_calls_response ON tool_calls(CASE
    WHEN COALESCE(api_request_id, '') <> ''
      THEN 'id|' || session_id || '|' || api_request_id
    WHEN COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0)
         + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0
      THEN 'u|' || session_id || '|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0)
           || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)
    ELSE 'row|' || id
  END, timestamp);

-- 같은 응답의 행이 뒤 시간에도 있으면 그 시간의 carried 도 달라지므로 함께 적는다.
-- 조건 끝의 CASE 는 괄호로 감싼다 — 마이그레이터가 「END 와 세미콜론」을 트리거의 끝으로 본다.
DROP TRIGGER IF EXISTS trg_tool_hours_after_insert;
CREATE TRIGGER trg_tool_hours_after_insert
AFTER INSERT ON tool_calls
BEGIN
  INSERT OR IGNORE INTO recount_queue (kind, session_id, item) VALUES ('tools', '', CAST(NEW.timestamp / 3600000 * 3600000 AS TEXT));
  INSERT OR IGNORE INTO recount_queue (kind, session_id, item)
  SELECT 'tools', '', CAST(timestamp / 3600000 * 3600000 AS TEXT) FROM tool_calls
   WHERE timestamp >= NEW.timestamp / 3600000 * 3600000 + 3600000 AND CASE
    WHEN COALESCE(api_request_id, '') <> ''
      THEN 'id|' || session_id || '|' || api_request_id
    WHEN COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0)
         + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0
      THEN 'u|' || session_id || '|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0)
           || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)
    ELSE 'row|' || id
  END = (CASE
    WHEN COALESCE(NEW.api_request_id, '') <> ''
      THEN 'id|' || NEW.session_id || '|' || NEW.api_request_id
    WHEN COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0)
         + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0
      THEN 'u|' || NEW.session_id || '|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0)
           || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0)
    ELSE 'row|' || NEW.id
  END);
END;

DROP TRIGGER IF EXISTS trg_tool_hours_after_delete;
CREATE TRIGGER trg_tool_hours_after_delete
AFTER DELETE ON tool_calls
WHEN OLD.timestamp >= COALESCE((SELECT CAST(value AS INTEGER) FROM metadata WHERE key = 'tool_hours_kept_from'), 0)
  AND OLD.timestamp >= (CAST(strftime('%s', 'now') AS INTEGER) - 86400) * 1000
BEGIN
  INSERT OR IGNORE INTO recount_queue (kind, session_id, item) VALUES ('tools', '', CAST(OLD.timestamp / 3600000 * 3600000 AS TEXT));
  INSERT OR IGNORE INTO recount_queue (kind, session_id, item)
  SELECT 'tools', '', CAST(timestamp / 3600000 * 3600000 AS TEXT) FROM tool_calls
   WHERE timestamp >= OLD.timestamp / 3600000 * 3600000 + 3600000 AND CASE
    WHEN COALESCE(api_request_id, '') <> ''
      THEN 'id|' || session_id || '|' || api_request_id
    WHEN COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0)
         + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0
      THEN 'u|' || session_id || '|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0)
           || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)
    ELSE 'row|' || id
  END = (CASE
    WHEN COALESCE(OLD.api_request_id, '') <> ''
      THEN 'id|' || OLD.session_id || '|' || OLD.api_request_id
    WHEN COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0)
         + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0
      THEN 'u|' || OLD.session_id || '|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0)
           || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    ELSE 'row|' || OLD.id
  END);
END;

DROP TRIGGER IF EXISTS trg_tool_hours_after_failure;
CREATE TRIGGER trg_tool_hours_after_failure
AFTER INSERT ON claude_events
WHEN NEW.event_type = 'PostToolUseFailure'
BEGIN
  INSERT OR IGNORE INTO recount_queue (kind, session_id, item) VALUES ('tools', '', CAST(NEW.timestamp / 3600000 * 3600000 AS TEXT));
END;

DROP TRIGGER IF EXISTS trg_tool_hours_after_failure_delete;
CREATE TRIGGER trg_tool_hours_after_failure_delete
AFTER DELETE ON claude_events
WHEN OLD.event_type = 'PostToolUseFailure'
  AND OLD.timestamp >= COALESCE((SELECT CAST(value AS INTEGER) FROM metadata WHERE key = 'tool_hours_kept_from'), 0)
  AND OLD.timestamp >= (CAST(strftime('%s', 'now') AS INTEGER) - 86400) * 1000
BEGIN
  INSERT OR IGNORE INTO recount_queue (kind, session_id, item) VALUES ('tools', '', CAST(OLD.timestamp / 3600000 * 3600000 AS TEXT));
END;

-- 이미 있는 시간은 모두 셀 것으로 적어 둔다. 행을 다 읽지 않고 시간마다 첫 행만 찾아 건너뛴다(부팅을 막지 않게).
WITH RECURSIVE hours(hour) AS (
  SELECT (SELECT MIN(timestamp) FROM tool_calls) / 3600000 * 3600000
  UNION ALL
  SELECT (SELECT MIN(timestamp) FROM tool_calls WHERE timestamp >= hours.hour + 3600000) / 3600000 * 3600000
    FROM hours WHERE hours.hour IS NOT NULL
)
INSERT OR IGNORE INTO recount_queue (kind, session_id, item)
SELECT 'tools', '', CAST(hour AS TEXT) FROM hours WHERE hour IS NOT NULL;

INSERT OR IGNORE INTO recount_queue (kind, session_id, item)
SELECT DISTINCT 'tools', '', CAST(timestamp / 3600000 * 3600000 AS TEXT) FROM claude_events WHERE event_type = 'PostToolUseFailure';
