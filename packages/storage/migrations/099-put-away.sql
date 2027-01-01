-- 099 — put_away: 사용자가 「지금」 화면에서 치운 줄
--
-- 기록은 지우지 않고 치운 때만 적는다. 같은 줄에 치운 때보다 새로운 기록이 생기면 다시 나온다(queries/now-away.ts).
-- key 에는 글이나 경로를 넣지 않는다 — 암호로 저장하는 설정에서도 여기는 평문이다.
-- 보존 기간이 지난 기록의 것은 정리(session/retention.ts)가 함께 지운다. 「이건 아님」(repeat)은 남긴다 — key 가 그 부탁의 지문이다(queries/repeat-print.ts).

CREATE TABLE IF NOT EXISTS put_away (
    kind TEXT NOT NULL,
    key  TEXT NOT NULL,
    at   INTEGER NOT NULL, -- 치운 때(ms)
    PRIMARY KEY (kind, key)
) WITHOUT ROWID;
