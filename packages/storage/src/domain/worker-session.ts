import type { Session } from '../schema';

/**
 * 다른 세션이 띄워 돌보는 워커인가 — 허브가 워커로 표시했거나, 역할 표시 없이 Orca 터미널에서 돈다.
 * 사용자가 직접 보는 세션(hub_role main)과 허브를 쓰지 않는 사용자의 세션은 워커가 아니다.
 */
export function isWorkerSession(session: Pick<Session, 'hub_role' | 'orca_terminal'>): boolean {
  return session.hub_role ? session.hub_role === 'worker' : Boolean(session.orca_terminal);
}
