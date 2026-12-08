/**
 * test-support/status-fixture.ts — GET /api/status 가짜 응답 (테스트 전용)
 *
 * 책임: 상태 API 계약(claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md, 2026-12-09 확정)의
 *   JSON 예시를 그대로 옮긴 픽스처. 서버 구현 전에도 D1 한 줄·C1 설정 한 장을 같은 데이터로 테스트한다.
 * 의존성: 없음(순수 데이터).
 * 호출 흐름: 테스트 → statusEnvelope()/STATUS_FIXTURE → fetch 목 응답 또는 parseStatus 입력.
 */

/**
 * 계약 예시의 data 부분(overall warn — version 업데이트 있음, proxy 미경유 세션 3개).
 * today 는 메인 결정(2026-12-09 — D1 '오늘 세션 N개' 를 상태 API 가 같이 준다)으로 더한 선택 필드.
 */
export const STATUS_FIXTURE = {
  overall: 'warn',
  checkedAt: 1765262400000,
  today: { sessions: 6 },
  items: [
    {
      id: 'version', level: 'warn', reason: 'update-available', fix: 'settings#version',
      detail: {
        runningVersion: '4.14.0', latestTag: 'v4.14.1', checkStatus: 'ok',
        lastCheckedAt: 1765262100000, restartRequired: false, updateChannel: 'brew',
      },
    },
    {
      id: 'hooks', level: 'ok', reason: 'receiving', fix: 'settings#hooks',
      detail: { lastEventAt: 1765262390000, registered: 27, profileEventCount: 27, missingProfileEvents: [], missingFiles: [] },
    },
    {
      id: 'proxy', level: 'warn', reason: 'bypassed', fix: 'settings#proxy',
      detail: { lastRequestAt: 1765262380000, bypassedSessions: 3, windowSeconds: 86400, shell: 'zsh' },
    },
    {
      id: 'disk', level: 'ok', reason: 'enough', fix: null,
      detail: { freeBytes: 51234567890, warnBytes: 1073741824, criticalBytes: 209715200 },
    },
    {
      id: 'config', level: 'ok', reason: 'valid', fix: 'settings#config',
      detail: { path: '~/.spyglass/config/application.yml', error: null },
    },
  ],
} as const;

/** { success, data } 봉투째 — fetch 목 응답 본문용. overrides 로 data 일부를 바꾼다. */
export function statusEnvelope(overrides: Record<string, unknown> = {}): { success: true; data: Record<string, unknown> } {
  return { success: true, data: { ...structuredClone(STATUS_FIXTURE) as unknown as Record<string, unknown>, ...overrides } };
}
