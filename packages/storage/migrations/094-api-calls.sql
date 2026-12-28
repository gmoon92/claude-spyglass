-- =============================================================================
-- 094 — 모델 호출 사실 표(api_calls)와 세션·시간 합계(usage_by_session_hour), 다시 셀 것의 대기열(recount_queue)
-- =============================================================================
-- 배경:
--   토큰 숫자는 볼 때마다 requests·proxy_requests 의 행을 모두 올려 같은 응답을 가려냈다(7일 콜드 2.8~3.7초).
--   저장할 때 더해 두는 stats_session_hourly·stats_proxy_hourly 는 행이 나중에 고쳐지거나 지워지면 원본과 어긋났다.
--
-- 값:
--   api_calls — 모델 호출 하나가 한 행이다. 프록시 기록이 있으면 그것을, 없으면 훅 기록을 쓴다(estimated = 1).
--     ts 는 프록시 기록의 시각, 없으면 가장 이른 훅 행의 시각이다. 그래서 정각·자정을 넘는 응답도 한 칸에만 든다.
--     call_key: 프록시 행은 'p|' + 행 id / 훅 행은 응답 번호, 번호가 없으면 'u|' + 토큰 네 값.
--     토큰이 모두 0 인 훅 행은 모델이 만들지 않은 안내 글이나 값을 못 읽은 행이라 넣지 않는다.
--   usage_by_session_hour — api_calls 를 (정각, 세션, 모델, 훅으로 센 것인지)로 더한 것. 겹침은 api_calls 에서 끝나 여기서는 더하기만 한다.
--     원본의 보존 기간이 지나도 남는다(요약 보존 기간).
--   하루 합계 표는 두지 않는다 — 30일이 3천여 행이라 그 자리에서 더해도 2ms 이고, 시간대·프로젝트 이름이 바뀌면 다시 만들어야 한다.
--
-- 갱신: 아래 트리거는 「무엇을 다시 셀지」만 적는다. 세는 일은 서버가 queries/usage/api-calls.ts 로 뒤에서 한다. 원본에서 다시
--   정하므로 몇 번 해도 값이 같다. requests·proxy_requests 를 새로 만드는 마이그레이션은 트리거도 다시 만들어야 한다.
--
-- 채우기: 여기서는 빈 표만 만든다. metadata 의 api_calls_covered_from 이 어디까지 채웠는지다(0 = 모두). 그보다 앞 기간은
--   원본에서 센다. 행이 없는 새 DB 는 바로 0 이다.
--
-- 옛 표: 두 표와 트리거를 없애고 같은 이름의 뷰를 둔다 — 5.3.3 으로 되돌리면 그 판의 화면이 이 이름으로 읽는다(그동안의 새 기록은 들지 않는다).
--
-- 재실행: _migrations 가 한 번만 돌게 하고, 도중에 실패하면 트랜잭션째 되돌린다. 적용 기록이 뒤로 가 다시 돌아도 값은 그대로다 —
--   옛 표 자리에는 뷰가 있어, 옮기기는 뷰에 없는 updated_at 에서, DROP TABLE 은 뷰라서 건너뛴다(migrator.ts 의 이미 적용된 문장).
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
    is_error              INTEGER NOT NULL, -- 아래 다섯은 프록시 기록에만 있다
    is_stream             INTEGER NOT NULL,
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
    streams               INTEGER NOT NULL,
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

-- 번호 있는 행의 네 값은 번호를 셀 때 함께 본다(그 값의 번호 없는 행이 가려지거나 드러난다). 고치거나 지운 행의 옛 값과 옛 프록시 행은 원본에 없으므로 여기서 적는다.
DROP TRIGGER IF EXISTS trg_usage_after_request_insert;
CREATE TRIGGER trg_usage_after_request_insert
AFTER INSERT ON requests
WHEN NEW.event_type IN ('tool', 'assistant_response')
BEGIN
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(NEW.session_id, ''),
    COALESCE(NULLIF(NEW.api_request_id, ''), 'u|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0) || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0))
    WHERE COALESCE(NEW.api_request_id, '') <> '' OR COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0) + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0;
END;

