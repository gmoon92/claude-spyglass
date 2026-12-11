-- =============================================================================
-- 084 — 모델별 관측 최대 컨텍스트 식 색인 (5.1 C7 첫 로드)
-- =============================================================================
-- 배경:
--   getModelMaxTokens(storage domain/model-limits.ts) 는 모델마다 관측 최대 컨텍스트를
--   getObservedMaxContextForModel(storage queries/model-limits.ts) 로 읽는다. 쿼리는 idx_proxy_requests_model 로
--   그 모델 행을 찾은 뒤 행마다 테이블을 다시 읽어 세 토큰 칸을 더했다. 운영 DB 사본에서 opus 2.2만 행 1.4초(콜드·웜 같음),
--   bun:sqlite 는 동기라 그동안 메인 스레드가 멈춘다. 캐시가 60초라 1분마다 다시 돌고, 홈 첫 로드 CPU 프로파일 1위였다
--   (/api/status 까지 5~7초 대기).
--
-- 값:
--   쿼리의 MAX 식과 같은 식을 색인 칸으로 둔다(식이 다르면 플래너가 쓰지 않는다 — 두 곳을 같이 고친다).
--   (model, 식) 순서라 model = ? 범위의 맨 끝 한 칸만 읽는다(MAX 최적화, 덮는 색인). 운영 사본 측정: 1.4초 → 1ms 미만.
--   색인 만들기는 운영 사본에서 1.2초, 기동 때 한 번.
--
-- 재실행 안전: IF NOT EXISTS. 테이블·컬럼 변경 없음.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_proxy_requests_model_context
  ON proxy_requests(
    model,
    (COALESCE(tokens_input, 0) + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0))
  )
  WHERE model IS NOT NULL;
