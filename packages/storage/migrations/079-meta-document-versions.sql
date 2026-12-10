-- =============================================================================
-- 079 — 메타 문서 내용 이력 (DF5, ADR-008 결정 2)
-- =============================================================================
-- 배경:
--   meta_documents 는 first_seen_at·last_seen_at·deleted_at 만 갖고, 다시 스캔하면 description 등을
--   덮어쓴다(024, storage queries/meta-document.ts SQL_UPSERT_META_DOC). 그래서 "이 스킬을 언제 고쳤나" 를
--   알 수 없어, 히트율을 문서를 고친 날 전후로 나눌 수 없었다.
--
-- 값:
--   - content_hash : 파일 전체(frontmatter + 본문) sha256 hex. meta-docs synchronizer 가 동기화 때 계산한다.
--   - 한 행 = 같은 내용이 이어진 구간. 직전 행과 해시가 같으면 그 행의 last_seen_at 만 늘린다.
--     해시가 다르면 새 행이다 — 예전 내용으로 되돌려도 새 행(A → B → A 는 3행)이라 바뀐 날이 남는다.
--     그래서 (meta_document_id, content_hash) 를 UNIQUE 로 두지 않는다.
--
-- 쓰기: storage queries/meta-document.ts recordMetaDocumentVersion (synchronizer upsertOne 뒤).
-- 읽기: 같은 파일 listMetaDocumentVersions — 문서 하나의 이력을 시간순으로.
-- 문서 행이 지워지면 이력도 함께 지운다(ON DELETE CASCADE — meta_doc_resolutions 와 같은 규칙).
--
-- 재실행 안전: IF NOT EXISTS. 백필 없음(과거 내용은 남아 있지 않다 — 다음 동기화가 첫 행을 만든다).
-- =============================================================================

CREATE TABLE IF NOT EXISTS meta_document_versions (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    meta_document_id INTEGER NOT NULL REFERENCES meta_documents(id) ON DELETE CASCADE,
    content_hash     TEXT NOT NULL,
    first_seen_at    INTEGER NOT NULL,
    last_seen_at     INTEGER NOT NULL
);

-- 직전 행 찾기(쓰기마다)와 문서별 이력 읽기 — 둘 다 문서 id 로 좁히고 시간순.
CREATE INDEX IF NOT EXISTS idx_meta_doc_versions_doc
    ON meta_document_versions(meta_document_id, first_seen_at);
