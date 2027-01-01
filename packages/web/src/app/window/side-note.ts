/**
 * app/window/side-note.ts — 설정 위에 한 줄을 띄울지 정한다(순수)
 *
 * 연결이나 설정이 잘못됐을 때와 업데이트가 있을 때만 나온다. 여럿이면 급한 것 하나만.
 * 호출 흐름: AppShell → sideNote(…) → SideMenu.
 */
import type { UpdateInfo } from '@spyglass/types';
import type { Condition } from '../../features/topbar/top-status';

export type SideNote =
  | { kind: 'offline' }
  /** todo: 누르면 하는 일. */
  | { kind: 'settings'; label: string; todo: string; path: string }
  | { kind: 'update'; state: 'available' | 'installing' | 'failed' };

export function sideNote({ connected, restarting, conditions, update }: {
  connected: boolean;
  /** 업데이트로 다시 시작하는 중 — 끊긴 것이 정상이라 알리지 않는다. */
  restarting: boolean;
  conditions: readonly Condition[];
  update: UpdateInfo['state'];
}): SideNote | null {
  if (!connected && !restarting) return { kind: 'offline' };
  const broken = conditions.find((c) => c.tone === 'danger');
  if (broken) return { kind: 'settings', label: broken.label, todo: broken.todo, path: broken.path };
  if (update === 'available' || update === 'installing' || update === 'failed') return { kind: 'update', state: update };
  return null;
}
