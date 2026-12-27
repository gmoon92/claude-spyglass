-- 색인이 없어 조회 한 번이 큰 테이블을 통째로 읽던 두 곳.
-- proxy_requests.api_request_id: 서브에이전트 실제 사용량이 훅 행을 프록시 응답에 이을 때(stats/subagent-usage.ts)
--   매번 임시 색인을 만들었다. 8만 행에 약 3MB.
CREATE INDEX IF NOT EXISTS idx_proxy_requests_api_request_id
  ON proxy_requests(api_request_id) WHERE api_request_id IS NOT NULL;

-- kuzu_outbox.dead = 1: 그래프 상태·설정 진단이 격리된 행 수를 센다. 정상(dead = 0) 행은 이 색인에 들어가지 않는다.
CREATE INDEX IF NOT EXISTS idx_kuzu_outbox_dead
  ON kuzu_outbox(id) WHERE dead = 1;
