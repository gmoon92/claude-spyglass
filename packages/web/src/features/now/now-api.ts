/** features/now/now-api.ts — /api/now 읽기와 치우기. 실패는 null 이나 false 로 준다. */
import type { NowAwayKind, NowLeft, NowLeftResponse, NowResponse } from '@spyglass/types';
import { noteAnswer, noteBusy, type OnNote } from '../../lib/reread-stale';

const TIMEOUT_MS = 10_000;

async function read<T>(path: string, signal: AbortSignal, onNote?: OnNote): Promise<T | null> {
  try {
    const res = await fetch(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) { await noteBusy(res, onNote); return null; }
    const json = (await res.json()) as { success?: boolean; data?: T };
    noteAnswer(json, onNote);
    return json.success && json.data ? json.data : null;
  } catch {
    return null;
  }
}

export const fetchNow = (signal: AbortSignal, onNote?: OnNote): Promise<NowResponse | null> => read('/api/now', signal, onNote);

export const fetchLeft = async (signal: AbortSignal, onNote?: OnNote): Promise<NowLeft[] | null> =>
  (await read<NowLeftResponse>('/api/now/left', signal, onNote))?.rows ?? null;

const sent = (path: string, init: RequestInit): Promise<boolean> => fetch(path, init).then((r) => r.ok, () => false);

/** at 은 화면이 본 줄의 것이다. 누르는 사이에 온 기록까지 치우지 않는다. */
export const putAway = (kind: NowAwayKind, key: string, at: number): Promise<boolean> =>
  sent('/api/now/away', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, key, at }) });

export const bringBack = (kind: NowAwayKind, key: string): Promise<boolean> =>
  sent(`/api/now/away?${new URLSearchParams({ kind, key }).toString()}`, { method: 'DELETE' });
