-- =============================================================================
-- 094 — 모델 호출 사실 표(api_calls)와 세션·시간 합계(usage_by_session_hour), 다시 셀 것의 대기열(recount_queue)
-- =============================================================================
-- 배경:
--   토큰 숫자는 볼 때마다 requests·proxy_requests 의 행을 모두 올려 같은 응답을 가려냈다(7일 콜드 2.8~3.7초).
--   저장할 때 더해 두는 stats_*_hourly 는 행이 나중에 고쳐지거나 지워지면 원본과 어긋났다.
--
-- 값:
--   api_calls — 모델 호출 하나가 한 행이다. 프록시 기록이 있으면 그것을, 없으면 훅 기록을 쓴다(estimated = 1).
--     ts 는 프록시 기록의 시각, 없으면 가장 이른 훅 행의 시각이다. 그래서 정각·자정을 넘는 응답도 한 칸에만 든다.
--     call_key: 응답 번호 / 번호 없는 훅 행은 'u|' + 토큰 네 값 / 토큰도 없으면 'r|' + 행 id / 번호 없는 프록시 행은 'p|' + 행 id.
--   usage_by_session_hour — api_calls 를 (정각, 세션, 모델, 훅으로 센 것인지)로 더한 것. 겹침은 api_calls 에서 끝나 여기서는 더하기만 한다.
--     원본의 보존 기간이 지나도 남는다(요약 보존 기간).
--   하루 합계 표는 두지 않는다 — 30일이 3천여 행이라 그 자리에서 더해도 1ms 이고, 시간대·프로젝트 이름이 바뀌면 다시 만들어야 한다.
--
-- 갱신: 아래 트리거는 「무엇을 다시 셀지」만 적는다. 세는 일은 서버가 queries/usage/recount.ts 로 뒤에서 한다. 원본에서 다시
--   정하므로 몇 번 해도 값이 같다. requests·proxy_requests 를 새로 만드는 마이그레이션은 트리거도 다시 만들어야 한다.
--
-- 채우기: 여기서는 빈 표만 만든다. metadata 의 api_calls_covered_from 이 어디까지 채웠는지다(0 = 모두). 그보다 앞 기간은
--   원본에서 센다. 행이 없는 새 DB 는 바로 0 이다.
--
-- 재실행 안전: IF NOT EXISTS, DROP TRIGGER IF EXISTS, INSERT OR IGNORE.
-- =============================================================================

CREATE TABLE IF NOT EXISTS api_calls (
    session_id            TEXT NOT NULL, -- '' = 세션을 모르는 프록시 기록
    call_key              TEXT NOT NULL,
    ts                    INTEGER NOT NULL,
    model                 TEXT NOT NULL, -- '' = 모름
    agent_id              TEXT NOT NULL, -- '' = 본 세션. 프록시 기록에는 없어 같은 응답의 훅 행에서 가져온다
    tokens_input          INTEGER NOT NULL,
    tokens_output         INTEGER NOT NULL,
    cache_creation_tokens INTEGER NOT NULL,
    cache_read_tokens     INTEGER NOT NULL,
    estimated             INTEGER NOT NULL, -- 1 = 훅 기록으로 센 것
    is_error              INTEGER NOT NULL, -- 아래 넷은 프록시 기록에만 있다
    response_ms           INTEGER,
    first_token_ms        INTEGER,
    cost_usd              REAL,
    PRIMARY KEY (session_id, call_key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_api_calls_time
  ON api_calls(ts, session_id, model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, estimated);

CREATE INDEX IF NOT EXISTS idx_api_calls_agent ON api_calls(agent_id, ts) WHERE agent_id <> '';

CREATE TABLE IF NOT EXISTS usage_by_session_hour (
    hour                  INTEGER NOT NULL, -- 정각(UTC, ms)
    session_id            TEXT NOT NULL,
    model                 TEXT NOT NULL,
    estimated             INTEGER NOT NULL, -- 훅으로 센 호출은 따로 둔다 — 빼고 셀지는 읽을 때 정한다
    project_name          TEXT, -- 센 때의 이름. 세션 행이 지워진 뒤에 쓴다(요약이 더 오래 남는다)
    calls                 INTEGER NOT NULL,
    errors                INTEGER NOT NULL,
    tokens_input          INTEGER NOT NULL,
    tokens_output         INTEGER NOT NULL,
    cache_creation_tokens INTEGER NOT NULL,
    cache_read_tokens     INTEGER NOT NULL,
    response_ms_sum       INTEGER NOT NULL,
    response_ms_count     INTEGER NOT NULL,
    first_token_ms_sum    INTEGER NOT NULL,
    first_token_ms_count  INTEGER NOT NULL,
    cost_usd              REAL NOT NULL,
    PRIMARY KEY (hour, session_id, model, estimated)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_usage_by_session_hour_session ON usage_by_session_hour(session_id, hour);

CREATE TABLE IF NOT EXISTS recount_queue (
    kind       TEXT NOT NULL, -- 'usage' = api_calls
    session_id TEXT NOT NULL,
    item       TEXT NOT NULL, -- usage: call_key
    PRIMARY KEY (kind, session_id, item)
) WITHOUT ROWID;

-- 번호 있는 훅 행은 네 값 열쇠도 함께 적는다 — 네 값이 같은 번호 없는 행이 이 행 때문에 빠지거나 다시 드러난다.
DROP TRIGGER IF EXISTS trg_usage_after_request_insert;
CREATE TRIGGER trg_usage_after_request_insert
AFTER INSERT ON requests
WHEN NEW.event_type IN ('tool', 'assistant_response')
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(NEW.session_id, ''), CASE WHEN COALESCE(NEW.api_request_id, '') <> '' THEN NEW.api_request_id
    WHEN COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0) + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0
    THEN 'u|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0) || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0)
    ELSE 'r|' || NEW.id END);
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(NEW.session_id, ''), 'u|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0) || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0)
    WHERE COALESCE(NEW.api_request_id, '') <> '' AND COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0) + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0;
