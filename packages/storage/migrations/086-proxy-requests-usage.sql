-- 전체 기간 사용량은 모든 프록시 호출을 읽는다. 큰 본문이 있는 테이블에 돌아가지 않도록
-- 기간 검색과 호출별 집계에 필요한 열만 한 색인에 둔다(token-usage.ts).
CREATE INDEX IF NOT EXISTS idx_proxy_requests_usage
  ON proxy_requests(timestamp, session_id, model, tokens_input, tokens_output,
                    cache_creation_tokens, cache_read_tokens);
