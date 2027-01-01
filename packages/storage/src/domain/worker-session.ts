import type { Session } from '../schema';

/**
 * 다른 세션이 띄워 돌보는 워커인가 — 허브가 워커로 표시한 세션만이다.
 * 역할 표시가 없으면 Orca 터미널에서 돌아도 워커가 아니다. 사용자가 Orca 탭에서 직접 연 대화에는 표시가 없다.
 */
export function isWorkerSession(session: Pick<Session, 'hub_role'>): boolean {
  return session.hub_role === 'worker';
}
