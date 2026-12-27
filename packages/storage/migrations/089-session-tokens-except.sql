-- 세션 토큰 합계 트리거 2개(requests 의 INSERT·UPDATE)를 빠른 식으로 바꾼다. 값의 정의는 076 과 같다.
--
-- 왜: 응답 id 없는 행에서 id 있는 행과 겹치는 usage 를 빼는 LEFT JOIN 이 색인 없이 돌아, 시간이 행 수의 제곱으로 늘었다.
--   프록시를 거치지 않는 3,404행 세션에서 도구 1건을 저장하는 UPDATE 가 21.5ms, 아래 EXCEPT 로는 3.9ms 다.
--   EXCEPT 는 양쪽의 중복을 없앤 뒤 빼므로 결과가 같다(COALESCE 때문에 네 값에 NULL 이 없다).
--
-- 076 주석 바로잡기: 「id 없는 행은 새 세션에는 생기지 않는다」는 사실이 아니다. 새 세션에도 계속 생긴다
--   (2026-12-27 기준 최근 2일에 시작한 세션 244개의 도구·응답 행 중 30%). 그래서 이 식의 비용이 계속 중요하다.
--
-- 범위: proxy_requests 의 트리거 2개는 그대로 둔다. 프록시 행이 있으면 앞의 프록시 합을 써서 이 식이 돌지 않는다.
--   저장된 합계는 바뀌지 않으므로 다시 계산하지 않는다.
-- 시험: packages/storage/src/__tests__/migration-089-session-tokens-except.test.ts

DROP TRIGGER IF EXISTS trg_session_tokens_after_request_insert;
CREATE TRIGGER trg_session_tokens_after_request_insert
AFTER INSERT ON requests
WHEN NEW.event_type IN ('tool','assistant_response')
BEGIN
  UPDATE sessions SET total_tokens = (
  CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    THEN (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0)+COALESCE(p.tokens_output,0)+COALESCE(p.cache_creation_tokens,0)+COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    ELSE
      (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        GROUP BY r.api_request_id))
      + (SELECT COALESCE(SUM(ti + t_out + tcc + tcr),0) FROM (
        SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0
        EXCEPT
        SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL))
  END
  )
  WHERE id = NEW.session_id AND (EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = NEW.session_id));
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_request_update;
CREATE TRIGGER trg_session_tokens_after_request_update
AFTER UPDATE OF event_type, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON requests
WHEN NEW.event_type IN ('tool','assistant_response') OR OLD.event_type IN ('tool','assistant_response')
BEGIN
  UPDATE sessions SET total_tokens = (
  CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    THEN (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0)+COALESCE(p.tokens_output,0)+COALESCE(p.cache_creation_tokens,0)+COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    ELSE
      (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        GROUP BY r.api_request_id))
      + (SELECT COALESCE(SUM(ti + t_out + tcc + tcr),0) FROM (
        SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0
        EXCEPT
        SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL))
  END
  )
  WHERE id = NEW.session_id AND (EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = NEW.session_id));
END;
