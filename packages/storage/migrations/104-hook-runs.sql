-- =============================================================================
-- 104 — 훅·도구별 시간과 토큰(L24): hook_names, hook_runs, hook_waits, hook_files, talk_tools
-- =============================================================================
-- 배경: 훅마다 걸린 시간은 Claude Code 가 대화 기록 파일에만 적는다. 파일이 커서 열 때마다 읽을 수 없어 날마다의 값을 모아 둔다.
--   도구 설명은 저장한 요청 본문에 있는데, 본문은 며칠 뒤 보관 파일로 옮겨져 그때그때 적어 둔다.
--
-- 값(만드는 규칙은 server hook-times/ 와 queries/hook-tools/ 에 있다):
--   hook_names  훅 하나 = 실행 시점 × 도구 × 명령. command 는 비밀번호와 키를 가린 글이다.
--   hook_runs   훅 × 날 × 대화. due 는 첫 기록과 마지막 기록 사이에 실행됐어야 할 횟수이고, 모르는 실행 시점이면 0 이다.
--   hook_waits  날 × 대화. 겹친 시간을 한 번만 센 기다린 시간.
--   hook_files  대화 기록 파일을 어디까지 읽었나. state 는 이어 읽을 때 쓰는 셈의 중간값이다.
--   talk_tools  대화마다 마지막 요청에 실린 도구. 미뤄 두고 아직 불러오지 않은 도구는 없다.
--
-- 갱신: 트리거를 걸지 않는다. 쓰기 Worker(server runtime/usage-sync.ts)가 이어 센다.
-- 재실행 안전: IF NOT EXISTS. 옛 판은 이 표를 모르고 지나간다.
-- =============================================================================

CREATE TABLE IF NOT EXISTS hook_names (
    id           INTEGER PRIMARY KEY,
    key          TEXT NOT NULL UNIQUE,  -- 가린 명령으로 만든 지문
    event        TEXT NOT NULL,         -- PreToolUse, Stop …
    tool         TEXT NOT NULL,         -- 도구 앞뒤의 훅이 아니면 ''
    command      TEXT NOT NULL,
    command_algo TEXT
);

CREATE TABLE IF NOT EXISTS hook_runs (
    hook_id    INTEGER NOT NULL,
    day        TEXT NOT NULL,           -- 그때 이 Mac 의 날짜
    session_id TEXT NOT NULL,
    runs       INTEGER NOT NULL,        -- 기록에 남은 실행
    late       INTEGER NOT NULL,        -- 그 가운데 시간 초과
    due        INTEGER NOT NULL,
    ms         TEXT NOT NULL,           -- 걸린 시간을 쉼표로 이은 것. 시간이 안 적힌 실행은 없다
    saved      INTEGER NOT NULL,        -- 함께 실행된 훅 가운데 가장 길었을 때, 둘째와의 차이의 합
    slow       TEXT NOT NULL,           -- 오래 걸린 것 몇 개 [[때, ms, 시간 초과 1|0]]
    PRIMARY KEY (hook_id, day, session_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS hook_waits (
    day        TEXT NOT NULL,
    session_id TEXT NOT NULL,
    ms         INTEGER NOT NULL,
    PRIMARY KEY (day, session_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS hook_files (
    path       TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    offset     INTEGER NOT NULL,
    state      TEXT NOT NULL,           -- 훅의 이름(가린 명령)이 들어 있다
    state_algo TEXT,
    read_at    INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS talk_tools (
    session_id TEXT PRIMARY KEY,
    at         INTEGER NOT NULL,        -- 그 요청의 때
    tools      TEXT NOT NULL            -- [[이름, 글자 수, 영어 아닌 글자 수, 이 설명을 처음 본 때, 낱말·숫자·기호의 수]]
) WITHOUT ROWID;