DROP TRIGGER IF EXISTS trg_usage_after_request_update;
CREATE TRIGGER trg_usage_after_request_update
AFTER UPDATE OF event_type, session_id, timestamp, model, agent_id, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON requests
WHEN OLD.event_type IN ('tool', 'assistant_response') OR NEW.event_type IN ('tool', 'assistant_response')
BEGIN
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''),
    COALESCE(NULLIF(OLD.api_request_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0))
    WHERE OLD.event_type IN ('tool', 'assistant_response') AND (COALESCE(OLD.api_request_id, '') <> '' OR COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0);
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(NEW.session_id, ''),
    COALESCE(NULLIF(NEW.api_request_id, ''), 'u|' || COALESCE(NEW.tokens_input, 0) || '|' || COALESCE(NEW.tokens_output, 0) || '|' || COALESCE(NEW.cache_creation_tokens, 0) || '|' || COALESCE(NEW.cache_read_tokens, 0))
    WHERE NEW.event_type IN ('tool', 'assistant_response') AND (COALESCE(NEW.api_request_id, '') <> '' OR COALESCE(NEW.tokens_input, 0) + COALESCE(NEW.tokens_output, 0) + COALESCE(NEW.cache_creation_tokens, 0) + COALESCE(NEW.cache_read_tokens, 0) > 0);
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    WHERE OLD.event_type IN ('tool', 'assistant_response') AND COALESCE(OLD.api_request_id, '') <> '' AND COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
END;

-- 보존 기간이 지나 지우는 행은 다시 세지 않는다 — 합계는 원본보다 오래 남는다. 경계는 정리(session/retention.ts)가 지우기 전에 적는다.
-- 하루 넘은 행의 삭제도 적지 않는다 — 그런 행을 지우는 것은 정리뿐이고, 5.3.x 로 되돌린 동안의 정리는 경계를 적지 않는다.
-- 보관 파일로 옮기는 행(archive_index 에 먼저 적고 지운다)도 그대로 둔다 — 지운 것이 아니다.
DROP TRIGGER IF EXISTS trg_usage_after_request_delete;
CREATE TRIGGER trg_usage_after_request_delete
AFTER DELETE ON requests
WHEN OLD.event_type IN ('tool', 'assistant_response')
  AND OLD.timestamp >= COALESCE((SELECT CAST(value AS INTEGER) FROM metadata WHERE key = 'usage_kept_from'), 0)
  AND OLD.timestamp >= (CAST(strftime('%s', 'now') AS INTEGER) - 86400) * 1000
  AND NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.row_id = OLD.id)
BEGIN
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''),
    COALESCE(NULLIF(OLD.api_request_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0))
    WHERE COALESCE(OLD.api_request_id, '') <> '' OR COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0)
    WHERE 1 AND COALESCE(OLD.api_request_id, '') <> '' AND COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
END;

DROP TRIGGER IF EXISTS trg_usage_after_proxy_insert;
CREATE TRIGGER trg_usage_after_proxy_insert
AFTER INSERT ON proxy_requests
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(NEW.session_id, ''), COALESCE(NULLIF(NEW.api_request_id, ''), 'p|' || NEW.id));
END;

DROP TRIGGER IF EXISTS trg_usage_after_proxy_update;
CREATE TRIGGER trg_usage_after_proxy_update
AFTER UPDATE OF session_id, timestamp, model, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens,
  status_code, error_type, is_stream, response_time_ms, first_token_ms, cost_usd ON proxy_requests
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), COALESCE(NULLIF(OLD.api_request_id, ''), 'p|' || OLD.id));
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), 'p|' || OLD.id);
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(NEW.session_id, ''), COALESCE(NULLIF(NEW.api_request_id, ''), 'p|' || NEW.id));
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0) WHERE COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
END;

DROP TRIGGER IF EXISTS trg_usage_after_proxy_delete;
CREATE TRIGGER trg_usage_after_proxy_delete
AFTER DELETE ON proxy_requests
WHEN OLD.timestamp >= COALESCE((SELECT CAST(value AS INTEGER) FROM metadata WHERE key = 'usage_kept_from'), 0)
  AND OLD.timestamp >= (CAST(strftime('%s', 'now') AS INTEGER) - 86400) * 1000
