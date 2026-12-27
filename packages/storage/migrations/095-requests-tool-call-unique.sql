-- 세션 안에서 도구 호출 하나는 requests 한 행이다 — 고유 색인으로 지킨다.
--
-- 왜: 같은 도구 호출에 훅이 두 번 돌면(훅이 두 설정에 등록된 경우 등) 진행 중 행이 둘 생기고, 결과도 두 번 오면 완성된 행이 둘이 됐다.
--   저장 코드(server hook/persist.ts)의 「찾고 나서 넣기」만 있었고 DB 에는 막는 것이 없었다.
--
-- type 조건: 슬래시 프롬프트 행의 tool_use_id 는 'slash:<turn_id>' 가상값이고, 예전에 다시 쓰인 턴 번호 때문에 겹칠 수 있다.
-- session_id: 저장 코드가 세션 안에서 찾는 것과 같은 범위다.
--
-- 이미 겹친 행: 완성된 행 > 훅이 보낸 행 > 먼저 온 행 순으로 하나만 남긴다. 남는 행에 없는 부모·응답 id 는 지울 행에서 옮긴다.
--   저장할 때 더해 둔 시간별 합계(stats_*)는 고치지 않는다 — 지난 겹침만큼 많게 남는다.
-- 시험: packages/storage/src/__tests__/migration-095-tool-call-unique.test.ts

DROP TABLE IF EXISTS _tool_call_dups;
CREATE TABLE _tool_call_dups AS
SELECT id, keep_id, parent_tool_use_id, api_request_id FROM (
  SELECT id, parent_tool_use_id, api_request_id,
         FIRST_VALUE(id) OVER (
           PARTITION BY session_id, tool_use_id
           ORDER BY event_type IS 'pre_tool', source IS 'subagent-transcript', timestamp, id
         ) AS keep_id
  FROM requests
  WHERE type = 'tool_call'
    AND tool_use_id IN (SELECT tool_use_id FROM requests WHERE tool_use_id IS NOT NULL GROUP BY tool_use_id HAVING COUNT(*) > 1)
)
WHERE id <> keep_id;

DELETE FROM request_payloads WHERE request_id IN (SELECT id FROM _tool_call_dups);
DELETE FROM requests WHERE id IN (SELECT id FROM _tool_call_dups);

UPDATE requests SET parent_tool_use_id = (SELECT MAX(d.parent_tool_use_id) FROM _tool_call_dups d WHERE d.keep_id = requests.id)
WHERE parent_tool_use_id IS NULL
  AND id IN (SELECT keep_id FROM _tool_call_dups WHERE parent_tool_use_id IS NOT NULL);
UPDATE requests SET api_request_id = (SELECT MAX(d.api_request_id) FROM _tool_call_dups d WHERE d.keep_id = requests.id)
WHERE api_request_id IS NULL
  AND id IN (SELECT keep_id FROM _tool_call_dups WHERE api_request_id IS NOT NULL);

DROP TABLE _tool_call_dups;

CREATE UNIQUE INDEX IF NOT EXISTS idx_requests_tool_call
  ON requests(tool_use_id, session_id)
  WHERE type = 'tool_call' AND tool_use_id IS NOT NULL;
