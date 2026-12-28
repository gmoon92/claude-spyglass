-- 세션 안에서 도구 호출 하나는 requests 한 행이다 — 트리거로 지킨다.
--
-- 왜: 같은 도구 호출에 훅이 두 번 돌면(훅이 두 설정에 등록된 경우 등) 진행 중 행이 둘 생기고, 결과도 두 번 오면 완성된 행이 둘이 됐다.
--   저장 코드(server hook/persist.ts)의 「찾고 나서 넣기」만 있었고 DB 에는 막는 것이 없었다.
--
-- type 조건: 슬래시 프롬프트 행의 tool_use_id 는 'slash:<turn_id>' 가상값이고, 예전에 다시 쓰인 턴 번호 때문에 겹칠 수 있다.
-- session_id: 저장 코드가 세션 안에서 찾는 것과 같은 범위다. 빈 tool_use_id 는 호출을 가리키지 않으므로 보지 않는다.
--
-- 표를 통째로 읽지 않는다: 첫 켜기가 DB 크기만큼 길어지면 안 된다(데스크톱 앱은 30초 안에 응답이 없으면 서버를 끈다). 3.2GB 에서 고유 색인을
--   만드는 데 4초가 들어, 만들 때 표를 읽지 않는 트리거로 막는다. SQLite 는 쓰기를 한 번에 하나만 하므로 지키는 힘은 같다.
--   겹친 행 찾기와 트리거의 +type·+session_id 는 플래너가 tool_use_id 색인을 쓰게 한다.
--
-- 이미 겹친 행: 완성된 행 > 훅이 보낸 행 > 먼저 온 행 순으로 하나만 남긴다. 남는 행의 빈 칸(토큰·모델·걸린 시간·본문·부모·응답 id·
--   에이전트)은 지울 행의 값으로 채운다 — 토큰 없는 사본이 먼저 왔을 때 토큰이 사라지지 않게. 저장 코드(fillMissing)와 같은 규칙이다.
--   저장할 때 더해 둔 시간별 합계(stats_*)는 고치지 않는다 — 지난 겹침만큼 많게 남는다.
-- 시험: packages/storage/src/__tests__/migration-095-tool-call-unique.test.ts

DROP TABLE IF EXISTS _tool_call_dups;
CREATE TABLE _tool_call_dups AS
SELECT * FROM (
  SELECT id, event_type IS 'pre_tool' AS unfinished, timestamp, parent_tool_use_id, api_request_id, model, duration_ms, agent_id, agent_type,
         tokens_input, tokens_output, tokens_total, cache_creation_tokens, cache_read_tokens, tokens_confidence, tokens_source,
         COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0) + COALESCE(tokens_total, 0)
           + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0 AS has_tokens,
         FIRST_VALUE(id) OVER (
           PARTITION BY session_id, tool_use_id
           ORDER BY event_type IS 'pre_tool', source IS 'subagent-transcript', timestamp, id
         ) AS keep_id
  FROM requests
  WHERE +type = 'tool_call'
    AND tool_use_id IN (SELECT tool_use_id FROM requests WHERE tool_use_id > '' GROUP BY tool_use_id HAVING COUNT(*) > 1)
)
WHERE id <> keep_id;

UPDATE request_payloads SET request_id = (SELECT d.keep_id FROM _tool_call_dups d WHERE d.id = request_payloads.request_id)
WHERE request_id IN (
  SELECT id FROM (
    SELECT d.id, ROW_NUMBER() OVER (PARTITION BY d.keep_id ORDER BY d.unfinished, d.timestamp, d.id) AS nth
      FROM _tool_call_dups d JOIN request_payloads p ON p.request_id = d.id
     WHERE NOT EXISTS (SELECT 1 FROM request_payloads k WHERE k.request_id = d.keep_id)
  ) WHERE nth = 1
);
DELETE FROM request_payloads WHERE request_id IN (SELECT id FROM _tool_call_dups);
DELETE FROM requests WHERE id IN (SELECT id FROM _tool_call_dups);

UPDATE requests SET
  parent_tool_use_id = COALESCE(parent_tool_use_id, (SELECT parent_tool_use_id FROM _tool_call_dups d
    WHERE d.keep_id = requests.id AND d.parent_tool_use_id IS NOT NULL ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1)),
  api_request_id = COALESCE(api_request_id, (SELECT api_request_id FROM _tool_call_dups d
    WHERE d.keep_id = requests.id AND d.api_request_id IS NOT NULL ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1)),
  agent_id = COALESCE(agent_id, (SELECT agent_id FROM _tool_call_dups d
    WHERE d.keep_id = requests.id AND d.agent_id IS NOT NULL ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1)),
  agent_type = COALESCE(agent_type, (SELECT agent_type FROM _tool_call_dups d
    WHERE d.keep_id = requests.id AND d.agent_type IS NOT NULL ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1)),
  model = COALESCE(NULLIF(model, ''), (SELECT model FROM _tool_call_dups d
    WHERE d.keep_id = requests.id AND d.model <> '' ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1)),
  duration_ms = COALESCE(NULLIF(duration_ms, 0), (SELECT duration_ms FROM _tool_call_dups d
    WHERE d.keep_id = requests.id AND d.duration_ms > 0 ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1), duration_ms)
WHERE id IN (SELECT keep_id FROM _tool_call_dups);

-- 토큰은 한 행의 값을 통째로 옮긴다 — 두 행의 칸을 섞지 않는다.
UPDATE requests SET (tokens_input, tokens_output, tokens_total, cache_creation_tokens, cache_read_tokens, tokens_confidence, tokens_source) =
  (SELECT tokens_input, tokens_output, tokens_total, cache_creation_tokens, cache_read_tokens, tokens_confidence, tokens_source
     FROM _tool_call_dups d WHERE d.keep_id = requests.id AND d.has_tokens ORDER BY d.unfinished, d.timestamp, d.id LIMIT 1)
WHERE id IN (SELECT keep_id FROM _tool_call_dups WHERE has_tokens)
  AND COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0) + COALESCE(tokens_total, 0)
      + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) = 0;
DROP TABLE _tool_call_dups;

-- 저장 코드는 먼저 찾아 빈 칸을 채운다. 이 트리거는 그 길을 거치지 않은 쓰기를 막는 마지막 막이다.
DROP TRIGGER IF EXISTS trg_requests_tool_call_once_insert;
CREATE TRIGGER trg_requests_tool_call_once_insert
BEFORE INSERT ON requests
WHEN NEW.type = 'tool_call' AND NEW.tool_use_id > ''
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE: tool call already stored in this session') WHERE EXISTS (
    SELECT 1 FROM requests WHERE tool_use_id = NEW.tool_use_id AND +session_id = NEW.session_id AND +type = 'tool_call');
END;

DROP TRIGGER IF EXISTS trg_requests_tool_call_once_update;
CREATE TRIGGER trg_requests_tool_call_once_update
BEFORE UPDATE OF tool_use_id, session_id, type ON requests
WHEN NEW.type = 'tool_call' AND NEW.tool_use_id > ''
  AND (NEW.tool_use_id IS NOT OLD.tool_use_id OR NEW.session_id IS NOT OLD.session_id OR NEW.type IS NOT OLD.type)
BEGIN
  SELECT RAISE(ABORT, 'UNIQUE: tool call already stored in this session') WHERE EXISTS (
    SELECT 1 FROM requests WHERE tool_use_id = NEW.tool_use_id AND +session_id = NEW.session_id AND +type = 'tool_call');
END;
