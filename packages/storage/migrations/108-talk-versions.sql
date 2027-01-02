-- =============================================================================
-- 108 — 대화마다 쓴 Claude Code 의 버전: talk_versions
-- =============================================================================
-- 배경: 컨텍스트를 무엇으로 나눌지는 그때의 버전으로 갈린다. 사용량 수집을 켠 대화는 요청에 버전이 남지만, 켜지 않은 대화는
--   Claude Code 의 대화 기록 파일에만 있다.
--
-- 값: 버전이 바뀐 때만 한 줄. from_ts 는 그 버전으로 답한 첫 차례를 시작한 때다 — 한 차례는 한 프로그램이 돌린다.
-- 보존: 대화가 지워지면 함께 지운다.
-- 재실행 안전: IF NOT EXISTS. 옛 판은 이 표를 모르고 지나간다.
-- =============================================================================

CREATE TABLE IF NOT EXISTS talk_versions (
  session_id TEXT    NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  from_ts    INTEGER NOT NULL,
  version    TEXT    NOT NULL,
  PRIMARY KEY (session_id, from_ts)
) WITHOUT ROWID;
