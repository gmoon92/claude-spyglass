-- =============================================================================
-- 083 — 놓침 후보 판정 (5.1 HR3a, 기획 hitrate-plan 1절·K1·K4·K8·8절)
-- =============================================================================
-- 배경:
--   설명 매칭(약한 신호)으로 뽑은 놓침 후보는 사람이 판정한 것만 히트율에 들어간다(K1). 판정은 원문 보존(30일)보다
--   오래 남아야 하므로(히트 요약과 같이 365일) 원문을 다시 읽지 않아도 되게 근거를 판정 행에 같이 둔다.
--
-- 값(한 행 = 사람 턴 묶음 하나 × 문서 하나, K8):
--   - turn_id    : 묶음의 사람 턴(requests.turn_id, "<session_id>-T<n>").
--   - kind,doc   : 문서 종류·이름(meta_documents.type,name). 카탈로그 행 id 는 합치기·재스캔으로 바뀌므로 키로 쓰지 않는다.
--   - session_id, project, turn_at : 처음 판정할 때 원문에서 옮겨 둔다(세션·원문이 정리돼도 기간·프로젝트로 거를 수 있게).
--   - hour_ts    : turn_at 의 시 단위(초) — 요약 표 정리(pruneSummaryTables)와 같은 규칙.
--   - verdict    : yes(맞음 — 불렸어야 했다) | no(아님) | unknown(모름) — K4. 다시 판정하면 이 값과 judged_at 만 바뀐다.
--   - excerpt    : 그 묶음 사람 프롬프트 앞 80자, 경로는 {path} 로 바꿔 저장(기획 9절). 미리보기와 같은 codec(excerpt_algo).
--
-- 쓰기: storage queries/hit-rate/miss-judgments.ts upsertDocVerdict·deleteDocVerdict(서버 POST/DELETE /api/docs-health/verdicts).
-- 재실행 안전: IF NOT EXISTS.
-- =============================================================================

CREATE TABLE IF NOT EXISTS miss_judgments (
    turn_id      TEXT NOT NULL,
    kind         TEXT NOT NULL,
    doc          TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    project      TEXT,
    turn_at      INTEGER NOT NULL,
    hour_ts      INTEGER NOT NULL,
    verdict      TEXT NOT NULL CHECK (verdict IN ('yes', 'no', 'unknown')),
    excerpt      TEXT,
    excerpt_algo TEXT,
    judged_at    INTEGER NOT NULL,
    PRIMARY KEY (turn_id, kind, doc)
);

CREATE INDEX IF NOT EXISTS idx_miss_judgments_doc ON miss_judgments(kind, doc, turn_at);
CREATE INDEX IF NOT EXISTS idx_miss_judgments_hour ON miss_judgments(hour_ts);
