/**
 * 같은 API 응답 판정 — 도구 탭(aggregate-tool.ts)·메타 문서(meta-document.ts) 토큰 집계가 함께 쓰는 SQL 조각.
 * 두 화면 모두 '응답 토큰' 을 보이므로 같은 규칙으로 더한다: 같은 응답은 한 번, 토큰을 정확히 읽은(high) 행만.
 */

import { rowTokensSql } from '../../domain/token-math';

/**
 * 같은 API 응답을 가리는 키 — 토큰을 응답마다 한 번만 더하기 위해 쓴다(ux-clarity D-3 후속, 4.16.1).
 *
 * transcript 는 한 응답의 블록마다 같은 usage 를 반복해 적어, 한 응답에서 같은 도구를 병렬로 3번 실행하면
 * 도구 행 3개가 같은 응답 토큰을 갖는다. 그대로 더하면 도구 탭 토큰이 실행 수만큼 부풀었다.
 * 규칙은 대시보드 토큰(token-usage.ts dedupeHookRows)과 같다:
 *  - 응답 id(api_request_id)가 있으면 세션 + id.
 *  - 없으면(그 수정 전에 쌓인 프록시 없는 행) 세션 + usage 4값(입력·출력·캐시 쓰기·읽기).
 *  - 토큰이 모두 0 이면 행마다 따로(묶을 근거가 없다).
 * 호출 수·실행 시간은 실행마다 세므로 이 키를 쓰지 않는다 — 토큰 합·평균에만 쓴다.
 */
export const RESPONSE_KEY_EXPR = `
  CASE
    WHEN COALESCE(api_request_id, '') <> ''
      THEN 'id|' || session_id || '|' || api_request_id
    WHEN COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0)
         + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) > 0
      THEN 'u|' || session_id || '|' || COALESCE(tokens_input, 0) || '|' || COALESCE(tokens_output, 0)
           || '|' || COALESCE(cache_creation_tokens, 0) || '|' || COALESCE(cache_read_tokens, 0)
    ELSE 'row|' || id
  END
`.trim();

/** 행마다 '같은 응답 안 첫 행' 순번 — partitionBy 앞에 묶음(도구 라벨 등)을 더하면 (묶음, 응답)마다 첫 행이 1. */
export function responseRank(partitionPrefix?: string): string {
  const parts = partitionPrefix ? `${partitionPrefix}, ${RESPONSE_KEY_EXPR}` : RESPONSE_KEY_EXPR;
  return `ROW_NUMBER() OVER (PARTITION BY ${parts} ORDER BY timestamp, id)`;
}

/**
 * 서브쿼리가 고를 '응답 토큰' 열 — `${CALL_TOKENS_COLUMN}` 처럼 SELECT 에 넣는다.
 * 4종 합(입력+출력+캐시 쓰기+캐시 읽기, domain/token-math.ts)이다. 저장된 requests.tokens_total 은 훅이
 * 입력+출력만 적어(server hook/handlers/post-tool-use.handler.ts) 캐시가 빠지므로 여기서 쓰지 않는다 —
 * 지난 행도 4종 컬럼으로 다시 세므로 마이그레이션이 필요 없다.
 */
export const CALL_TOKENS_COLUMN = `${rowTokensSql()} AS call_tokens`;

/**
 * '응답 토큰' 합 — 같은 응답 안 첫 행(resp_rn = 1)이면서 토큰을 정확히 읽은(tokens_confidence='high') 행만 더한다.
 * low·error 행은 호출 수에는 들어가지만 토큰에는 들어가지 않는다. 쓰는 쪽 서브쿼리는 resp_rn·tokens_confidence·
 * call_tokens(CALL_TOKENS_COLUMN) 을 가져야 한다.
 */
export const DEDUP_TOKEN_SUM = `SUM(CASE WHEN resp_rn = 1 AND tokens_confidence='high' THEN call_tokens ELSE 0 END)`;
/** '응답 토큰' 평균 — DEDUP_TOKEN_SUM 과 같은 행만. */
export const DEDUP_TOKEN_AVG = `AVG(CASE WHEN resp_rn = 1 AND tokens_confidence='high' THEN call_tokens ELSE NULL END)`;
