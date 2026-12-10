-- =============================================================================
-- 081 — 가리기 고정 별칭 번호 (4.17 E5, 기획 대장 결정 — 한 번 준 번호는 바꾸지 않는다)
-- =============================================================================
-- 배경:
--   화면 공유용 가리기가 흐림에서 별칭("세션 12", "프로젝트 3")으로 바뀐다. 같은 세션은 화면 사이뿐 아니라
--   날짜 사이에도 같은 별칭이어야 한다(어제 공유한 "세션 12" 가 오늘 다른 세션이 되면 안 된다).
--   그래서 목록 위치가 아니라 저장된 번호를 쓴다.
--
-- 값:
--   - sessions.alias_no : 세션이 처음 기록될 때 받는 번호. 정리로 지워져도 남은 세션의 번호는 당겨지지 않는다.
--   - project_alias_numbers : 프로젝트 이름이 처음 기록될 때 받는 번호. 합쳐진 이름(070 project_aliases)은
--     화면이 대표 이름의 번호를 쓴다(storage queries/alias-numbers.ts projectAliasNumbers).
--   - alias_counters : 종류(session, project)마다 마지막으로 준 번호. MAX+1 로 매기면 가장 큰 번호의 세션이
--     지워졌을 때 그 번호를 다른 세션이 받으므로, 지워진 번호도 다시 쓰지 않게 카운터를 따로 둔다.
--
-- 쓰기: storage queries/session/write.ts createSession(이 경로 한 곳 — 훅 hook/session.ts 가 부른다) 트랜잭션 안에서
--   카운터를 올리고 번호를 넣는다. UNIQUE 색인이 같은 번호 두 번을 막는다.
-- 채우기: 기존 세션은 시작 순서(started_at, id), 프로젝트는 그 이름의 첫 세션 시작 순서로 1부터. 카운터는 마지막 번호.
--
-- 재실행 안전: ADD COLUMN 중복은 migrator 가 건너뛴다. 채우기는 번호가 없는 행·없는 이름만, 카운터는 INSERT OR IGNORE 뒤 큰 값으로.
-- =============================================================================

ALTER TABLE sessions ADD COLUMN alias_no INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_alias_no ON sessions(alias_no) WHERE alias_no IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_alias_numbers (
    project_name  TEXT PRIMARY KEY,
    alias_no      INTEGER NOT NULL UNIQUE,
    first_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS alias_counters (
    kind    TEXT PRIMARY KEY,
    last_no INTEGER NOT NULL
);

-- 순번은 임시 표에 먼저 고정한다(넣는 도중 MAX(alias_no) 가 바뀌어 번호가 밀리지 않게).
CREATE TEMP TABLE _alias_session_rank AS
SELECT id, ROW_NUMBER() OVER (ORDER BY started_at, id) + (SELECT COALESCE(MAX(alias_no), 0) FROM sessions) AS no
  FROM sessions
 WHERE alias_no IS NULL;

UPDATE sessions SET alias_no = r.no FROM _alias_session_rank AS r WHERE sessions.id = r.id;

DROP TABLE _alias_session_rank;

CREATE TEMP TABLE _alias_project_rank AS
SELECT p.project_name,
       ROW_NUMBER() OVER (ORDER BY p.first_seen_at, p.project_name) + (SELECT COALESCE(MAX(alias_no), 0) FROM project_alias_numbers) AS no,
       p.first_seen_at
  FROM (
    SELECT project_name, MIN(started_at) AS first_seen_at
      FROM sessions
     WHERE project_name IS NOT NULL
       AND project_name NOT IN (SELECT project_name FROM project_alias_numbers)
     GROUP BY project_name
  ) AS p;

INSERT INTO project_alias_numbers (project_name, alias_no, first_seen_at)
SELECT project_name, no, first_seen_at FROM _alias_project_rank;

DROP TABLE _alias_project_rank;

INSERT OR IGNORE INTO alias_counters (kind, last_no) VALUES ('session', 0), ('project', 0);

UPDATE alias_counters SET last_no = MAX(last_no, COALESCE((SELECT MAX(alias_no) FROM sessions), 0)) WHERE kind = 'session';

UPDATE alias_counters SET last_no = MAX(last_no, COALESCE((SELECT MAX(alias_no) FROM project_alias_numbers), 0)) WHERE kind = 'project';
