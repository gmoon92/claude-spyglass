/**
 * status-fixture.ts — GET /api/status 계약 예시(status-api-contract.md 응답 절) 그대로의 가짜 데이터
 *
 * 서버 구현 전까지 설정 한 장 화면·로직 테스트의 입력. withItem 으로 한 항목만 바꿔 쓴다.
 */
import type { StatusData, StatusItem } from '../status-api';

export const STATUS_EXAMPLE: StatusData = {
  overall: 'warn',
  checkedAt: 1765262400000,
  items: [
    { id: 'version', level: 'warn', reason: 'update-available', fix: 'settings#version',
      detail: { runningVersion: '4.14.0', latestTag: 'v4.14.1', checkStatus: 'ok',
        lastCheckedAt: 1765262100000, restartRequired: false, updateChannel: 'brew' } },
    { id: 'hooks', level: 'ok', reason: 'receiving', fix: 'settings#hooks',
      detail: { lastEventAt: 1765262390000, registered: 27, profileEventCount: 27,
        missingProfileEvents: [], missingFiles: [] } },
    { id: 'proxy', level: 'warn', reason: 'bypassed', fix: 'settings#proxy',
      detail: { lastRequestAt: 1765262380000, bypassedSessions: 3, windowSeconds: 86400, shell: 'zsh' } },
    { id: 'disk', level: 'ok', reason: 'enough', fix: null,
      detail: { freeBytes: 51234567890, warnBytes: 1073741824, criticalBytes: 209715200 } },
    { id: 'config', level: 'ok', reason: 'valid', fix: 'settings#config',
      detail: { path: '~/.spyglass/config/application.yml', error: null } },
  ],
};

/** 같은 id 항목의 level·reason·detail 일부를 바꾼 사본. */
export function withItem(
  id: StatusItem['id'],
  patch: { level?: StatusItem['level']; reason?: string; detail?: Record<string, unknown> },
  base: StatusData = STATUS_EXAMPLE,
): StatusData {
  return {
    ...base,
    items: base.items.map((it) =>
      it.id === id
        ? { ...it, ...('level' in patch ? { level: patch.level } : {}), ...('reason' in patch ? { reason: patch.reason } : {}),
            detail: { ...(it.detail as object), ...(patch.detail ?? {}) } }
        : it,
    ) as StatusData['items'],
  };
}
