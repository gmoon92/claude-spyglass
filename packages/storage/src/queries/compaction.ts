/**
 * queries/compaction.ts — 세션 컨텍스트 압축 이력.
 *
 * 책임: 한 세션에서 일어난 압축(/compact·자동 압축)을 시간순으로 모으고, 압축 전후 컨텍스트 토큰을 붙인다.
 *   "언제 압축했고 얼마나 줄었나" 에 답하는 단일 출처다. 화면(컨텍스트 차트 경계 표시)과 허브가 소비한다.
 *
 * 의존성:
 *   - queries/event.ts getEventsByTypesInRange — PreCompact·SessionStart·PostCompact (Hot/Archive 병합, payload 복호)
 *   - queries/usage/talk-calls.ts — 압축 직전·직후의 대화 본체 호출
 *   - queries/usage/context-basis.ts — 비율을 무엇으로 나눌지
 *
 * 호출 흐름: GET /api/sessions/:id/compactions (server routes/session-compactions.ts) → getSessionCompactions.
 *
 * 압축 한 번에 Claude Code 훅은 PreCompact(시작, trigger) → SessionStart(source=compact, 완료) → PostCompact(완료,
 * trigger·요약) 순으로 온다. 훅 등록 상태에 따라 일부만 올 수 있어, 시작이 없으면 완료 이벤트로 한 건을 만든다.
 * 시작만 있고 대화가 이어졌으면 압축되지 않은 것이라(취소, 훅이 막음) 이력에 넣지 않는다.
 *
 * @module queries/compaction
 */

import type { Database } from 'bun:sqlite';
import type { ContextWhy } from '@spyglass/types';
import { getEventsByTypesInRange } from './event';
import type { MainRequest } from './proxy';
import { talkBasis } from './usage/context-basis';
import { contextOf, mainCallReader, talkCalls, type TalkCall } from './usage/talk-calls';

/** 완료 이벤트(SessionStart compact·PostCompact)를 직전 압축에 묶는 최대 간격. 압축 요약 생성 시간보다 넉넉히. */
const COMPLETION_MERGE_MS = 60_000;

/** 한 세션에서 읽는 압축 관련 이벤트 상한. 세션당 압축은 많아야 수십 번이다. */
const EVENT_LIMIT = 2_000;

/** 압축 1건. 토큰은 tokens_input + cache_read + cache_creation (컨텍스트 차트 정의와 같다). */
export interface SessionCompaction {
  /** 압축 시작 시각(ms) — PreCompact. 없으면 완료 시각. */
  at: number;
  /** 압축 완료 시각(ms) — SessionStart(compact) 또는 PostCompact. 아직 진행 중이면 null. */
  completed_at: number | null;
  /** 'auto'(자동 압축) | 'manual'(/compact). 훅 payload 에 없으면 null. */
  trigger: 'auto' | 'manual' | null;
  /** 압축 직전 본체 호출의 컨텍스트 토큰. 앞 압축이 끝난 뒤의 것만 본다. 없으면 null. */
  pre_tokens: number | null;
  pre_at: number | null;
  /** 압축 뒤 첫 본체 호출의 컨텍스트 토큰. 다음 압축이 시작되기 전의 것만 본다. 없으면 null. */
  post_tokens: number | null;
  post_at: number | null;
  /** 앞뒤의 비율을 무엇으로 나눌지 — 압축 전 요청의 것(없으면 압축 후 요청). 둘 다 없으면 null. */
  window_max: number | null;
  window_why: ContextWhy | null;
}

function triggerOf(payload: unknown): 'auto' | 'manual' | null {
  let p: unknown = payload;
  if (typeof p === 'string') {
    try { p = JSON.parse(p); } catch { return null; }
  }
  const t = (p as { trigger?: unknown } | null)?.trigger;
  return t === 'auto' || t === 'manual' ? t : null;
}

/**
 * 세션의 압축 이력(시간순).
 *
 * @returns 압축이 없으면 빈 배열
 */
export function getSessionCompactions(db: Database, sessionId: string): SessionCompaction[] {
  const events = getEventsByTypesInRange(db, {
    eventTypes: ['PreCompact', 'SessionStart', 'PostCompact'],
    sessionId,
    rareInSession: true,
    limit: EVENT_LIMIT,
  })
    .filter((e) => e.event_type !== 'SessionStart' || e.source === 'compact')
    .sort((a, b) => a.timestamp - b.timestamp);

  const list: Array<Pick<SessionCompaction, 'at' | 'completed_at' | 'trigger'>> = [];
  for (const e of events) {
    const trigger = triggerOf(e.payload);
    if (e.event_type === 'PreCompact') {
      list.push({ at: e.timestamp, completed_at: null, trigger });
      continue;
    }
    // 완료 이벤트: 진행 중이거나 방금 완료된 압축에 묶고, 아니면 시작 이벤트 없이 온 압축으로 새로 만든다.
    const last = list[list.length - 1];
    const lastEnd = last ? (last.completed_at ?? last.at) : null;
    if (last && (last.completed_at === null || e.timestamp - (lastEnd as number) <= COMPLETION_MERGE_MS)) {
      if (last.completed_at === null) last.completed_at = e.timestamp;
      if (last.trigger === null) last.trigger = trigger;
    } else {
      list.push({ at: e.timestamp, completed_at: e.timestamp, trigger });
    }
  }

  if (list.length === 0) return [];

  const calls = talkCalls(db, sessionId);
  const main = mainCallReader(db);
  const basis = talkBasis(db, sessionId);
  /** [after, before] 를 뺀 사이의 본체 호출 가운데 앞 끝(first)이나 뒤 끝의 것. */
  const pick = (after: number, before: number, first: boolean): Measured | null => {
    const step = first ? 1 : -1;
    for (let k = first ? firstAfter(calls, after) : firstAfter(calls, before - 1) - 1; k >= 0 && k < calls.length; k += step) {
      const call = calls[k]!;
      if (first ? call.ts >= before : call.ts <= after) return null;
      const request = main(call);
      if (request) return { call, request };
    }
    return null;
  };
  const shown = list.filter((c, i) => c.completed_at !== null || (i === list.length - 1 && pick(c.at, Infinity, true) === null));
  return shown.map((c, i) => {
    const pre = pick(shown[i - 1]?.completed_at ?? -Infinity, c.at, false);
    const post = c.completed_at === null ? null : pick(c.completed_at, shown[i + 1]?.at ?? Infinity, true);
    const measured = pre ?? post;
    const full = measured && basis.of({ at: measured.call.ts, model: measured.call.model, ...measured.request, tokens: contextOf(measured.call) });
    return {
      ...c,
      pre_tokens: pre ? contextOf(pre.call) : null,
      pre_at: pre?.call.ts ?? null,
      post_tokens: post ? contextOf(post.call) : null,
      post_at: post?.call.ts ?? null,
      window_max: full?.max ?? null,
      window_why: full?.why ?? null,
    };
  });
}

interface Measured { call: TalkCall; request: MainRequest }

/** ts 뒤의 첫 호출의 자리. */
function firstAfter(calls: TalkCall[], ts: number): number {
  let lo = 0;
  let hi = calls.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (calls[mid]!.ts <= ts) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
