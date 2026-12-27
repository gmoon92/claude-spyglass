-- =============================================================================
-- 093 — sessions.total_tokens 에 프록시를 거치지 않은 호출도 넣는다
-- =============================================================================
-- 배경:
--   076·089 의 트리거는 프록시 기록이 하나라도 있는 세션이면 프록시 합만 적었다. 프록시를 도중에 켜거나 끈 세션은 거치지 않은
--   호출이 통째로 빠져, 프로젝트·세션 목록의 토큰이 실제보다 작았다.
--
-- 규칙: 대시보드 합계(queries/request/token-usage.ts)와 같다.
--   프록시 합 + 번호가 프록시에 없는 훅 응답 + 번호 없는 훅 행 가운데 네 값이 번호 있는 훅 행이나 프록시에 없는 것.
--
-- 갱신: 예전에는 쓸 때마다 세션을 통째로 다시 셌다. 훅 행까지 세면 큰 세션의 저장이 느려지므로, 바뀐 행의 몫만 더하고 뺀다.
--   몫 = 그 행이 있을 때의 합 - 없을 때의 합. 고치기는 옛 값의 몫을 빼고 새 값의 몫을 더한다. 행 하나마다 지금 표의 나머지 행과
--   견주므로 여러 행을 한 문장으로 고쳐도 맞다. 지우기도 같은 식으로 뺀다.
--   프록시 기록이 들어오면 번호가 같은 훅 응답의 몫을 그 훅 행이 있는 세션에서 뺀다(번호로 찾는다).
--   번호 없는 행의 짝(네 값이 같은 행)은 앞뒤 한 시간에서만 찾는다 — 한 응답의 행은 가까이 찍힌다.
--   보관 파일로 옮기는 행(archive_index 에 먼저 적고 지운다)은 빼지 않는다 — 대시보드는 보관된 행도 센다.
--   세션보다 먼저 온 행의 몫은 더할 곳이 없으므로, 세션이 생길 때 한 번 통째로 센다.
--   requests·proxy_requests·sessions 를 새로 만드는 마이그레이션은 트리거도 다시 만들어야 한다.
--
-- 재실행 안전: DROP TRIGGER IF EXISTS, 다시 계산해도 값이 같다.
-- =============================================================================

DROP TRIGGER IF EXISTS trg_session_tokens_after_request_insert;
CREATE TRIGGER trg_session_tokens_after_request_insert
AFTER INSERT ON requests
WHEN NEW.event_type IN ('tool','assistant_response')
BEGIN
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) + (
    CASE
      WHEN NEW.event_type IS NULL OR NEW.event_type NOT IN ('tool','assistant_response') OR (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) = 0 THEN 0
      WHEN NEW.api_request_id IS NULL THEN CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.rowid <> NEW.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
        OR EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id AND p.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0)) THEN 0 ELSE (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) END
      ELSE CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = NEW.api_request_id) THEN 0
          ELSE MAX(0, (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) - COALESCE((SELECT MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)) FROM requests r
            WHERE r.api_request_id = NEW.api_request_id AND r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.rowid <> NEW.rowid), 0)) END
        - CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND r.rowid <> NEW.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL AND r.rowid <> NEW.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id AND p.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0)) THEN (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) ELSE 0 END
    END
  ) WHERE id = NEW.session_id;
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_request_update;
CREATE TRIGGER trg_session_tokens_after_request_update
AFTER UPDATE OF session_id, timestamp, event_type, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON requests
WHEN NEW.event_type IN ('tool','assistant_response') OR OLD.event_type IN ('tool','assistant_response')
BEGIN
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) - (
    CASE
      WHEN OLD.event_type IS NULL OR OLD.event_type NOT IN ('tool','assistant_response') OR (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) = 0 THEN 0
      WHEN OLD.api_request_id IS NULL THEN CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.rowid <> OLD.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
        OR EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = OLD.session_id AND p.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0)) THEN 0 ELSE (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) END
      ELSE CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = OLD.api_request_id) THEN 0
          ELSE MAX(0, (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) - COALESCE((SELECT MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)) FROM requests r
            WHERE r.api_request_id = OLD.api_request_id AND r.session_id = OLD.session_id AND r.event_type IN ('tool','assistant_response') AND r.rowid <> OLD.rowid), 0)) END
        - CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND r.rowid <> OLD.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL AND r.rowid <> OLD.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = OLD.session_id AND p.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0)) THEN (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) ELSE 0 END
    END
  ) WHERE id = OLD.session_id;
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) + (
    CASE
      WHEN NEW.event_type IS NULL OR NEW.event_type NOT IN ('tool','assistant_response') OR (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) = 0 THEN 0
      WHEN NEW.api_request_id IS NULL THEN CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.rowid <> NEW.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
        OR EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id AND p.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0)) THEN 0 ELSE (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) END
      ELSE CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = NEW.api_request_id) THEN 0
          ELSE MAX(0, (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) - COALESCE((SELECT MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)) FROM requests r
            WHERE r.api_request_id = NEW.api_request_id AND r.session_id = NEW.session_id AND r.event_type IN ('tool','assistant_response') AND r.rowid <> NEW.rowid), 0)) END
        - CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND r.rowid <> NEW.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL AND r.rowid <> NEW.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id AND p.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0)) THEN (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) ELSE 0 END
    END
  ) WHERE id = NEW.session_id;
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_request_delete;
CREATE TRIGGER trg_session_tokens_after_request_delete
AFTER DELETE ON requests
WHEN OLD.event_type IN ('tool','assistant_response')
  AND NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.row_id = OLD.id)
