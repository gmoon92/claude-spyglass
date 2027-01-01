-- 100 — day_totals: 하루의 합계. 지우지 않는다
--
-- 배경: 원본은 30일, 시간 합계는 365일 뒤 지워진다. 만든 파일·끝낸 할 일·내 부탁·누구의 대화였는지는 원본에만 있어 30일 뒤에는 셀 수 없다.
-- 값: (날, 프로젝트)마다 한 줄이고 project_name 이 '' 인 줄이 그날 전체다. 파일과 문서는 겹치지 않게 세므로 프로젝트의 줄을 더해도 전체가 되지 않는다.
--   NULL 은 모르는 것이다(원본이 없거나 아직 기록하지 않던 때). 0 과 다르다.
--   이름이 남는 것은 프로젝트와 모델뿐이다. 말, 파일 이름, 문서 이름은 넣지 않는다.
-- 갱신: 트리거가 없다. 서버가 끝난 날을 뒤에서 세고 이레 동안 날마다 다시 센다(queries/day-totals.ts). 어디까지 셌는지는 metadata 의 day_totals_at.

CREATE TABLE IF NOT EXISTS day_totals (
    day           TEXT NOT NULL, -- tz 로 나눈 날 'YYYY-MM-DD'
    project_name  TEXT NOT NULL,
    weight        REAL NOT NULL, -- 쓴 양(domain/usage-weight.ts). mine + worker 보다 크면 나머지는 누구의 것인지 모른다. 대화 수도 그렇다
    weight_mine   REAL NOT NULL,
    weight_worker REAL NOT NULL,
    models        TEXT NOT NULL, -- {"모델": 쓴 양}. 모르는 모델은 ''
    talks         INTEGER NOT NULL,
    talks_mine    INTEGER NOT NULL,
    talks_worker  INTEGER NOT NULL,
    asks_mine     INTEGER, -- 사람이 내 대화에 친 부탁
    files_made    INTEGER, -- Write 로 쓴 파일. 임시 폴더의 것은 뺀다
    files_edited  INTEGER, -- 편집 도구로 쓰거나 고친 파일(files_made 포함)
    tasks_done    INTEGER,
    failures      INTEGER, -- 도구의 실패. 사람이 멈춘 것은 뺀다
    stuck         INTEGER, -- 거듭 막힌 묶음(queries/friction.ts)
    docs_called   INTEGER, -- 불린 스킬·에이전트·명령의 수
    doc_calls     INTEGER, -- 그것을 부른 수
    docs_missed   INTEGER, -- 불러야 할 때 놓친 수. 규칙에 명령이 적힌 문서만(turn_hit_summary)
    tz            TEXT NOT NULL,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (day, project_name)
) WITHOUT ROWID;
