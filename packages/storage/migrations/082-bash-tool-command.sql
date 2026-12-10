-- =============================================================================
-- 082 — Bash 원문 명령 컬럼 (5.0.1, docs-health 콜드 응답 근본 해결)
-- =============================================================================
-- 배경:
--   requests.tool_detail 은 Bash 명령을 앞 80자로 자른다(server hook/tool-detail.ts). 규칙 기반 놓침(HR2)은
--   잘린 행마다 request_payloads 를 따로 읽어 원문을 풀었고, 30일 기간이면 1만 행을 넘어(샌드박스 사본 10,265행)
--   행마다 조회가 콜드 계산의 대부분이었다(조회 2.2~3.7초, 압축 풀기 0.2~0.5초).
--
-- 값:
--   - tool_command      : Bash tool_input.command 원문 앞 4,096자(storage request/write.ts TOOL_COMMAND_MAX).
--                         미리보기와 같은 codec(payload-codec encodeText) — 암호화를 켜면 암호화된다(명령에 비밀이 들 수 있다).
--                         '' = 과거 행 채우기에서 원문을 구하지 못함(다시 고르지 않는다). NULL = 082 이전 행(채우기 전)·Bash 가 아님.
--   - tool_command_algo : tool_command 의 codec 표지(preview_algo 와 같은 규약).
--
-- 쓰기: storage request/write.ts createRequest·createRequests 가 Bash 행의 payload 에서 뽑아 넣는다(호출부 변경 없음).
-- 과거 행: server hook/bash-command-backfill.ts 가 서버 시작 뒤 배경에서 채운다(멱등, 아래 부분 색인으로 고른다).
-- 읽기: storage hit-rate/events.ts listHitRateEvents — Bash 행마다 원문을 같이 준다.
--
-- 재실행 안전: ADD COLUMN 중복은 migrator 가 건너뛰고, 색인은 IF NOT EXISTS.
-- =============================================================================

ALTER TABLE requests ADD COLUMN tool_command TEXT;
ALTER TABLE requests ADD COLUMN tool_command_algo TEXT;

-- 채우기 대상(Bash 이면서 아직 비어 있는 행)만 담는 부분 색인 — 다 채우면 비어 작다.
CREATE INDEX IF NOT EXISTS idx_requests_bash_command_pending
  ON requests(timestamp) WHERE tool_name = 'Bash' AND tool_command IS NULL;
