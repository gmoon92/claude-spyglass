/**
 * features/update/update-api.ts — 업데이트 확인 창이 부르는 서버 API(얇은 fetch). 화면 판정은 update-model.
 *
 * 책임:
 *  - startUpdate: POST /api/update — 창이 활성 세션 수를 미리 보였으므로 처음부터 확인 값을 붙인다(확인은 한 번, plan 5-1).
 *    성공(202·200)이거나 서버가 update 묶음을 돌려주면(실패 state failed·이미 진행 중·할 일 없음 no_update·앱 판 app_channel)
 *    화면은 서버 값을 따라간다('follow'). 묶음이 없는 옛 서버 실패만 이 화면이 이유를 정한다('failed').
 *  - fetchPrompt / savePrompt: GET·POST /api/update/prompt — 물어본 버전·완료 띠 본 버전(server routes/update-prompt.ts).
 *  - isSlowFirstOpen: GET /api/update/notes — 처음 열 때 오래 걸리는 버전인가.
 *
 * 의존성: 서버 routes/version.ts(POST /api/update), routes/update-prompt.ts. 호출 흐름: use-update-flow → 이 모듈.
 */
import type { UpdateFailReason } from '@spyglass/types';

/** 서버가 활성 세션 확인을 건너뛰게 하는 값(routes/version.ts CONFIRM_ACTIVE_SESSIONS_PARAM). */
const CONFIRM_QUERY = '?confirm-active-sessions=1';

/**
 * follow.accepted: 서버가 받아들였다(202·200) — 다시 시작까지 지켜본다. false 면 서버가 거절하며 update 묶음을 줬다
 * (실패·할 일 없음·앱 판) — 화면은 지켜보지 않고 서버 값만 다시 읽는다.
 */
export type StartUpdateResult = { kind: 'follow'; accepted: boolean } | { kind: 'failed'; reason: UpdateFailReason };

export async function startUpdate(fetchImpl: typeof fetch = fetch): Promise<StartUpdateResult> {
  try {
    const res = await fetchImpl(`/api/update${CONFIRM_QUERY}`, { method: 'POST' });
    const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: { update?: unknown } } | null;
    if (res.ok) return { kind: 'follow', accepted: true };
    if (json?.data && typeof json.data === 'object' && json.data.update) return { kind: 'follow', accepted: false };
    if (json?.error === 'local_changes') return { kind: 'failed', reason: 'local-changes' };
    return { kind: 'failed', reason: 'other' };
  } catch {
    return { kind: 'failed', reason: 'other' };
  }
}

export interface PromptRecord {
  promptedVersion: string | null;
  doneSeenVersion: string | null;
}

/** 기록 읽기 — 실패하면 null(호출처는 자동으로 열지 않고 완료 띠도 보이지 않는다). */
export async function fetchPrompt(fetchImpl: typeof fetch = fetch): Promise<PromptRecord | null> {
  try {
    const res = await fetchImpl('/api/update/prompt');
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: PromptRecord };
    return json.success && json.data ? json.data : null;
  } catch {
    return null;
  }
}

export async function savePrompt(patch: Partial<PromptRecord>, fetchImpl: typeof fetch = fetch): Promise<void> {
  try {
    await fetchImpl('/api/update/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  } catch {
    // 기록 실패 — 다음에 한 번 더 물을 수 있을 뿐이다.
  }
}

/** 배포 글의 숨긴 표시를 서버가 읽어 준다. 못 읽었으면 그 말을 내지 않는다. */
export async function isSlowFirstOpen(tag: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`/api/update/notes?tag=${encodeURIComponent(tag)}`);
    const json = res.ok ? (await res.json()) as { success?: boolean; data?: { slowFirstOpen?: boolean } } : null;
    return json?.success === true && json.data?.slowFirstOpen === true;
  } catch {
    return false;
  }
}
