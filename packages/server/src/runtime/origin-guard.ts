/**
 * origin-guard.ts — 이 서버를 향한 요청인지 검사: Host 검사(DNS rebinding 차단) + 쓰기 요청 출처 검사(CSRF 차단)
 *
 * 책임:
 *   1) Host 검사(모든 요청): Host 헤더가 이 서버 주소(served-endpoints: 루프백·등록된 바인드 주소 + 이 서버 포트)가
 *      아니면 403. 공격자가 자기 도메인을 127.0.0.1 로 돌려(DNS rebinding) 브라우저가 "같은 출처" 로 착각한 채
 *      대화 기록(GET)을 읽거나 POST 하는 것을 막는다 — 이때 Origin 은 공격 도메인이라 CORS 로는 못 막고,
 *      Host 헤더에 공격 도메인이 남는다. Host 가 없는 요청(HTTP/1.0 비브라우저 클라이언트)은 통과.
 *   2) 쓰기 출처 검사: 브라우저가 다른 사이트에서 보낸 쓰기 요청을 라우팅 전에 403 으로 거절한다.
 *   CORS(`@spyglass/types` cors.ts)는 응답을 *읽는 것* 만 막고 요청은 서버에 도달시키므로,
 *   사용자가 연 아무 웹페이지가 `text/plain` 단순 요청(프리플라이트 없음)으로 훅 설치·프록시 제거·
 *   업데이트 실행 같은 POST 를 일으킬 수 있었다. 이 가드가 그 구멍을 막는다.
 *
 * 판정 (허용 origin 판단은 cors.ts::resolveAllowedOrigin 단일 출처를 그대로 쓴다):
 *   - GET·HEAD·OPTIONS                  → 검사 안 함 (읽기·프리플라이트)
 *   - Origin 있음 + 허용 목록 안        → 통과 (웹 화면·vite dev 서버·데스크톱 창 = localhost 계열)
 *   - Origin 있음 + 허용 목록 밖/`null` → 403
 *   - Origin 없음 + Sec-Fetch-Site: cross-site → 403 (Origin 을 빠뜨린 브라우저 요청)
 *   - Origin 없음                        → 통과 (훅 curl·Claude Code 프록시·TUI 같은 비브라우저 호출.
 *                                          브라우저는 POST 에 항상 Origin 을 붙인다)
 *
 * 의존성: @spyglass/types (resolveAllowedOrigin, isServedAddress)
 *
 * 호출 흐름: runtime/dispatch.ts::handleRequest → rejectForeignHost(req) → (프리플라이트) → rejectCrossSiteWrite(req) → 라우팅
 *   옛 포트(legacy-port.ts)도 handleRequest 를 거치므로 같은 검사를 받는다.
 */

import { isServedAddress, resolveAllowedOrigin } from '@spyglass/types';

/** 상태를 바꾸지 않는 메서드 — 출처 검사 대상이 아니다. */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Host 헤더가 이 서버 주소가 아니면 403 응답을, 아니면 null 을 반환한다(메서드 무관).
 * Host 가 없으면 검사하지 않는다 — 브라우저는 늘 Host 를 보내므로 DNS rebinding 경로가 아니다.
 */
export function rejectForeignHost(req: Request): Response | null {
  const host = req.headers.get('host');
  if (host === null || host === '') return null;
  let url: URL;
  try {
    url = new URL(`http://${host}`);
  } catch {
    return forbidden('host not allowed');
  }
  const port = url.port ? Number(url.port) : 80;
  return isServedAddress(url.hostname, port) ? null : forbidden('host not allowed');
}

/**
 * 다른 출처에서 온 쓰기 요청이면 403 응답을, 아니면 null 을 반환한다.
 * 403 응답에는 CORS 허용 헤더를 붙이지 않는다(비허용 출처라 브라우저가 내용도 읽지 못한다).
 */
export function rejectCrossSiteWrite(req: Request): Response | null {
  if (SAFE_METHODS.has(req.method)) return null;

  const origin = req.headers.get('origin');
  if (origin !== null) {
    return resolveAllowedOrigin(origin) ? null : forbidden('cross-origin request blocked');
  }
  return req.headers.get('sec-fetch-site') === 'cross-site' ? forbidden('cross-origin request blocked') : null;
}

function forbidden(error: string): Response {
  return new Response(
    JSON.stringify({ success: false, error }),
    { status: 403, headers: { 'Content-Type': 'application/json' } },
  );
}
