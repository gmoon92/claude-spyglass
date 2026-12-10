/**
 * proxy 모듈 — 클라이언트/응답 헤더에서 감사 메타 추출 (v20)
 *
 * 책임:
 *  - 요청 헤더(클라이언트 측): user-agent, x-app, anthropic-beta, x-stainless-* (SDK 메타)
 *  - 응답 헤더(Anthropic 측): anthropic-organization-id, request-id (api_request_id의 msg_xxx와 별개의 req_xxx),
 *    구독 한도 anthropic-ratelimit-unified-* (5시간·7일 창 사용률·리셋 — Migration 077 rate_limit_json)
 *  - SDK 메타 4종을 단일 JSON 컬럼(client_meta_json)으로 묶어 정규화
 *
 * 외부 노출:
 *  - extractClientHeaders(req) : 요청 헤더에서 client_user_agent / client_app / anthropic_beta / client_meta_json 추출
 *  - extractResponseHeaders(res): 응답 헤더에서 anthropic_org_id / anthropic_request_id / 한도 헤더 JSON 추출
 *  - rateLimitColumnValue(rateLimit, path, status): rate_limit_json 에 넣을 값('{}'·NULL 규칙)
 *
 * 호출자: handler.ts (요청 진입 시 / 응답 도착 후 createProxyRequest 직전)
 * 의존성: 없음
 */

/**
 * 요청 헤더에서 클라이언트/요청 감사 메타 추출.
 *
 * @returns DB의 proxy_requests.client_* 및 anthropic_beta 컬럼에 그대로 들어갈 값들
 */
export function extractClientHeaders(req: Request): {
  clientUserAgent: string | null;
  clientApp: string | null;
  anthropicBeta: string | null;
  clientMeta: string | null;
} {
  const clientUserAgent = req.headers.get('user-agent') || null;
  const clientApp = req.headers.get('x-app') || null;
  const anthropicBeta = req.headers.get('anthropic-beta') || null;

  const sdkPackageVersion = req.headers.get('x-stainless-package-version') || null;
  const sdkRuntime = req.headers.get('x-stainless-runtime') || null;
  const sdkRuntimeVersion = req.headers.get('x-stainless-runtime-version') || null;
  const sdkOs = req.headers.get('x-stainless-os') || null;
  const sdkArch = req.headers.get('x-stainless-arch') || null;

  // SDK 메타 4종을 한 JSON으로 정규화 (4개의 별도 컬럼보다 효율적, 공통적으로 함께 활용)
  const clientMeta = (sdkPackageVersion || sdkRuntime || sdkOs || sdkArch)
    ? JSON.stringify({
        package_version: sdkPackageVersion,
        runtime: sdkRuntime,
        runtime_version: sdkRuntimeVersion,
        os: sdkOs,
        arch: sdkArch,
      })
    : null;

  return { clientUserAgent, clientApp, anthropicBeta, clientMeta };
}

/**
 * 응답 헤더에서 Anthropic 측 감사 메타 추출.
 *
 * - anthropic_request_id: 응답 헤더의 `request-id` (req_xxx). state.apiRequestId(msg_xxx)와 별개.
 *   양쪽 모두 저장하면 OAuth/billing 추적과 메시지 추적을 분리해서 할 수 있음.
 */
export function extractResponseHeaders(response: Response): AnthropicResponseHeaders {
  return {
    anthropicOrgId: response.headers.get('anthropic-organization-id') || null,
    anthropicRequestId:
      response.headers.get('request-id') || response.headers.get('x-request-id') || null,
    rateLimit: extractRateLimit(response.headers),
  };
}

export interface AnthropicResponseHeaders {
  anthropicOrgId: string | null;
  anthropicRequestId: string | null;
  /** 구독 한도 헤더를 접두 떼고 모은 JSON 문자열. 헤더가 하나도 없으면 null. */
  rateLimit: string | null;
}

const RATE_LIMIT_PREFIX = 'anthropic-ratelimit-unified-';

/**
 * 구독(Pro/Max) 응답의 `anthropic-ratelimit-unified-*` 헤더를 접두를 뗀 이름 → 원문 값 JSON 으로.
 * 해석하지 않고 보관한다 — 새 헤더가 생겨도 저장 코드를 다시 고치지 않는다. 해석은 storage queries/usage-limits.ts.
 * 실제 응답 캡처(2026-12-10): 5h-utilization "0.45"(0~1), 5h-reset "1796926200"(epoch 초), representative-claim 등 13개.
 */
function extractRateLimit(headers: Headers): string | null {
  const picked: Record<string, string> = {};
  headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k.startsWith(RATE_LIMIT_PREFIX)) picked[k.slice(RATE_LIMIT_PREFIX.length)] = value;
  });
  return Object.keys(picked).length > 0 ? JSON.stringify(picked) : null;
}

/**
 * proxy_requests.rate_limit_json 에 넣을 값.
 *   - 한도 헤더가 있으면 그 JSON(429 같은 오류 응답에 실려 와도 저장 — 막힌 상태가 가장 중요한 관측이다).
 *   - `/v1/messages` 2xx 인데 없으면 '{}' — "응답은 받았는데 한도 정보가 없다"(API 키 등). 화면이 '구독 아님' 과
 *     '모름' 을 가를 근거다.
 *   - 그 밖(count_tokens 등 다른 경로, 헤더 없는 오류 응답)은 null — 마지막 관측을 덮지 않는다.
 */
export function rateLimitColumnValue(rateLimit: string | null, path: string, statusCode: number): string | null {
  if (rateLimit) return rateLimit;
  return path === '/v1/messages' && statusCode >= 200 && statusCode < 300 ? '{}' : null;
}
