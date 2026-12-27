-- 세션 목록의 「사용량」(비용 무게)을 보이는 세션만 읽어 계산하기 위한 덮는 색인 두 개(token-usage.ts scanSessionCalls).
-- 없으면 requests·proxy_requests 의 넓은 행을 하나씩 찾아 읽어, 파일 캐시가 빈 첫 호출이 1초 넘게 서버를 멈춘다.
-- event_type 은 부분 조건에 있어도 열로 넣는다 — 빼면 색인만으로 답하지 못해 플래너가 이 색인을 고르지 않는다.
-- requests 14만 행에 약 14MB, proxy_requests 8만 행에 약 7MB.
CREATE INDEX IF NOT EXISTS idx_requests_session_usage
  ON requests(session_id, timestamp, api_request_id, model,
              tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, event_type)
  WHERE event_type IN ('tool', 'assistant_response');

CREATE INDEX IF NOT EXISTS idx_proxy_requests_session_usage
  ON proxy_requests(session_id, timestamp, model,
                    tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
  WHERE session_id IS NOT NULL;