END;

DROP TRIGGER IF EXISTS trg_usage_after_request_update;
CREATE TRIGGER trg_usage_after_request_update
AFTER UPDATE OF event_type, session_id, timestamp, model, agent_id, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON requests
WHEN OLD.event_type IN ('tool', 'assistant_response') OR NEW.event_type IN ('tool', 'assistant_response')
BEGIN
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), CASE WHEN COALESCE(OLD.api_request_id, '') <> '' THEN OLD.api_request_id
    WHEN COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0
    THEN 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    ELSE 'r|' || OLD.id END WHERE OLD.event_type IN ('tool', 'assistant_response');
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(NEW.session_id, ''), CASE WHEN COALESCE(NEW.api_request_id, '') <> '' THEN NEW.api_request_id
    WHEN COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0) + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0
    THEN 'u|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0) || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0)
    ELSE 'r|' || NEW.id END WHERE NEW.event_type IN ('tool', 'assistant_response');
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    WHERE OLD.event_type IN ('tool', 'assistant_response') AND COALESCE(OLD.api_request_id, '') <> '' AND COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(NEW.session_id, ''), 'u|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0) || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0)
    WHERE NEW.event_type IN ('tool', 'assistant_response') AND COALESCE(NEW.api_request_id, '') <> '' AND COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0) + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0;
END;

-- 보존 기간이 지나 지우는 행은 다시 세지 않는다 — 합계는 원본보다 오래 남는다. 경계는 정리(session/retention.ts)가 지우기 전에 적는다.
DROP TRIGGER IF EXISTS trg_usage_after_request_delete;
CREATE TRIGGER trg_usage_after_request_delete
AFTER DELETE ON requests
WHEN OLD.event_type IN ('tool', 'assistant_response')
  AND OLD.timestamp >= COALESCE((SELECT CAST(value AS INTEGER) FROM metadata WHERE key = 'usage_kept_from'), 0)
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), CASE WHEN COALESCE(OLD.api_request_id, '') <> '' THEN OLD.api_request_id
    WHEN COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0
    THEN 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    ELSE 'r|' || OLD.id END);
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    WHERE COALESCE(OLD.api_request_id, '') <> '' AND COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
END;

DROP TRIGGER IF EXISTS trg_usage_after_proxy_insert;
CREATE TRIGGER trg_usage_after_proxy_insert
AFTER INSERT ON proxy_requests
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(NEW.session_id, ''), COALESCE(NULLIF(NEW.api_request_id, ''), 'p|' || NEW.id));
END;

DROP TRIGGER IF EXISTS trg_usage_after_proxy_update;
CREATE TRIGGER trg_usage_after_proxy_update
AFTER UPDATE OF session_id, timestamp, model, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens
  , status_code, error_type, response_time_ms, first_token_ms, cost_usd ON proxy_requests
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), COALESCE(NULLIF(OLD.api_request_id, ''), 'p|' || OLD.id));
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(NEW.session_id, ''), COALESCE(NULLIF(NEW.api_request_id, ''), 'p|' || NEW.id));
END;

DROP TRIGGER IF EXISTS trg_usage_after_proxy_delete;
CREATE TRIGGER trg_usage_after_proxy_delete
AFTER DELETE ON proxy_requests
WHEN OLD.timestamp >= COALESCE((SELECT CAST(value AS INTEGER) FROM metadata WHERE key = 'usage_kept_from'), 0)
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), COALESCE(NULLIF(OLD.api_request_id, ''), 'p|' || OLD.id));
END;

-- 옛 요약(072·032)을 옮긴다 — 원본(30일)보다 오래된 기록은 거기에만 있다. 원본이 있는 기간의 칸은 채우기가 다시 세어 바꾼다.
-- 032 에는 세션이 없다. 072 의 합을 뺀 나머지와 응답 시간·비용을 세션을 모르는 몫('')으로 둔다.
INSERT OR IGNORE INTO usage_by_session_hour
SELECT hour_ts * 1000, session_id, model, 0, project_name, request_count, error_count,
       tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, 0, 0, 0, 0, 0
  FROM stats_session_hourly;
INSERT OR IGNORE INTO usage_by_session_hour
SELECT p.hour_ts * 1000, '', p.model, 0, NULL,
       MAX(0, p.request_count - COALESCE(s.n, 0)), MAX(0, p.error_count - COALESCE(s.e, 0)),
       MAX(0, p.tokens_input - COALESCE(s.i, 0)), MAX(0, p.tokens_output - COALESCE(s.o, 0)),
       MAX(0, p.cache_creation_tokens - COALESCE(s.cc, 0)), MAX(0, p.cache_read_tokens - COALESCE(s.cr, 0)),
       p.response_time_ms_sum, p.response_time_ms_count, p.first_token_ms_sum, p.first_token_ms_count, p.cost_usd_sum
  FROM stats_proxy_hourly p
  LEFT JOIN (SELECT hour_ts, model, SUM(request_count) AS n, SUM(error_count) AS e, SUM(tokens_input) AS i, SUM(tokens_output) AS o,
                    SUM(cache_creation_tokens) AS cc, SUM(cache_read_tokens) AS cr
               FROM stats_session_hourly GROUP BY hour_ts, model) s ON s.hour_ts = p.hour_ts AND s.model = p.model;

INSERT OR IGNORE INTO metadata (key, value)
SELECT 'api_calls_covered_from', '0' WHERE NOT EXISTS (SELECT 1 FROM requests) AND NOT EXISTS (SELECT 1 FROM proxy_requests);
