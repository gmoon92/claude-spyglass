-- =============================================================================
-- 077 — 구독 한도 응답 헤더(anthropic-ratelimit-unified-*) 저장
-- =============================================================================
-- 배경:
--   Claude 구독(Pro/Max) 요청의 응답 헤더에 5시간·7일 창 사용률과 리셋 시각이 온다.
--   프록시는 이 헤더를 클라이언트로 넘기기만 하고 버려, "5시간 창 n% / 주간 n%" 를 보일 수 없었다.
--   실제 응답 캡처(2026-12-10): 5h-utilization "0.45"(0~1 비율), 5h-reset "1796926200"(epoch 초),
--   5h-status "allowed", representative-claim "seven_day" 등 13개.
--
-- 값(proxy/audit-headers.ts rateLimitColumnValue):
--   - JSON 객체: 접두 `anthropic-ratelimit-unified-` 를 뗀 이름 → 원문 값. 해석하지 않고 보관해
--     새 헤더가 생겨도 저장 코드를 다시 고치지 않는다(행당 약 400B).
--   - '{}'  : /v1/messages 2xx 응답인데 한도 헤더가 없다(API 키 등 — 구독 한도 정보 없음).
--   - NULL  : 이 컬럼 이전 행·count_tokens·헤더 없는 오류 응답 — 판단 근거가 아니다.
--
-- 읽기: storage queries/usage-limits.ts getUsageLimits — 값이 있는 최신 1행만 쓴다(계정이 바뀌어도 섞지 않음).
--   부분 색인이라 값 없는 행(옛 행 대부분)은 색인에 들어가지 않고, 최신 1행 조회가 표 전체를 훑지 않는다.
--
-- 재실행 안전: ADD COLUMN 중복은 migrator 가 건너뛰고, 색인은 IF NOT EXISTS. 백필 없음(과거 응답 헤더는 남아 있지 않다).
-- =============================================================================

ALTER TABLE proxy_requests ADD COLUMN rate_limit_json TEXT;

CREATE INDEX IF NOT EXISTS idx_proxy_requests_rate_limit
  ON proxy_requests(timestamp) WHERE rate_limit_json IS NOT NULL;
