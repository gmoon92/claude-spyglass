/** features/docs/again/again-api.ts — 「또」에 쓰는 일. 모양은 types/again.ts. 실패는 false 로 준다. */
import type { AgainRow } from '@spyglass/types';
import { bringBack, putAway } from '../../now/now-api';

const TIMEOUT_MS = 10_000;

async function sent(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<boolean> {
  try {
    const res = await fetch(path, {
      method, signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return res.ok;
  } catch { return false; }
}

/** 복사한 것을 적어 둔다. 부탁할 글이면 line 이 null 이다. */
export const noteCopied = (id: string, line: string | null): Promise<boolean> => sent('/api/again/copied', 'POST', { id, line });
export const putDoor = (id: string, doc: string, day: string): Promise<boolean> => sent('/api/again/door', 'POST', { id, doc, day });
export const undoDoor = (id: string): Promise<boolean> => sent(`/api/again/door?${new URLSearchParams({ id })}`, 'DELETE');
export const notDoc = (id: string, doc: string): Promise<boolean> => sent('/api/again/not-doc', 'POST', { id, doc });
/** 복사한 것이 문서에 들어갔는지 지금 본다. 바뀌면 실시간 연결로 온다. */
export const lookNow = (): Promise<boolean> => sent('/api/again/look', 'POST');

const awayKind = (row: AgainRow): 'wall' | 'repeat' => (row.kind === 'stuck' ? 'wall' : 'repeat');
export const dropAgain = (row: AgainRow): Promise<boolean> => putAway(awayKind(row), row.id, row.last);
export const keepAgain = (row: AgainRow): Promise<boolean> => bringBack(awayKind(row), row.id);
