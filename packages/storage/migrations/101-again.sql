-- =============================================================================
-- 101 — 「또」: 되풀이된 것(again_groups, again_days, again_marks)
-- =============================================================================
-- 배경: Claude 가 또 막힌 것과 내가 또 한 말을 30일 위에 세우고, 고친 뒤 또 나오는지 본다. 원본은 30일 뒤 지워지므로 날마다의 수를 따로 남긴다.
--
-- 값(만드는 규칙은 queries/again/ 한곳):
--   again_groups 묶음 하나. key 는 되돌릴 수 없는 지문이라 글이 지워진 뒤에도 같은 것을 알아본다.
--                text 와 sample 은 원본을 암호로 저장하면 여기서도 암호문이고, 마지막으로 나온 지 30일이 지나면 비운다.
--   again_days   묶음 × 날 × 대화. 그 대화의 그날을 원본에서 다시 세어 바꿔 넣으므로 몇 번을 세어도 값이 같다.
--   again_marks  문서에 넣으려고 복사한 것, 그리고 들어간 날(금).
--
-- 갱신: 트리거를 걸지 않는다 — 옛 판으로 돌아가도 트리거는 계속 돈다. 쓰기 Worker 가 claude_events 의 id 를 따라가며 센다.
--   어디까지 셌는지는 metadata 의 again_seen_id 다. 지난 기록과 옛 판이 도는 동안 들어온 것도 같은 길로 담긴다.
--   내가 한 말은 find_texts(098)를 한 시간에 한 번까지 통째로 다시 묶는다.
--
-- 재실행 안전: IF NOT EXISTS.
-- =============================================================================

CREATE TABLE IF NOT EXISTS again_groups (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL,    -- wall: 막힌 것, said: 내가 한 말
    sort        TEXT,             -- wall 만: wall(세운다), path(없는 파일), script(한 번 쓴 스크립트의 오류). 뒤의 둘은 담기만 한다
    key         TEXT NOT NULL,
    tool        TEXT,
    explain     TEXT,             -- 흔한 막힘의 이름을 찾는 열쇠. 글을 비운 뒤에도 남는다
    text        TEXT,
    text_algo   TEXT,
    sample      TEXT,             -- 원문 하나, 가장 새것
    sample_algo TEXT,
    first_at    INTEGER NOT NULL,
    last_at     INTEGER NOT NULL,
    UNIQUE (kind, key)
);

CREATE TABLE IF NOT EXISTS again_days (
    group_id   INTEGER NOT NULL,
    day        TEXT NOT NULL,     -- 그때 이 Mac 의 날짜
    session_id TEXT NOT NULL,
    n          INTEGER NOT NULL,
    PRIMARY KEY (group_id, day, session_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_again_days_session ON again_days(session_id, day);

CREATE TABLE IF NOT EXISTS again_marks (
    key         TEXT NOT NULL,    -- 화면이 아는 번호. 까닭이 같아 합친 줄은 w.<풀이의 열쇠>, 나머지는 again_groups.key
    copied_at   INTEGER NOT NULL, -- picked 면 고른 때
    how         TEXT NOT NULL,    -- copied: 넣을 줄, asked: 부탁할 글, picked: 사람이 문서를 고름, confirmed: 물은 문서가 맞다고 함, dropped: 저절로 선 금을 되돌림
    line        TEXT,             -- 복사한 줄. asked 와 picked 는 빈다
    line_algo   TEXT,
    prints      TEXT,             -- 복사한 때 그 프로젝트 문서의 지문(JSON 경로 → 지문)
    prints_algo TEXT,
    doc_path    TEXT,             -- 들어간 문서. 아직 모르면 빈다
    found_at    INTEGER,          -- 들어간 때
    exact       INTEGER,          -- 0 이면 found_at 은 들어 있는 것을 확인한 때다
    PRIMARY KEY (key, copied_at)
) WITHOUT ROWID;
