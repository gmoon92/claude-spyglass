/** features/talk-history/history-api.ts — /api/talks/* 읽기. 읽지 못하면 null 이다. 「없음」은 답 안에 담아 준다. */
import type { TalkAsksResponse, TalkDidResponse, TalkLengthResponse, TalkRawResponse, TalkStepsResponse } from '@spyglass/types';
import { noteAnswer, noteBusy, type OnNote } from '../../lib/reread-stale';

const TIMEOUT_MS = 10_000;

/** ask 가 null 이면 기록에 없는 턴이다. */
export type Steps = TalkStepsResponse | { ask: null };
export type Read<T> = (signal: AbortSignal, onNote?: OnNote) => Promise<T | null>;

const read = <T>(what: string, query: Record<string, string>, missing: T | null = null): Read<T> => async (signal, onNote) => {
  try {
    const res = await fetch(`/api/talks/${what}?${new URLSearchParams(query).toString()}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (res.status === 404) return missing;
    if (!res.ok) { await noteBusy(res, onNote); return null; }
    const json = (await res.json()) as { success?: boolean; data?: T };
    noteAnswer(json, onNote);
    return json.success && json.data ? json.data : null;
  } catch {
    return null;
  }
};

export const readAsks = (id: string): Read<TalkAsksResponse> => read('asks', { id });
export const readDid = (id: string): Read<TalkDidResponse> => read('did', { id });
export const readSteps = (id: string, turn: string): Read<Steps> => read<Steps>('steps', { id, turn }, { ask: null });
export const readLength = (id: string): Read<TalkLengthResponse> => read('length', { id });
export const readRaw = (id: string): Read<TalkRawResponse> => read('raw', { id });
