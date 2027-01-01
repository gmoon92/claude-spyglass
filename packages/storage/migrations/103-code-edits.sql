-- =============================================================================
-- 103 — 코드 한 줄을 쓴 기록을 찾는 표 code_edits
-- =============================================================================
-- 배경: 고침과 명령의 원문은 압축돼 있어 하나씩 풀어 찾으면 처음에 몇 초에서 몇 분이 걸린다.
--
-- 값(만드는 규칙은 queries/code-edits.ts 한곳): 끝난 편집이나 명령 하나가 한 행이다.
--   marks 그 줄들의 지문. 줄마다 6바이트를 이어 붙였다. 줄의 글은 담지 않고, 되돌릴 수 없다.
--         원본이 암호문이면 그 열쇠로 만든 지문이다.
--         NULL 이면 아직 못 셌다: 도구가 끝나지 않았거나 열쇠가 없다.
--   지문이 같아도 같은 줄이라고 말하지 않는다. 원문을 풀어 글자까지 대어 본 뒤에 말한다.
--
-- 갱신: 트리거를 걸지 않는다. 쓰기 Worker 가 시각으로 이어 읽는다. 어디까지 읽었는지는 metadata 의 code_edits_from, code_edits_to.
-- 지우기: 원본이 지워지면 함께 지워진다. 이 표를 모르는 옛 판이 원본을 지울 때도 그렇다.
-- 재실행 안전: IF NOT EXISTS.
-- =============================================================================

CREATE TABLE IF NOT EXISTS code_edits (
    request_id TEXT PRIMARY KEY REFERENCES requests(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL, -- edit | command
    at         INTEGER NOT NULL,
    failed     INTEGER NOT NULL DEFAULT 0, -- 돌다가 오류로 끝난 명령. 돌기 전에 막힌 것은 담지 않는다
    marks      BLOB
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_code_edits_at ON code_edits(at);
CREATE INDEX IF NOT EXISTS idx_code_edits_open ON code_edits(request_id) WHERE marks IS NULL;
