-- =============================================================================
-- 074 — CAS 조각 목록을 요청당 1행(artifact id 목록)으로 압축 (manifest 'chunks/v2')
-- =============================================================================
-- 배경 (2026-12-07 운영 실측):
--   proxy_request_chunks(request_id, seq, chunk_hash) 가 조각 1개당 1행이라 141만 행.
--   테이블 153MB + idx_prc_chunk_hash 116MB + PK 인덱스 75MB = 344MB 로, 정작 조각 본문(artifacts 66MB)의
--   5배를 넘었다. 요청당 평균 278조각 × (UUID 36B + 해시 64B + 인덱스 2벌).
--
-- 변경:
--   1) artifacts.id — 참조용 정수 키. 컬럼으로 저장한 값이라 VACUUM 에도 바뀌지 않는다(암묵 rowid 와 다름).
--      기존 행은 지금의 rowid 로 1회 채우고, 새 행은 artifact_id_seq(AUTOINCREMENT)에서 받는다 —
--      GC 로 지워진 id 를 재사용하지 않아, 지워진 id 를 가리키던 캐시가 엉뚱한 본문을 읽는 일이 없다.
--   2) proxy_requests.payload_manifest = 조각 순서대로의 artifacts.id 를 쉼표로 이은 TEXT(요청당 ~1.7KB),
--      payload_manifest_algo = 'chunks/v2'.
--   3) proxy_request_chunks 와 그 인덱스를 지운다.
--
-- ⚠️ 재실행 안전(멱등): migrator 는 버전이 뒤로 밀린 DB 에서 이미 적용한 마이그레이션을 다시 돌린다.
--   테이블을 새로 만들어 복사하는 방식은 재실행 때 id 가 다시 매겨져 manifest 를 깨뜨리므로 쓰지 않는다.
--   모든 문장이 두 번째 실행에서 no-op 이 되도록 짰다(ADD COLUMN 중복은 migrator 가 건너뜀).
--
-- 읽기·GC: 재조립 queries/proxy-payload.ts, ref_count 차감 queries/session/retention.ts
--   (둘 다 json_each('[' || payload_manifest || ']') 로 id 목록을 펼친다).
-- =============================================================================

ALTER TABLE artifacts ADD COLUMN id INTEGER;

UPDATE artifacts SET id = rowid WHERE id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_artifacts_id ON artifacts(id);

-- id 발급기. 행은 발급 직후 지운다 — sqlite_sequence 가 최댓값을 기억해 재사용하지 않는다.
CREATE TABLE IF NOT EXISTS artifact_id_seq (id INTEGER PRIMARY KEY AUTOINCREMENT);

INSERT INTO artifact_id_seq (id)
SELECT MAX(id) FROM artifacts
 WHERE (SELECT COUNT(*) FROM artifact_id_seq) = 0
HAVING MAX(id) IS NOT NULL;

DELETE FROM artifact_id_seq;

ALTER TABLE proxy_requests ADD COLUMN payload_manifest TEXT;

-- 재실행 때 원래 테이블이 이미 없으면 빈 테이블로 대신해 아래 UPDATE 가 no-op 이 되게 한다.
CREATE TABLE IF NOT EXISTS proxy_request_chunks (
  request_id TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  chunk_hash TEXT NOT NULL,
  PRIMARY KEY (request_id, seq)
);

UPDATE proxy_requests
   SET payload_manifest = (
         SELECT group_concat(a.id, ',' ORDER BY c.seq)
           FROM proxy_request_chunks c
           JOIN artifacts a ON a.hash = c.chunk_hash
          WHERE c.request_id = proxy_requests.id
       ),
       payload_manifest_algo = 'chunks/v2'
 WHERE payload_manifest_algo = 'chunks/v1';

DROP INDEX IF EXISTS idx_prc_chunk_hash;

DROP TABLE IF EXISTS proxy_request_chunks;
