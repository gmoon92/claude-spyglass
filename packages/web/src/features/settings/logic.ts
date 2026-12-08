/**
 * features/settings/logic.ts — 설정 API 응답 판정 순수함수
 *
 * 설정 한 장의 줄 판정은 sheet-logic.ts 가 맡는다(상태 API 기준). 여기에는 설정 API 응답(훅 등록·
 *   설치 결과)을 직접 해석하는 작은 판정만 남는다 — 고치기 결과(fix-actions)와 graph-api 가 쓴다.
 */

import type { HookData, ProxyShell } from './types';

/**
 * 등록된 훅 이벤트 수 N·M — full 프로필 전체 기준(A8).
 *   - N: 등록된 event 수(totalRegistered). 옛 서버면 핵심 셋 등록 수.
 *   - M: full 프로필 event 수(profileEventCount). 프로필을 못 읽었거나 옛 서버면 핵심 셋 수.
 */
export function hookEventCounts(hooks: HookData): { n: number; total: number } {
  return {
    n: hooks.totalRegistered ?? hooks.registeredCount,
    total: hooks.profileEventCount ?? hooks.expectedCount,
  };
}

/**
 * 설치 직후 다시 조회한 hook 상태로 "제대로 다 붙었나" 판정 — 고치기 결과 한 줄의 근거.
 *   ok = 핵심 셋 모두 등록 AND 프로필에서 빠진 event 없음.
 */
export function hookInstallCheck(hooks: HookData): { ok: boolean; n: number; total: number } {
  const { n, total } = hookEventCounts(hooks);
  const ok = hooks.registeredCount === hooks.expectedCount && (hooks.missingProfileEvents ?? []).length === 0;
  return { ok, n, total };
}

/** snippet fetch 용 셸 정규화 — 'auto' 는 'zsh' 로. */
export function snippetShell(shell: ProxyShell): string {
  return shell === 'auto' ? 'zsh' : shell;
}

/** install 결과 status 가 성공(설치/이미설치)인지. */
export function isInstallSuccess(status: string): boolean {
  return status === 'installed' || status === 'already-installed';
}
