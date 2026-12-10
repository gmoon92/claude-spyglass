-- =============================================================================
-- 080 — 턴 단위 히트 요약 (5.1 E4, 기획 최종본 E4·5절)
-- =============================================================================
-- 배경:
--   규칙 기반 놓침(HR2)은 원본(requests·request_payloads)을 읽어 조회 때 계산한다. 원본은 30일 뒤 정리되므로
--   그대로 두면 히트율 근거(어느 묶음에서 불렸나·손으로 했나)가 같이 사라진다. 묶음별 판정만 365일 남긴다.
--
-- 값(한 행 = 사람 턴 묶음 하나 × 규칙 문서 하나, 판정이 있는 조합만):
--   - turn_id  : 묶음의 사람 턴(근거 턴 링크가 여는 곳, 기획 Q-B2). 출처 모름 묶음이면 그 첫 턴.
--   - turn_at  : 묶음 첫 프롬프트 시각(ms). hour_ts 는 그 시 단위(초) — 요약 표 정리(pruneSummaryTables)와 같은 규칙.
--   - origin   : human | unknown.
--   - doc,kind : 규칙 문서. doc '' 는 규칙과 엮이지 않은 출처 모름 묶음(보류 묶음 수 held_groups 를 맞추는 묶음 행).
--   - verdict  : called | guided(지침 적용 중) | direct(/이름) | manual(놓침) | held(보류).
--   - excerpt  : manual 의 명령 조각 최대 120자(가리기 대상 — 읽는 쪽이 가리기 켜면 바꾼다). 원문은 다시 저장하지 않는다(CON-031).
--
-- 쓰기: storage hit-rate/turn-summary.ts upsertTurnHitSummary(멱등 — 같은 묶음 × 문서는 갱신).
--   server 유지보수가 원본 정리 전에 최근 2일을, 첫 실행에 보존 30일 전체를 Worker 에서 판정해 넣는다.
-- 재실행 안전: IF NOT EXISTS.
-- =============================================================================

CREATE TABLE IF NOT EXISTS turn_hit_summary (
    session_id  TEXT NOT NULL,
    turn_id     TEXT NOT NULL,
    turn_at     INTEGER NOT NULL,
    hour_ts     INTEGER NOT NULL,
    origin      TEXT NOT NULL CHECK (origin IN ('human', 'unknown')),
    doc         TEXT NOT NULL,
    kind        TEXT NOT NULL,
    verdict     TEXT NOT NULL CHECK (verdict IN ('called', 'guided', 'direct', 'manual', 'held')),
    excerpt     TEXT,
    computed_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, turn_id, kind, doc)
);

CREATE INDEX IF NOT EXISTS idx_turn_hit_summary_hour ON turn_hit_summary(hour_ts);
CREATE INDEX IF NOT EXISTS idx_turn_hit_summary_doc ON turn_hit_summary(doc, hour_ts);
