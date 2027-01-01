/**
 * features/settings/settings-rows.ts — 「설정」의 줄과 주소, 연결에서 고칠 것 고르기(순수 함수)
 *
 * 호출 흐름: SettingsScreen · settings-words → 여기.
 */
import { findStatusItem, type StatusPayload } from '../../lib/status-api';
import type { DiagnosticBundle } from './install-sources';
import { conditionalLines, hooksLine, proxyLine, serverLine, type SheetLine } from './sheet-logic';

export const SETTINGS_ROWS = ['link', 'disk', 'lang', 'bell', 'mask', 'keys', 'help'] as const;
export type SettingsRowId = (typeof SETTINGS_ROWS)[number];

/** 5.7 까지의 칸 이름. 먼저 깔린 앱과 서버가 보낸다. 나머지 옛 이름은 모두 「연결」이다. */
const OLD_NAMES: Record<string, SettingsRowId> = { storage: 'disk', language: 'lang' };

export const settingsPath = (id: SettingsRowId): string => `/settings#${id}`;

export function rowOfHash(hash: string): SettingsRowId {
  const name = hash.replace(/^#/, '');
  return SETTINGS_ROWS.find((id) => id === name) ?? OLD_NAMES[name] ?? 'link';
}

/** 연결에서 고칠 것. 오류가 먼저다. 새 버전은 고칠 것이 아니고, 디스크는 「저장 공간」이 말한다. */
export function problemsOf(status: StatusPayload | null, bundle: DiagnosticBundle | null): SheetLine[] {
  // 시각은 정상인 줄에만 쓰여 여기서는 필요 없다.
  const time = (): string => '';
  const hooks = findStatusItem(status, 'hooks');
  const proxy = findStatusItem(status, 'proxy');
  const config = findStatusItem(status, 'config');
  const lines = [
    ...(hooks ? [hooksLine(hooks, time)] : []),
    ...(proxy ? [proxyLine(proxy, time)] : []),
    ...(config ? [serverLine(null, config, time, null)] : []),
    // 기록을 받은 적이 있으면 Claude Code 와 curl 은 있다. 서버의 PATH 로는 찾지 못할 때가 있다.
    ...conditionalLines(bundle?.diag ?? null, bundle?.ladybug ?? null, typeof hooks?.detail.lastEventAt === 'number'),
  ];
  return [...lines.filter((x) => x.level === 'error'), ...lines.filter((x) => x.level === 'warn')];
}
