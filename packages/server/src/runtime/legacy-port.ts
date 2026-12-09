/**
 * legacy-port — 옛 포트(spyglass.server.legacy-ports, 기본 없음)로 들어온 요청 처리.
 *
 * 책임:
 *   - 브라우저 화면 이동(주소창·북마크·새로고침)은 새 포트의 같은 경로로 **301 영구 이동**시킨다.
 *     브라우저는 301 을 기억하므로, 옛 포트를 닫은 뒤에도 옛 북마크가 새 포트로 바로 간다.
 *   - 그 밖의 요청(Claude 세션의 API 프록시, 훅 수집, 화면의 API 호출)은 그대로 처리한다 —
 *     포트를 바꾸기 전에 띄운 세션은 ANTHROPIC_BASE_URL 로 옛 포트를 계속 쓰기 때문이다.
 *
 * 호출 흐름: lifecycle.startServer → Bun.serve({ port: 옛 포트, fetch: legacyPortFetch(새 포트, handleRequest) })
 */

/** 브라우저의 화면 이동 요청인가 — fetch/XHR·CLI 요청은 아니다. */
export function isBrowserNavigation(req: Request): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const mode = req.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  // Sec-Fetch-* 를 안 보내는 브라우저: HTML 을 원하는 요청만 화면 이동으로 본다.
  return (req.headers.get('accept') ?? '').includes('text/html');
}

/** 옛 포트용 fetch 핸들러 — 화면 이동은 새 포트로 301, 나머지는 handle 에 넘긴다. */
export function legacyPortFetch(
  primaryPort: number,
  handle: (req: Request) => Response | Promise<Response>,
): (req: Request) => Response | Promise<Response> {
  return (req) => {
    if (!isBrowserNavigation(req)) return handle(req);
    const url = new URL(req.url);
    url.port = String(primaryPort);
    return new Response(null, { status: 301, headers: { location: url.toString() } });
  };
}