BEGIN
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), COALESCE(NULLIF(OLD.api_request_id, ''), 'p|' || OLD.id));
  INSERT OR IGNORE INTO recount_queue VALUES ('usage', COALESCE(OLD.session_id, ''), 'p|' || OLD.id);
  INSERT OR IGNORE INTO recount_queue SELECT 'usage', COALESCE(OLD.session_id, ''), 'u|' || COALESCE(OLD.tokens_input, 0) || '|' || COALESCE(OLD.tokens_output, 0) || '|' || COALESCE(OLD.cache_creation_tokens, 0) || '|' || COALESCE(OLD.cache_read_tokens, 0) WHERE COALESCE(OLD.tokens_input, 0) + COALESCE(OLD.tokens_output, 0) + COALESCE(OLD.cache_creation_tokens, 0) + COALESCE(OLD.cache_read_tokens, 0) > 0;
END;

-- 옛 요약(072·032)을 옮긴다 — 원본(30일)보다 오래된 기록은 거기에만 있다. 원본이 있는 기간의 칸은 채우기가 다시 세어 바꾼다.
-- 032 에는 세션이 없다. 072 의 합을 뺀 나머지와 응답 시간·비용을 세션을 모르는 몫('')으로 둔다.
INSERT OR IGNORE INTO usage_by_session_hour
SELECT hour_ts * 1000, session_id, model, 0, project_name, request_count, error_count, 0,
       tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, 0, 0, 0, 0, 0
  FROM stats_session_hourly WHERE updated_at IS NOT NULL;
INSERT OR IGNORE INTO usage_by_session_hour
SELECT p.hour_ts * 1000, '', p.model, 0, NULL,
       MAX(0, p.request_count - COALESCE(s.n, 0)), MAX(0, p.error_count - COALESCE(s.e, 0)), p.stream_count,
       MAX(0, p.tokens_input - COALESCE(s.i, 0)), MAX(0, p.tokens_output - COALESCE(s.o, 0)),
       MAX(0, p.cache_creation_tokens - COALESCE(s.cc, 0)), MAX(0, p.cache_read_tokens - COALESCE(s.cr, 0)),
       p.response_time_ms_sum, p.response_time_ms_count, p.first_token_ms_sum, p.first_token_ms_count, p.cost_usd_sum
  FROM stats_proxy_hourly p
  LEFT JOIN (SELECT hour_ts, model, SUM(request_count) AS n, SUM(error_count) AS e, SUM(tokens_input) AS i, SUM(tokens_output) AS o,
                    SUM(cache_creation_tokens) AS cc, SUM(cache_read_tokens) AS cr
               FROM stats_session_hourly GROUP BY hour_ts, model) s ON s.hour_ts = p.hour_ts AND s.model = p.model
 WHERE p.updated_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_session_stats_after_insert;
DROP TRIGGER IF EXISTS trg_proxy_stats_after_insert;
DROP TABLE stats_session_hourly;
DROP TABLE stats_proxy_hourly;
CREATE VIEW stats_session_hourly AS
SELECT hour / 1000 AS hour_ts, session_id, model, project_name, calls AS request_count, errors AS error_count,
       tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens
  FROM usage_by_session_hour WHERE estimated = 0 AND session_id <> '';
CREATE VIEW stats_proxy_hourly AS
SELECT hour / 1000 AS hour_ts, model, SUM(calls) AS request_count, SUM(errors) AS error_count, SUM(streams) AS stream_count,
       SUM(tokens_input) AS tokens_input, SUM(tokens_output) AS tokens_output,
       SUM(cache_creation_tokens) AS cache_creation_tokens, SUM(cache_read_tokens) AS cache_read_tokens,
       SUM(response_ms_sum) AS response_time_ms_sum, SUM(response_ms_count) AS response_time_ms_count,
       SUM(first_token_ms_sum) AS first_token_ms_sum, SUM(first_token_ms_count) AS first_token_ms_count,
       SUM(cost_usd) AS cost_usd_sum
  FROM usage_by_session_hour WHERE estimated = 0 GROUP BY hour, model;

INSERT OR IGNORE INTO metadata (key, value)
SELECT 'api_calls_covered_from', '0' WHERE NOT EXISTS (SELECT 1 FROM requests) AND NOT EXISTS (SELECT 1 FROM proxy_requests);
