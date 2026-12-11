/**
 * stop-guard.ts — `spyglass stop` 전에 프록시를 쓰는 활성 Claude 세션을 확인한다(ux-clarity B4).
 *
 * 책임:
 *   서버를 끄면 그 서버를 ANTHROPIC_BASE_URL 로 쓰는 세션의 API 호출이 실패한다. 데스크톱 업데이트(quit-guard.js)·
 *   웹 업데이트(routes/version.ts activeSessionsGate)와 같은 기준으로 CLI 도 끄기 전에 묻는다.
 *   (데스크톱 앱 종료는 서버를 끄지 않으므로 묻지 않는다 — 앱은 보기 전용, packages/desktop/src/main/server-process.js)
 *   - 세션 수는 떠 있는 서버의 GET /api/proxy/active-sessions 로 읽는다(판정 규칙은 storage 단일 출처).
 *   - 수를 모르면(서버 무응답) 묻지 않는다 — 고장 난 서버를 끄는 길을 막지 않는다.
 *   - 터미널이 아니면 물을 수 없으므로 끄지 않고 --force 를 안내한다.
 *
 * 의존성: 없음(fetch·질문 함수는 호출자가 넘긴다 — 테스트 가능).
 * 호출 흐름: daemon.ts commandStop → fetchActiveProxySessionCount → decideStop → (SIGTERM | 취소 | 거절)
 */

/** 세션 수 조회 제한 — 서버가 멈춰 있어도 stop 이 오래 걸리지 않게. */
const COUNT_TIMEOUT_MS = 1000;

export type StopDecision = 'stop' | 'cancel' | 'refuse';

/** 떠 있는 서버에 활성 프록시 세션 수를 묻는다. 실패하면 null(모름). */
export async function fetchActiveProxySessionCount(
  origin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  try {
    const res = await fetchImpl(`${origin}/api/proxy/active-sessions`, { signal: AbortSignal.timeout(COUNT_TIMEOUT_MS) });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { count?: unknown } };
    return typeof json?.data?.count === 'number' ? json.data.count : null;
  } catch {
    return null;
  }
}

/**
 * 끌지 정한다.
 * @param s.count 활성 세션 수(null = 모름) @param s.force --force @param s.isTTY 표준 입력이 터미널인가
 * @param s.ask   질문을 보이고 답을 받는 함수(터미널일 때만 부른다)
 */
export async function decideStop(s: {
  count: number | null;
  force: boolean;
  isTTY: boolean;
  ask: () => Promise<string>;
}): Promise<StopDecision> {
  if (s.force || s.count === null || s.count === 0) return 'stop';
  if (!s.isTTY) return 'refuse';
  const answer = (await s.ask()).trim().toLowerCase();
  return answer === 'y' || answer === 'yes' ? 'stop' : 'cancel';
}
