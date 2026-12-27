-- =============================================================================
-- 092 — 도구 집계용 좁은 표 tool_calls
-- =============================================================================
-- 배경:
--   도구별 통계와 실행 시간은 끝난 도구 행마다 requests 의 넓은 행을 하나씩 찾아 읽었다. 파일 캐시가 비어 있으면
--   7일 집계 하나가 2.3초, 전체 기간은 4.6초 걸렸고 그동안 서버가 멈췄다(3GB 사본, 도구 행 11.9만).
--
-- 값:
--   끝난 도구 행(type='tool_call', event_type 이 NULL 또는 'tool')에서 집계에 쓰는 열만 시각순으로 모은 사본이다.
--   합계가 아니라 행을 둔다 — P95, 응답마다 첫 행만 세는 토큰, 30분 같은 임의 기간, 프로젝트 걸기가 원래 값을 필요로 한다.
--   같은 사본에서 7일 0.16초, 전체 0.34초. 크기는 32MB.
--
-- 갱신: 아래 트리거 3개가 requests 와 맞춘다. requests 를 새로 만드는 마이그레이션은 트리거도 다시 만들어야 한다.
--
-- 채우기: 여기서는 빈 표만 만들고(부팅을 막지 않게) 지난 행은 서버가 뒤에서 최신부터 채운다(queries/request/tool-calls.ts).
--   metadata 의 tool_calls_covered_from 이 어디까지 채웠는지다. 그보다 앞 기간은 requests 에서 센다.
--   행이 없는 새 DB 는 채울 것이 없으므로 바로 0(모두 채움)으로 둔다.
--
-- 재실행 안전: IF NOT EXISTS, DROP TRIGGER IF EXISTS, INSERT OR IGNORE.
-- =============================================================================

CREATE TABLE IF NOT EXISTS tool_calls (
    timestamp             INTEGER NOT NULL,
    id                    TEXT NOT NULL,
    session_id            TEXT,
    event_type            TEXT,
    tool_name             TEXT,
    tool_detail           TEXT, -- Agent·Skill 만: 도구 탭이 종류·이름마다 행을 나눈다. 다른 도구의 경로·명령은 담지 않는다
    duration_ms           INTEGER,
    tokens_confidence     TEXT,
    api_request_id        TEXT,
    tokens_input          INTEGER,
    tokens_output         INTEGER,
    cache_creation_tokens INTEGER,
    cache_read_tokens     INTEGER,
    PRIMARY KEY (timestamp, id)
) WITHOUT ROWID;

DROP TRIGGER IF EXISTS trg_tool_calls_after_request_insert;
CREATE TRIGGER trg_tool_calls_after_request_insert
AFTER INSERT ON requests
WHEN NEW.type = 'tool_call' AND (NEW.event_type IS NULL OR NEW.event_type = 'tool')
BEGIN
  INSERT INTO tool_calls (timestamp, id, session_id, event_type, tool_name, tool_detail, duration_ms, tokens_confidence,
    api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
  VALUES (NEW.timestamp, NEW.id, NEW.session_id, NEW.event_type, NEW.tool_name,
    CASE WHEN NEW.tool_name IN ('Agent', 'Skill') THEN NEW.tool_detail END, NEW.duration_ms, NEW.tokens_confidence,
    NEW.api_request_id, NEW.tokens_input, NEW.tokens_output, NEW.cache_creation_tokens, NEW.cache_read_tokens);
END;

-- 도구 호출은 pre_tool 로 들어와 끝나면 같은 행이 'tool' 로 바뀐다 — 대부분의 행이 이 트리거로 들어온다.
DROP TRIGGER IF EXISTS trg_tool_calls_after_request_update;
CREATE TRIGGER trg_tool_calls_after_request_update
AFTER UPDATE OF id, timestamp, session_id, type, event_type, tool_name, tool_detail, duration_ms, tokens_confidence,
  api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON requests
WHEN OLD.type = 'tool_call' OR NEW.type = 'tool_call'
BEGIN
  DELETE FROM tool_calls WHERE timestamp = OLD.timestamp AND id = OLD.id;
  INSERT INTO tool_calls (timestamp, id, session_id, event_type, tool_name, tool_detail, duration_ms, tokens_confidence,
    api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
  SELECT NEW.timestamp, NEW.id, NEW.session_id, NEW.event_type, NEW.tool_name,
    CASE WHEN NEW.tool_name IN ('Agent', 'Skill') THEN NEW.tool_detail END, NEW.duration_ms, NEW.tokens_confidence,
    NEW.api_request_id, NEW.tokens_input, NEW.tokens_output, NEW.cache_creation_tokens, NEW.cache_read_tokens
  WHERE NEW.type = 'tool_call' AND (NEW.event_type IS NULL OR NEW.event_type = 'tool');
END;

DROP TRIGGER IF EXISTS trg_tool_calls_after_request_delete;
CREATE TRIGGER trg_tool_calls_after_request_delete
AFTER DELETE ON requests
WHEN OLD.type = 'tool_call'
BEGIN
  DELETE FROM tool_calls WHERE timestamp = OLD.timestamp AND id = OLD.id;
END;

INSERT OR IGNORE INTO metadata (key, value)
SELECT 'tool_calls_covered_from', '0' WHERE NOT EXISTS (SELECT 1 FROM requests);
