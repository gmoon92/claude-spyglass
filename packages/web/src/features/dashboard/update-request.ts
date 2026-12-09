/**
 * features/dashboard/update-request.ts — 업데이트 요청(POST /api/update) 한 번과 그 결과 해석.
 *
 * 책임: 서버 응답을 화면이 고를 결과 4가지로 바꾼다. 화면 상태·문구는 호출처(AppShell)가 정한다.
 *   - restarting      : 설치 성공, 서버가 곧 다시 시작한다.
 *   - active-sessions : 프록시를 쓰는 활성 Claude 세션이 있어 서버가 확인을 요구했다(B4) — 세션 수를 보여 주고
 *                       사용자가 확인하면 confirmActiveSessions=true 로 다시 부른다.
 *   - local-changes   : 저장소에 로컬 변경이 있어 git pull 을 하지 않았다.
 *   - failed          : 그 밖의 실패(네트워크 포함).
 *
 * 의존성: 서버 routes/version.ts(activeSessionsGate·handlePostUpdate) 응답 형태.
 * 호출 흐름: AppShell onConfirmUpdate → requestUpdate → (결과에 따라 모달 상태)
 */

export type UpdateRequestResult =
  | { kind: 'restarting' }
  | { kind: 'active-sessions'; count: number }
  | { kind: 'local-changes' }
  | { kind: 'failed' };

/** 서버가 활성 세션 확인을 건너뛰게 하는 값(routes/version.ts CONFIRM_ACTIVE_SESSIONS_PARAM). */
const CONFIRM_QUERY = '?confirm-active-sessions=1';

export async function requestUpdate(
  confirmActiveSessions: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateRequestResult> {
  try {
    const res = await fetchImpl(`/api/update${confirmActiveSessions ? CONFIRM_QUERY : ''}`, { method: 'POST' });
    const json = (await res.json().catch(() => null)) as
      | { success?: boolean; error?: string; data?: { count?: unknown } }
      | null;
    if (res.ok && json?.success) return { kind: 'restarting' };
    if (json?.error === 'active_proxy_sessions' && typeof json.data?.count === 'number') {
      return { kind: 'active-sessions', count: json.data.count };
    }
    if (json?.error === 'local_changes') return { kind: 'local-changes' };
    return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}
