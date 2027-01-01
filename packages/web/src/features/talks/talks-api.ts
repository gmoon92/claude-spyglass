/** features/talks/talks-api.ts — 대화 목록, 찾기, 파일의 내력 읽기. 실패는 null 로 준다. */
import type { FileHistoryResponse, FindResponse, FoundOne, Talk, TalksResponse } from '@spyglass/types';
import { noteAnswer, noteBusy, type OnNote } from '../../lib/reread-stale';

const TIMEOUT_MS = 10_000;
/** 지난 기록을 담는 동안 다시 물을 간격. */
const FILLING_MS = 5_000;

export type Read<T> = (signal: AbortSignal, onNote?: OnNote) => Promise<T | null>;

const get = <T>(path: string, query: Record<string, string | number | undefined>, gone: T | null = null): Read<T> => async (signal, onNote) => {
  const given = Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]));
  try {
    const res = await fetch(`${path}?${new URLSearchParams(given).toString()}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (res.status === 404) return gone;
    if (!res.ok) { await noteBusy(res, onNote); return null; }
    const json = (await res.json()) as { success?: boolean; data?: T };
    noteAnswer(json, onNote);
    return json.success && json.data ? json.data : null;
  } catch {
    return null;
  }
};

const whileFilling = <T extends { filling: boolean }>(read: Read<T>): Read<T> => async (signal, onNote) => {
  const data = await read(signal, onNote);
  if (data?.filling) onNote?.({ retryAfterMs: FILLING_MS });
  return data;
};

export const readTalks = (limit: number, before?: string): Read<TalksResponse> => whileFilling(get('/api/talks', { limit, before }));

/** 없는 대화면 talk 이 null 이다. 읽지 못한 것(null)과 다르다. */
export const readTalk = (id: string): Read<{ talk: Talk | null }> => async (signal, onNote) => {
  const data = await get<Pick<TalksResponse, 'rows'>>('/api/talks', { id }, { rows: [] })(signal, onNote);
  return data && { talk: data.rows[0] ?? null };
};

export const readFind = (q: string, limit: number, before?: string): Read<FindResponse> => whileFilling(get('/api/find', { q, limit, before }));
export const readFoundOne = (id: string): Read<FoundOne> => get('/api/find/one', { id });
export const readFileHistory = (path: string): Read<FileHistoryResponse> => whileFilling(get('/api/files/history', { path }));