BEGIN
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) - (
    CASE
      WHEN OLD.event_type IS NULL OR OLD.event_type NOT IN ('tool','assistant_response') OR (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) = 0 THEN 0
      WHEN OLD.api_request_id IS NULL THEN CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.rowid <> OLD.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
        OR EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = OLD.session_id AND p.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0)) THEN 0 ELSE (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) END
      ELSE CASE WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = OLD.api_request_id) THEN 0
          ELSE MAX(0, (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) - COALESCE((SELECT MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)) FROM requests r
            WHERE r.api_request_id = OLD.api_request_id AND r.session_id = OLD.session_id AND r.event_type IN ('tool','assistant_response') AND r.rowid <> OLD.rowid), 0)) END
        - CASE WHEN EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL AND r.rowid <> OLD.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL AND r.rowid <> OLD.rowid
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = OLD.session_id AND p.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000
          AND COALESCE(p.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0)) THEN (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) ELSE 0 END
    END
  ) WHERE id = OLD.session_id;
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_proxy_insert;
CREATE TRIGGER trg_session_tokens_after_proxy_insert
AFTER INSERT ON proxy_requests
BEGIN
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) + (
    (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0))
      - CASE WHEN (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) > 0 AND EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id AND p.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND p.rowid <> NEW.rowid
          AND COALESCE(p.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0)) THEN (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) ELSE 0 END
  ) WHERE id = NEW.session_id;
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) - (
    SELECT COALESCE(MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)), 0) FROM requests r
     WHERE r.api_request_id = NEW.api_request_id AND r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response')
  ) WHERE id IN (SELECT r.session_id FROM requests r WHERE r.api_request_id = NEW.api_request_id AND r.event_type IN ('tool','assistant_response'))
    AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = NEW.api_request_id AND p.rowid <> NEW.rowid);
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_proxy_update;
CREATE TRIGGER trg_session_tokens_after_proxy_update
AFTER UPDATE OF session_id, timestamp, api_request_id, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens ON proxy_requests
BEGIN
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) - (
    (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0))
      - CASE WHEN (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) > 0 AND EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = OLD.session_id AND p.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND p.rowid <> OLD.rowid
          AND COALESCE(p.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0)) THEN (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) ELSE 0 END
  ) WHERE id = OLD.session_id;
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) + (
    SELECT COALESCE(MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)), 0) FROM requests r
     WHERE r.api_request_id = OLD.api_request_id AND r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response')
  ) WHERE id IN (SELECT r.session_id FROM requests r WHERE r.api_request_id = OLD.api_request_id AND r.event_type IN ('tool','assistant_response'))
    AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = OLD.api_request_id AND p.rowid <> OLD.rowid);
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) + (
    (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0))
      - CASE WHEN (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) > 0 AND EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.session_id AND r.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.session_id AND p.timestamp BETWEEN NEW.timestamp - 3600000 AND NEW.timestamp + 3600000 AND p.rowid <> NEW.rowid
          AND COALESCE(p.tokens_input,0) = COALESCE(NEW.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(NEW.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(NEW.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(NEW.cache_read_tokens,0)) THEN (COALESCE(NEW.tokens_input,0) + COALESCE(NEW.tokens_output,0) + COALESCE(NEW.cache_creation_tokens,0) + COALESCE(NEW.cache_read_tokens,0)) ELSE 0 END
  ) WHERE id = NEW.session_id;
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) - (
    SELECT COALESCE(MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)), 0) FROM requests r
     WHERE r.api_request_id = NEW.api_request_id AND r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response')
  ) WHERE id IN (SELECT r.session_id FROM requests r WHERE r.api_request_id = NEW.api_request_id AND r.event_type IN ('tool','assistant_response'))
    AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = NEW.api_request_id AND p.rowid <> NEW.rowid);
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_proxy_delete;
CREATE TRIGGER trg_session_tokens_after_proxy_delete
AFTER DELETE ON proxy_requests
BEGIN
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) - (
    (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0))
      - CASE WHEN (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) > 0 AND EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM requests r WHERE r.session_id = OLD.session_id AND r.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
          AND COALESCE(r.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(r.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(r.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(r.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0))
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = OLD.session_id AND p.timestamp BETWEEN OLD.timestamp - 3600000 AND OLD.timestamp + 3600000 AND p.rowid <> OLD.rowid
          AND COALESCE(p.tokens_input,0) = COALESCE(OLD.tokens_input,0) AND COALESCE(p.tokens_output,0) = COALESCE(OLD.tokens_output,0) AND COALESCE(p.cache_creation_tokens,0) = COALESCE(OLD.cache_creation_tokens,0) AND COALESCE(p.cache_read_tokens,0) = COALESCE(OLD.cache_read_tokens,0)) THEN (COALESCE(OLD.tokens_input,0) + COALESCE(OLD.tokens_output,0) + COALESCE(OLD.cache_creation_tokens,0) + COALESCE(OLD.cache_read_tokens,0)) ELSE 0 END
  ) WHERE id = OLD.session_id;
  UPDATE sessions SET total_tokens = COALESCE(total_tokens, 0) + (
    SELECT COALESCE(MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)), 0) FROM requests r
     WHERE r.api_request_id = OLD.api_request_id AND r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response')
  ) WHERE id IN (SELECT r.session_id FROM requests r WHERE r.api_request_id = OLD.api_request_id AND r.event_type IN ('tool','assistant_response'))
    AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = OLD.api_request_id AND p.rowid <> OLD.rowid);
