-- =============================================================================
-- 090 — 실린 지침 문서의 내용 해시
-- =============================================================================
-- 배경:
--   InstructionsLoaded 이벤트에는 경로와 사유만 있고 내용이 없다. Read·Bash·Skill 로 읽은 문서도 어느 판이었는지 모른다.
--   그래서 규칙을 고친 뒤 나온 교정이 "새 판이 실렸는데도" 나온 것인지 "실리지 않아" 나온 것인지 가를 수 없었다.
--
-- 값:
--   - source       : instructions(InstructionsLoaded) | read | bash | skill
--   - ref_id       : instructions 는 claude_events.event_id, 나머지는 tool_use_id
--   - content_hash : 그때의 파일 전체 sha256 hex(079 meta_document_versions 와 같은 식). status 가 ok 일 때만 있다.
--   - status       : ok | changed | unmatched | missing | unresolved | unreadable | skipped (뜻은 queries/doc-loads.ts)
--   - part         : 읽은 범위 full | partial. Bash 출력에서 내용을 찾지 못했으면 NULL(읽었는지 모름)
--
-- 쓰기: server hook/doc-loads.ts (훅에 응답한 뒤). 읽기: queries/hub-measure.ts getInstructionLoadStats.
-- 보관: claude_events 와 같은 기간(queries/session/retention.ts).
--
-- 재실행 안전: IF NOT EXISTS. 백필 없음 — 지난 기록은 그때 내용을 알 수 없다. 새 빈 표와 그 색인만 만들므로
--   기존 표를 훑지 않는다.
-- =============================================================================

CREATE TABLE IF NOT EXISTS doc_loads (
    id           INTEGER PRIMARY KEY,
    source       TEXT NOT NULL,
    ref_id       TEXT NOT NULL,
    session_id   TEXT NOT NULL,
    agent_id     TEXT,
    cwd          TEXT,
    loaded_at    INTEGER NOT NULL,
    file_path    TEXT NOT NULL,
    content_hash TEXT,
    bytes        INTEGER,
    status       TEXT NOT NULL,
    part         TEXT
);

-- 같은 훅이 두 번 와도 한 행(Bash 하나가 문서 여러 개를 읽을 수 있어 경로까지 넣는다).
CREATE UNIQUE INDEX IF NOT EXISTS idx_doc_loads_ref ON doc_loads(ref_id, file_path);
-- 기간 조회와 보관 정리.
CREATE INDEX IF NOT EXISTS idx_doc_loads_time ON doc_loads(loaded_at);
