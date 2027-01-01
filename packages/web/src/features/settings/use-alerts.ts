/**
 * features/settings/use-alerts.ts — 최근 알림과 그만 보는 종류(GET /api/alerts, POST /api/alerts/mute)
 *
 * 호출 흐름: SettingsScreen → useAlerts() → settings-words.
 */
import { useScreenEffect } from '../../lib/screen-visible';
import { readView, useKept, viewKey } from '../../stores/view-store';
import type { AlertItem, AlertKind } from '../alerts/alert-text';

const VIEW = viewKey('settings-alerts');

export interface AlertList { alerts: AlertItem[]; muted: AlertKind[] }

async function request(path: string, init?: RequestInit): Promise<AlertList> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()) as { data: AlertList }).data;
}

/** 목록은 읽기 전에 undefined, 읽지 못하면 null. 바꾸기는 그만 볼 종류를 통째로 주고, 되면 true. */
export function useAlerts(): [list: AlertList | null | undefined, mute: (kinds: readonly AlertKind[]) => Promise<boolean>, retry: () => void] {
  const [list, put] = useKept<AlertList>(VIEW);
  const read = (): void => { request('/api/alerts').then(put, () => put(null)); };
  useScreenEffect(read, []);

  const mute = async (kinds: readonly AlertKind[]): Promise<boolean> => {
    // 되돌리기는 누르기 전의 화면에서 만든 함수라 그때의 목록이 아니라 지금 목록과 견준다.
    const muted = (readView(VIEW)?.value as AlertList | undefined)?.muted;
    if (!muted) return false;
    const changed = [...kinds.filter((k) => !muted.includes(k)), ...muted.filter((k) => !kinds.includes(k))];
    try {
      for (const kind of changed) {
        put(await request('/api/alerts/mute', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, muted: kinds.includes(kind) }),
        }));
      }
      return true;
    } catch {
      read();
      return false;
    }
  };
  return [list, mute, read];
}
