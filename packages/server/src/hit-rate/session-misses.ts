/**
 * hit-rate/session-misses.ts — 세션 하나의 턴별 규칙 놓침 (5.2 턴별 놓침, 시안 S20)
 *
 * 왜 있나: 세션 흐름을 보던 개발자가 「여기서 push 스킬이 불렸어야 했다」 를 그 턴에서 본다. 문서 화면에 가지 않아도 근거 턴이 보인다.
 *
 * 원천: 턴 요약(turn_hit_summary, Migration 080)의 'manual' 판정 — 판정은 judge.ts 한 곳이고 여기서 다시 판정하지 않는다.
 * 세는 기준은 문서 건강 히트율의 rule_miss(docs-health/overview.ts docRate · hit-rate/doc-cases.ts autoInvocable)와 같다.
 *   빼는 것 — 넓은 규칙(K9, 서명이 모두 한 단어: 사람 판정으로만 센다) · 자동 호출 대상 아님(명령, disable-model-invocation).
 *   그래서 세션별 놓침을 모두 더하면 문서 건강 사례의 rule_miss 와 같은 수가 된다(session-misses-route.test.ts).
 *
 * judged_to: 턴 요약은 원본 정리 직전(하루 한 번)에 찍힌다. 이 시각 뒤의 턴은 아직 판정 전이라 「놓침 없음」 이 아니다.
 *   화면은 judged_to 뒤 턴에 아무것도 그리지 않는다(기획 home-session-review D8 — 가짜 0 금지). 한 번도 찍지 않았으면 null.
 *
 * 호출: routes/session-misses.ts (GET /api/sessions/:id/misses).
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, listManualOnlyDocNames, listSessionTurnMisses } from '@spyglass/storage';
import { TURN_SNAPSHOT_TO_KEY } from '../docs-health/turn-snapshot';
import { isBroadRule, type HitRule } from './rules';
import { collectRules } from './service';

export interface SessionMiss {
  doc: string;
  kind: string;
  /** 규칙에 맞은 명령 조각(최대 120자, 원문 재저장 아님). 가리기 대상. */
  excerpt: string | null;
}

export interface SessionMissTurn {
  turn_id: string;
  turn_at: number;
  misses: SessionMiss[];
}

export interface SessionMissesData {
  session_id: string;
  /** 이 시각(ms)까지의 턴만 판정됐다. null = 아직 한 번도 판정을 찍지 않았다. */
  judged_to: number | null;
  /** 놓침이 하나 이상 있는 턴만, 턴 시각 순. */
  turns: SessionMissTurn[];
}

/** 놓침으로 세지 않는 문서(kind\0doc) — 넓은 규칙. 문서 건강 사례처럼 kind·이름이 같은 첫 규칙을 본다. */
function broadDocKeys(rules: ReadonlyArray<HitRule>): Set<string> {
  const first = new Map<string, HitRule>();
  for (const r of rules) {
    const key = `${r.kind}\u0000${r.doc}`;
    if (!first.has(key)) first.set(key, r);
  }
  return new Set([...first].filter(([, r]) => isBroadRule(r.signatures)).map(([key]) => key));
}

export function buildSessionMisses(
  db: Database,
  sessionId: string,
  deps: { rules?: () => ReadonlyArray<HitRule> } = {},
): SessionMissesData {
  const judgedTo = Number(getMetadata(db, TURN_SNAPSHOT_TO_KEY) ?? NaN);
  const rows = listSessionTurnMisses(db, sessionId);
  const turns: SessionMissTurn[] = [];
  if (rows.length > 0) {
    // 규칙 파일은 놓침 행이 있을 때만 읽는다 — 대부분의 세션은 놓침이 없다.
    const broad = broadDocKeys((deps.rules ?? (() => collectRules(db)))());
    const manualOnly = listManualOnlyDocNames(db);
    for (const r of rows) {
      if (r.kind === 'command' || manualOnly.has(r.doc) || broad.has(`${r.kind}\u0000${r.doc}`)) continue;
      const last = turns.at(-1);
      const miss = { doc: r.doc, kind: r.kind, excerpt: r.excerpt };
      if (last && last.turn_id === r.turn_id) last.misses.push(miss);
      else turns.push({ turn_id: r.turn_id, turn_at: r.turn_at, misses: [miss] });
    }
  }
  return { session_id: sessionId, judged_to: Number.isFinite(judgedTo) ? judgedTo : null, turns };
}
