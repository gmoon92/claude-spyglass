-- =============================================================================
-- 098 — 찾을 글만 모은 표 find_texts
-- =============================================================================
-- 배경: 글은 requests 의 넓은 행과 압축된 본문에 흩어져 있어, 30일을 훑으면 디스크에서 처음 읽을 때 4초가 넘는다.
--   찾을 글만 모으면 32MB 라 통째로 훑어도 0.1초 안이다. 낱말 색인(FTS5)은 글자를 셋씩 잘라 「배포」 같은 두 글자를 못 찾아 쓰지 않는다.
--
-- 값(만드는 규칙은 queries/find-texts.ts 한곳):
--   mine     사람이 친 말(prompt_origin = 'human') 전문
--   answer   Claude 의 답 앞 2,000자
--   decision AskUserQuestion 의 물음과 고른 답. 물음마다 한 행(part)
--   file     편집 도구로 고친 파일의 경로
--   원본을 암호로 저장하면 여기서도 암호문이고 text_algo 에 방식을 적는다. 파일 경로는 원본(tool_detail)이 평문이라 여기서도 평문이고,
--   본문에서 꺼낸 경로(노트북)는 본문을 따라 암호문이다.
--   열쇠가 없어 풀지 못한 행은 표시(kind = 'find-locked')를 남겨 열쇠가 돌아오면 담는다.
--
-- 갱신: 본문을 풀어야 해서 SQL 만으로는 담지 못한다. 트리거는 바뀐 행의 id 만 recount_queue(094, kind = 'find')에 적고, 담는 일은
--   쓰기 Worker 가 한다. 지우기는 풀 것이 없으므로 트리거가 원본과 같은 트랜잭션에서 한다.
--   이미 적힌 표시는 WHERE NOT EXISTS 로 거른다. OR IGNORE 는 바깥 문장이 UPSERT(request_payloads 저장)면 듣지 않아, 본문의 저장까지 되돌린다.
--   requests 를 새로 만드는 마이그레이션은 트리거도 다시 만들어야 한다.
--
-- 채우기: 지난 행은 쓰기 Worker 가 최신부터 채운다. metadata 의 find_texts_covered_from 이 어디까지 채웠는지다(0 = 모두).
--
-- 재실행 안전: IF NOT EXISTS, DROP TRIGGER IF EXISTS, INSERT OR IGNORE.
-- =============================================================================

CREATE TABLE IF NOT EXISTS find_texts (
    request_id TEXT NOT NULL,
    part       INTEGER NOT NULL, -- 한 행에서 글이 여럿 나올 때의 차례. 보통 0
    kind       TEXT NOT NULL,
    at         INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    turn_id    TEXT,
    text       TEXT NOT NULL,
    text_algo  TEXT,             -- NULL = 평문
    is_last    INTEGER NOT NULL DEFAULT 0, -- answer 만: 턴의 마지막 답인가. 아래 트리거가 맞춘다
    PRIMARY KEY (request_id, part)
);
CREATE INDEX IF NOT EXISTS idx_find_texts_at ON find_texts(at);
CREATE INDEX IF NOT EXISTS idx_find_texts_turn ON find_texts(session_id, turn_id, kind, at);
CREATE INDEX IF NOT EXISTS idx_find_texts_last ON find_texts(session_id, turn_id) WHERE is_last = 1;
CREATE INDEX IF NOT EXISTS idx_find_texts_file ON find_texts(text, at) WHERE kind = 'file';

