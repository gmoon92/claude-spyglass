/** features/talks/talks-api.ts — 대화 목록, 찾기, 대화 하나의 한살이와 차례 읽기. 실패는 null, 기록에 없으면 'gone' 이다. */
import type { FindKind, FindResponse, Talk, TalkAsksResponse, TalkFolds, TalkGroup, TalkMinis, TalkShape, TalkStepBody, TalkSort, TalksResponse, TalkToolTurns, TalkTools, TalkTurn } from '@spyglass/types';
import { noteAnswer, noteBusy, type OnNote } from '../../lib/reread-stale';

const TIMEOUT_MS = 10_000;
/** 지난 기록을 담는 동안 다시 물을 간격. */
const CHANGING_MS = 5_000;

export type Read<T> = (signal: AbortSignal, onNote?: OnNote) => Promise<T | null>;

export const get = <T>(path: string, query: Record<string, string | number | readonly string[] | undefined>, gone: T | null = null): Read<T> => async (signal, onNote) => {
  const given = Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [v].flat().map((one) => [k, String(one)])));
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

export type Gone = 'gone';
export const whileFilling = <T extends { filling: boolean } | Gone>(read: Read<T>): Read<T> => async (signal, onNote) => {
  const data = await read(signal, onNote);
  if (data !== null && data !== 'gone' && data.filling) onNote?.({ retryAfterMs: CHANGING_MS });
  return data;
};

/** project 가 null 이면 모든 프로젝트다. */
export const readTalks = (group: TalkGroup, sort: TalkSort, limit: number, project: string | null, before?: string): Read<TalksResponse> =>
  whileFilling(get('/api/talks', { group, sort, limit, project: project ?? undefined, before }));
export const readFolds = (project: string | null): Read<TalkFolds> => get('/api/talks/folds', { project: project ?? undefined });

/** 없는 대화면 talk 이 null 이다. 읽지 못한 것(null)과 다르다. */
export const readTalk = (id: string): Read<{ talk: Talk | null }> => async (signal, onNote) => {
  const data = await get<Pick<TalksResponse, 'rows'>>('/api/talks', { id }, { rows: [] })(signal, onNote);
  return data && { talk: data.rows[0] ?? null };
};

export const readFind = (q: string, kind: FindKind, limit: number, project: string | null, before?: string): Read<FindResponse> =>
  whileFilling(get('/api/find', { q, kind, limit, project: project ?? undefined, before }));

export const readShape = (id: string): Read<TalkShape | Gone> => get<TalkShape | Gone>('/api/picture/talk', { id }, 'gone');
export const readMinis = (ids: string): Read<TalkMinis> => get('/api/picture/talk-mini', { ids });
export const readTurn = (id: string, turn: string): Read<TalkTurn | Gone> => get<TalkTurn | Gone>('/api/talks/turn', { id, turn }, 'gone');
export const readStep = (id: string, step: string, at: number): Read<TalkStepBody | Gone> => get<TalkStepBody | Gone>('/api/talks/step', { id, step, at }, 'gone');
export const readTools = (id: string): Read<TalkTools> => get('/api/talks/tools', { id });
/** from 번째부터 to 번째까지의 차례 가운데 이 도구들을 쓴 것. */
export const readToolTurns = (id: string, tools: readonly string[], from: number, to: number): Read<TalkToolTurns> =>
  get('/api/talks/tool-turns', { id, tool: tools, from, to });
export const readAsks = (id: string): Read<TalkAsksResponse> => get('/api/talks/asks', { id });
