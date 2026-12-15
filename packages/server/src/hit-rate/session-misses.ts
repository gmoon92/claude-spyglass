/**
 * hit-rate/session-misses.ts — 세션 하나의 턴별 규칙 놓침 (5.2 턴별 놓침, 시안 S20)
 *
 * 왜 있나: 세션 흐름을 보던 개발자가 「여기서 push 스킬이 불렸어야 했다」 를 그 턴에서 본다. 문서 화면에 가지 않아도 근거 턴이 보인다.
 *
 * 원천 두 곳 — 판정은 judge.ts 한 곳이고 여기서 다시 판정 규칙을 만들지 않는다.
 *   1) 턴 요약(turn_hit_summary, Migration 080)의 'manual' 판정 — 턴 시각 ≤ snapshot_to 인 턴.
 *   2) 실시간 판정(service computeTurnHits, 세션 하나로 좁힘) — 턴 시각 > snapshot_to 인 턴.
 *   왜 둘인가: 턴 요약은 원본 정리 직전(하루 한 번)에 찍혀 오늘 세션이 비어 보인다. S20 의 주 사용자가 가장 자주 여는 세션이 오늘 세션이다.
 *   경계는 snapshot_to 하나로 가른다 — 한 턴은 한 원천에서만 온다(두 번 세지도 빠지지도 않게, session-misses-route.test.ts).
 *   실시간 판정은 세션 처음부터 본다 — 「지침 적용 중」(앞서 부른 뒤 압축 전) 판정에 앞 턴 호출이 필요하다.
 *
 * 세는 기준은 문서 건강 히트율의 rule_miss(docs-health/overview.ts docRate · hit-rate/doc-cases.ts autoInvocable)와 같다.
 *   빼는 것 — 넓은 규칙(K9, 서명이 모두 한 단어: 사람 판정으로만 센다) · 자동 호출 대상 아님(명령, disable-model-invocation).
 *   그래서 세션별 놓침을 모두 더하면 문서 건강 사례의 rule_miss 와 같은 수가 된다.
 *
 * judged_to: 이 시각까지의 턴은 판정됐다. 실시간 판정이 돌면 그 시각(now), 실패하면 snapshot_to(그 뒤 턴은 판정 전).
 *   한 번도 찍지 않았고 실시간 판정도 실패했으면 null. 화면은 judged_to 뒤 턴에 아무것도 그리지 않는다(기획 D8 — 가짜 0 금지).
 *
 * 호출: routes/session-misses.ts (GET /api/sessions/:id/misses) → getSessionMisses(5초 메모) → buildSessionMisses.
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, listManualOnlyDocNames, listSessionTurnMisses, logVerbose } from '@spyglass/storage';
import { TURN_SNAPSHOT_TO_KEY } from '../docs-health/turn-snapshot';
import { isBroadRule, type HitRule } from './rules';
import { collectRules, computeTurnHits } from './service';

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
  /** 이 시각(ms)까지의 턴만 판정됐다. null = 판정한 적이 없다. */
  judged_to: number | null;
  /** 놓침이 하나 이상 있는 턴만, 턴 시각 순. */
  turns: SessionMissTurn[];
}

interface MissRow {
  turn_id: string;
  turn_at: number;
  doc: string;
  kind: string;
  excerpt: string | null;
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

/** 요약이 덮지 않은 턴(turn_at > after)의 놓침을 세션 하나만 판정해 얻는다. 실패하면 null. */
function liveMisses(db: Database, sessionId: string, after: number, now: number, judge: typeof computeTurnHits): MissRow[] | null {
  try {
    return judge(db, { from: 0, to: now, session: sessionId }, now)
      .filter((t) => t.verdict === 'manual' && t.doc !== '' && t.turn_at > after)
      .map(({ turn_id, turn_at, doc, kind, excerpt }) => ({ turn_id, turn_at, doc, kind, excerpt }));
  } catch (err) {
    logVerbose(`[session-misses] live judge failed for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** 결과 메모 수명 — 세션 화면은 같은 세션을 짧은 간격으로 다시 읽는다(큰 세션 실시간 판정 250~340ms, 5.2 운영 사본 실측). */
export const SESSION_MISSES_MEMO_MS = 5_000;
/** 메모 상한 — 오래된 것부터 버린다(세션 화면은 한 번에 몇 개만 연다). */
const MEMO_MAX = 64;
const memo = new Map<string, { at: number; data: SessionMissesData }>();

function snapshotToOf(db: Database): number | null {
  const v = Number(getMetadata(db, TURN_SNAPSHOT_TO_KEY) ?? NaN);
  return Number.isFinite(v) ? v : null;
}

/**
 * 라우트용 — buildSessionMisses 결과를 5초 메모한다. 키 = 세션 + snapshot_to(턴 요약을 새로 찍으면 바로 새로 계산).
 * 실시간 판정이 실패한 결과(judged_to = snapshot_to)는 메모하지 않는다 — 다음 요청이 다시 판정한다.
 * 5초 안에 생긴 새 턴은 다음 메모부터 보인다(팀장 결정 2026-12-16: 같은 세션 5초).
 */
export function getSessionMisses(db: Database, sessionId: string, now: number = Date.now()): SessionMissesData {
  const covered = snapshotToOf(db);
  const key = `${sessionId}\u0000${covered ?? ''}`;
  const hit = memo.get(key);
  if (hit && now - hit.at < SESSION_MISSES_MEMO_MS) return hit.data;
  const data = buildSessionMisses(db, sessionId, { now });
  if (data.judged_to === now) {
    memo.delete(key);
    memo.set(key, { at: now, data });
    for (const k of memo.keys()) {
      if (memo.size <= MEMO_MAX) break;
      memo.delete(k);
    }
  }
  return data;
}

/** 메모를 비운다 — 테스트, 그리고 같은 프로세스에서 판정 입력을 바꾼 뒤 바로 다시 읽어야 할 때. */
export function clearSessionMissesMemo(): void {
  memo.clear();
}

export function buildSessionMisses(
  db: Database,
  sessionId: string,
  deps: { now?: number; judge?: typeof computeTurnHits } = {},
): SessionMissesData {
  const now = deps.now ?? Date.now();
  const covered = snapshotToOf(db);
  const fromSummary = listSessionTurnMisses(db, sessionId).filter((r) => covered !== null && r.turn_at <= covered);
  const live = liveMisses(db, sessionId, covered ?? -Infinity, now, deps.judge ?? computeTurnHits);
  const rows = [...fromSummary, ...(live ?? [])].sort((a, b) => a.turn_at - b.turn_at || (a.turn_id < b.turn_id ? -1 : a.turn_id > b.turn_id ? 1 : 0) || (a.doc < b.doc ? -1 : 1));

  const turns: SessionMissTurn[] = [];
  if (rows.length > 0) {
    // 규칙 파일은 놓침 행이 있을 때만 읽는다 — 대부분의 세션은 놓침이 없다.
    const broad = broadDocKeys(collectRules(db));
    const manualOnly = listManualOnlyDocNames(db);
    for (const r of rows) {
      if (r.kind === 'command' || manualOnly.has(r.doc) || broad.has(`${r.kind}\u0000${r.doc}`)) continue;
      const last = turns.at(-1);
      const miss = { doc: r.doc, kind: r.kind, excerpt: r.excerpt };
      if (last && last.turn_id === r.turn_id) last.misses.push(miss);
      else turns.push({ turn_id: r.turn_id, turn_at: r.turn_at, misses: [miss] });
    }
  }
  return { session_id: sessionId, judged_to: live !== null ? now : covered, turns };
}
