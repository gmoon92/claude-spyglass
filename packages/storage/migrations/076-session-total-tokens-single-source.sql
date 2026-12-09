-- =============================================================================
-- 076 — sessions.total_tokens 를 토큰 단일 출처 정의로 (ux-clarity 결정1·D-23)
-- =============================================================================
-- 배경:
--   세션·프로젝트 목록 '토큰' 은 sessions.total_tokens 다. 예전에는 훅(server hook/session.ts)이 행마다
--   입력+출력을 더해 갔다 — 캐시 쓰기·읽기가 빠지고, 병렬 도구 행이 같은 응답 usage 를 각자 더했고,
--   prompt 행(직전 턴 마지막 호출 값)도 더했다. 대시보드 '토큰'(storage token-usage.ts)과 정의가 달랐다.
--
-- 정의(token-usage.ts 와 같음):
--   - 프록시를 거친 세션: proxy_requests 합(입력 + 출력 + 캐시 쓰기 + 캐시 읽기, API 호출 1건 = 1행 실측).
--   - 아니면 훅 도구·응답 행(event_type tool·assistant_response, prompt 행 제외)을 응답 id 로 묶어 한 번씩.
--     id 없는 옛 행은 같은 usage 4값이면 같은 응답(id 있는 행과도 묶는다). 토큰 0 행은 더해도 0.
--     id 없는 행은 상관 부분질의 대신 지문(usage 4값)을 각각 DISTINCT 로 묶어 조인한다 — 세션 행 수에 비례
--     (상관 NOT EXISTS 는 행 수의 제곱이라 1,000행 세션에서 쓰기당 43ms 였다).
--   비용 실측(쓰기 1건당 그 세션 다시 계산): 프록시 세션 1,559행 0.65ms, 훅 전용·응답 id 있는 3,000행 1.1ms,
--   id 없는 옛 행이 절반인 1,000행 약 9ms. id 없는 행은 이 수정 전 쌓인 것뿐이라 새 세션에는 생기지 않는다.
--   백필: 운영 사본(세션 39·프록시 1만 행) 14ms.
--   - 차이: token-usage 는 기간 안에서 프록시 여부를 보고, 여기는 세션 전체로 본다.
--
-- 갱신: 행이 들어오거나 토큰·응답 id·종류가 바뀌면 트리거가 그 세션만 다시 계산한다(세션 색인 사용).
--   server 의 누적(updateSessionTotalTokens)은 더 이상 더하지 않는다.
--
-- 보관(archive, 7~30일 구간을 파일로 옮김)과의 관계: 프록시 기록은 옮기지 않아 프록시 세션은 늘 정확하다.
--   훅 전용 세션인데 요청 행이 보관으로 옮겨졌으면 Hot 행만으로는 작게 나오므로 다시 계산하지 않고 그대로 둔다.
--
-- 이 파일의 다시 계산 식은 트리거 4개와 백필이 같은 식을 쓴다(세션 id 자리만 다름).
-- 시험: packages/storage/src/__tests__/session-total-tokens.test.ts
-- =============================================================================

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
      + (SELECT COALESCE(SUM(u.ti + u.t_out + u.tcc + u.tcr),0) FROM (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0) u
        LEFT JOIN (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL) k
          ON k.ti = u.ti AND k.t_out = u.t_out AND k.tcc = u.tcc AND k.tcr = u.tcr
        WHERE k.ti IS NULL)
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
      + (SELECT COALESCE(SUM(u.ti + u.t_out + u.tcc + u.tcr),0) FROM (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0) u
        LEFT JOIN (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL) k
          ON k.ti = u.ti AND k.t_out = u.t_out AND k.tcc = u.tcc AND k.tcr = u.tcr
        WHERE k.ti IS NULL)
  END
  )
  WHERE id = NEW.session_id AND (EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = NEW.session_id));
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_proxy_insert;
CREATE TRIGGER trg_session_tokens_after_proxy_insert
AFTER INSERT ON proxy_requests
WHEN NEW.session_id IS NOT NULL
BEGIN
  UPDATE sessions SET total_tokens = (
  CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    THEN (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0)+COALESCE(p.tokens_output,0)+COALESCE(p.cache_creation_tokens,0)+COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    ELSE
      (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        GROUP BY r.api_request_id))
      + (SELECT COALESCE(SUM(u.ti + u.t_out + u.tcc + u.tcr),0) FROM (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0) u
        LEFT JOIN (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL) k
          ON k.ti = u.ti AND k.t_out = u.t_out AND k.tcc = u.tcc AND k.tcr = u.tcr
        WHERE k.ti IS NULL)
  END
  )
  WHERE id = NEW.session_id AND (EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = NEW.session_id));
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_proxy_update;
CREATE TRIGGER trg_session_tokens_after_proxy_update
AFTER UPDATE OF session_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON proxy_requests
WHEN NEW.session_id IS NOT NULL
BEGIN
  UPDATE sessions SET total_tokens = (
  CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    THEN (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0)+COALESCE(p.tokens_output,0)+COALESCE(p.cache_creation_tokens,0)+COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = NEW.session_id)
    ELSE
      (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        GROUP BY r.api_request_id))
      + (SELECT COALESCE(SUM(u.ti + u.t_out + u.tcc + u.tcr),0) FROM (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0) u
        LEFT JOIN (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL) k
          ON k.ti = u.ti AND k.t_out = u.t_out AND k.tcc = u.tcc AND k.tcr = u.tcr
        WHERE k.ti IS NULL)
  END
  )
  WHERE id = NEW.session_id AND (EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = NEW.session_id));
END;

-- 백필 — 기존 세션을 한 번 다시 계산한다(멱등).
UPDATE sessions SET total_tokens = (
  CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = sessions.id)
    THEN (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0)+COALESCE(p.tokens_output,0)+COALESCE(p.cache_creation_tokens,0)+COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = sessions.id)
    ELSE
      (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        GROUP BY r.api_request_id))
      + (SELECT COALESCE(SUM(u.ti + u.t_out + u.tcc + u.tcr),0) FROM (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND (COALESCE(r.tokens_input,0)+COALESCE(r.tokens_output,0)+COALESCE(r.cache_creation_tokens,0)+COALESCE(r.cache_read_tokens,0)) > 0) u
        LEFT JOIN (
        SELECT DISTINCT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r
        WHERE r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL) k
          ON k.ti = u.ti AND k.t_out = u.t_out AND k.tcc = u.tcc AND k.tcr = u.tcr
        WHERE k.ti IS NULL)
  END
)
WHERE (EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = sessions.id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = sessions.id));