DROP TRIGGER IF EXISTS trg_find_after_request_insert;
CREATE TRIGGER trg_find_after_request_insert
AFTER INSERT ON requests
WHEN NEW.type = 'response' OR (NEW.type = 'prompt' AND NEW.prompt_origin = 'human')
  OR (NEW.type = 'tool_call' AND COALESCE(NEW.event_type, 'tool') = 'tool'
      AND NEW.tool_name IN ('AskUserQuestion', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'))
BEGIN
  INSERT INTO recount_queue (kind, session_id, item) SELECT 'find', '', NEW.id
   WHERE NOT EXISTS (SELECT 1 FROM recount_queue WHERE kind = 'find' AND session_id = '' AND item = NEW.id);
END;

-- 도구 호출은 끝날 때, 프롬프트는 누가 쳤는지 나중에 정해질 때 여기로 들어온다.
DROP TRIGGER IF EXISTS trg_find_after_request_update;
CREATE TRIGGER trg_find_after_request_update
AFTER UPDATE OF timestamp, session_id, turn_id, type, event_type, tool_name, tool_detail, preview, prompt_origin ON requests
WHEN NEW.type IN ('response', 'prompt')
  OR NEW.tool_name IN ('AskUserQuestion', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit')
BEGIN
  INSERT INTO recount_queue (kind, session_id, item) SELECT 'find', '', NEW.id
   WHERE NOT EXISTS (SELECT 1 FROM recount_queue WHERE kind = 'find' AND session_id = '' AND item = NEW.id);
END;

-- 끝난 행의 본문만 나중에 채워지기도 한다(고른 답이 늦게 온다).
DROP TRIGGER IF EXISTS trg_find_after_payload_update;
CREATE TRIGGER trg_find_after_payload_update
AFTER UPDATE OF payload ON request_payloads
WHEN EXISTS (SELECT 1 FROM requests r WHERE r.id = NEW.request_id AND (r.type = 'prompt' OR r.tool_name = 'AskUserQuestion'))
BEGIN
  INSERT INTO recount_queue (kind, session_id, item) SELECT 'find', '', NEW.request_id
   WHERE NOT EXISTS (SELECT 1 FROM recount_queue WHERE kind = 'find' AND session_id = '' AND item = NEW.request_id);
END;

-- 보관 파일로 옮기는 행(archive_index 에 먼저 적고 지운다)은 지운 것이 아니라 그대로 둔다. 그 뒤의 기한은 정리(session/retention.ts)가 지킨다.
DROP TRIGGER IF EXISTS trg_find_after_request_delete;
CREATE TRIGGER trg_find_after_request_delete
AFTER DELETE ON requests
WHEN NOT EXISTS (SELECT 1 FROM archive_index a WHERE a.src_table = 'requests' AND a.row_id = OLD.id)
BEGIN
  DELETE FROM find_texts WHERE request_id = OLD.id;
END;

DROP TRIGGER IF EXISTS trg_find_after_session_delete;
CREATE TRIGGER trg_find_after_session_delete
AFTER DELETE ON sessions
BEGIN
  DELETE FROM find_texts WHERE session_id = OLD.id;
END;

-- 턴의 마지막 답은 하나다. 답은 시각 순서대로 오지 않을 수 있어(옛 행 채우기, 밀린 답) 넣고 지울 때마다 다시 정한다.
DROP TRIGGER IF EXISTS trg_find_last_after_insert;
CREATE TRIGGER trg_find_last_after_insert
AFTER INSERT ON find_texts
WHEN NEW.kind = 'answer' AND NEW.turn_id IS NOT NULL
BEGIN
  UPDATE find_texts SET is_last = 0
   WHERE session_id = NEW.session_id AND turn_id = NEW.turn_id AND is_last = 1;
  UPDATE find_texts SET is_last = 1
   WHERE rowid = (SELECT rowid FROM find_texts WHERE session_id = NEW.session_id AND turn_id = NEW.turn_id AND kind = 'answer'
                   ORDER BY at DESC, rowid DESC LIMIT 1);
END;

DROP TRIGGER IF EXISTS trg_find_last_after_delete;
CREATE TRIGGER trg_find_last_after_delete
AFTER DELETE ON find_texts
WHEN OLD.is_last = 1 AND OLD.turn_id IS NOT NULL
BEGIN
  UPDATE find_texts SET is_last = 1
   WHERE rowid = (SELECT rowid FROM find_texts WHERE session_id = OLD.session_id AND turn_id = OLD.turn_id AND kind = 'answer'
                   ORDER BY at DESC, rowid DESC LIMIT 1);
END;

INSERT OR IGNORE INTO metadata (key, value)
SELECT 'find_texts_covered_from', '0' WHERE NOT EXISTS (SELECT 1 FROM requests);
