-- =============================================================================
-- 107 — 「다듬기」의 후보로 나온 적이 있는 것: trim_seen
-- =============================================================================
-- 배경: 다듬은 것은 사람이 「했음」을 누르지 않고 앱이 알아챈다. 후보였던 것이 원래 자리에서 없어졌는지 보려면 무엇이 후보였는지 남아 있어야 한다.
--
-- 값: key 마다 한 줄이고 제자리에서 고친다. 문서, 서버, 겹친 문장만 적고 대화와 훅은 적지 않는다.
--   prints       문서는 내용의 해시 하나, 겹친 문장은 두 경로와 문장마다의 해시(JSON). 문장의 글은 적지 않는다.
--   tokens       다듬으면 줄어들 양. 재지 못했으면 NULL
--   start_tokens 마지막으로 후보였던 날에 잰, 대화를 시작할 때 읽는 양. 다듬기 전날의 값이 된다
--   seen_day     마지막으로 후보였던 날(YYYY-MM-DD). 때로 적으면 열 때마다 모든 줄을 다시 쓴다
--   gone_at      원래 자리에서 없어진 때(ms). NULL 이면 아직 있다. 제자리로 돌아오면 아래 셋과 함께 비운다
--   moved_to     옮긴 자리. 모르면 NULL
--   wanted_at, wanted_talks  없어진 뒤 14일 안에 다시 찾은 첫 때와 그런 대화의 수. 원본이 30일 뒤 지워져 여기에 남긴다
--
-- 보존: 마지막으로 후보였던 날과 없어진 때가 모두 요약의 보존 기간(기본 365일)을 넘으면 지운다(queries/session/retention.ts pruneSummaryTables).
-- 재실행 안전: IF NOT EXISTS. 옛 판은 이 표를 모르고 지나간다.
-- 목록에서 제외한 것은 put_away 의 kind 'trim' 이다.
-- =============================================================================

CREATE TABLE IF NOT EXISTS trim_seen (
  key          TEXT PRIMARY KEY,
  kind         TEXT    NOT NULL,
  name         TEXT    NOT NULL,
  place        TEXT,
  prints       TEXT,
  tokens       INTEGER,
  start_tokens INTEGER,
  seen_day     TEXT    NOT NULL,
  gone_at      INTEGER,
  moved_to     TEXT,
  wanted_at    INTEGER,
  wanted_talks INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