END;

DROP TRIGGER IF EXISTS trg_session_tokens_after_session_insert;
CREATE TRIGGER trg_session_tokens_after_session_insert
AFTER INSERT ON sessions
WHEN EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = NEW.id) OR EXISTS (SELECT 1 FROM requests r WHERE r.session_id = NEW.id)
BEGIN
  UPDATE sessions SET total_tokens = (
    (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0) + COALESCE(p.tokens_output,0) + COALESCE(p.cache_creation_tokens,0) + COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = NEW.id)
    + (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = NEW.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = r.api_request_id)
        GROUP BY r.api_request_id))
    + (SELECT COALESCE(SUM(ti + t_out + tcc + tcr),0) FROM (
        SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r WHERE r.session_id = NEW.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL
        EXCEPT SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r WHERE r.session_id = NEW.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        EXCEPT SELECT COALESCE(p.tokens_input,0) AS ti, COALESCE(p.tokens_output,0) AS t_out, COALESCE(p.cache_creation_tokens,0) AS tcc, COALESCE(p.cache_read_tokens,0) AS tcr FROM proxy_requests p WHERE p.session_id = NEW.id))
  ) WHERE id = NEW.id;
END;

-- 이미 있는 세션. 훅 행이 보관 파일에 있는 훅 전용 세션은 건드리지 않는다(076 과 같다 — 남은 행만으로는 작게 나온다).
UPDATE sessions SET total_tokens = (
    (SELECT COALESCE(SUM(COALESCE(p.tokens_input,0) + COALESCE(p.tokens_output,0) + COALESCE(p.cache_creation_tokens,0) + COALESCE(p.cache_read_tokens,0)),0) FROM proxy_requests p WHERE p.session_id = sessions.id)
    + (SELECT COALESCE(SUM(t),0) FROM (
        SELECT MAX(COALESCE(r.tokens_input,0) + COALESCE(r.tokens_output,0) + COALESCE(r.cache_creation_tokens,0) + COALESCE(r.cache_read_tokens,0)) AS t FROM requests r
        WHERE r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM proxy_requests p WHERE p.api_request_id = r.api_request_id)
        GROUP BY r.api_request_id))
    + (SELECT COALESCE(SUM(ti + t_out + tcc + tcr),0) FROM (
        SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r WHERE r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NULL
        EXCEPT SELECT COALESCE(r.tokens_input,0) AS ti, COALESCE(r.tokens_output,0) AS t_out, COALESCE(r.cache_creation_tokens,0) AS tcc, COALESCE(r.cache_read_tokens,0) AS tcr FROM requests r WHERE r.session_id = sessions.id AND r.event_type IN ('tool','assistant_response') AND r.api_request_id IS NOT NULL
        EXCEPT SELECT COALESCE(p.tokens_input,0) AS ti, COALESCE(p.tokens_output,0) AS t_out, COALESCE(p.cache_creation_tokens,0) AS tcc, COALESCE(p.cache_read_tokens,0) AS tcr FROM proxy_requests p WHERE p.session_id = sessions.id))
  )
WHERE EXISTS (SELECT 1 FROM proxy_requests p WHERE p.session_id = sessions.id)
   OR NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.session_id = sessions.id);
