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
 * 호출: routes/session-misses.ts (GET /api/sessions/:id/misses) → getSessionMissesState(5초 메모·계산 상태)
 *   → 문서 건강 Worker(docs-health/compute-worker.ts) → buildSessionMisses.
 */
import type { Database } from 'bun:sqlite';
import { basename } from 'node:path';
import { getMetadata, getSessionById, listManualOnlyDocNames, listMatchDocs, listSessionTurnMisses, logVerbose, type MatchDocRow } from '@spyglass/storage';
import { TURN_SNAPSHOT_TO_KEY } from '../docs-health/turn-snapshot';
import { createWorkerMemo, type WorkerState } from '../docs-health/worker-memo';
import { makeRealpathOf } from '../routes/meta-docs';
import { isBroadRule, type HitRule } from './rules';
import { collectRules, computeTurnHits } from './service';

export interface SessionMiss {
  doc: string;
  /** 문서 건강 상세(/docs/:id)의 카탈로그 id. 어느 파일인지 못 고르면 null. */
  doc_id: number | null;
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
  /** 읽지 못한 규칙이 있어 놓침이 빠졌거나 넓은 규칙이 섞였을 수 있다 — 상태가 stale 로 나가 화면이 다시 읽는다. */
  rules_unread: boolean;
}

interface MissRow {
  turn_id: string;
  turn_at: number;
  doc: string;
  kind: string;
  excerpt: string | null;
}

/** 놓침으로 세지 않는 문서(kind\0doc) — 넓은 규칙. 문서 건강처럼 그 문서의 규칙이 저장소마다 달라도 모두 넓을 때만이다. */
function broadDocKeys(rules: ReadonlyArray<HitRule>): Set<string> {
  const keyOf = (r: HitRule): string => `${r.kind}\u0000${r.doc}`;
  const narrow = new Set(rules.filter((r) => !isBroadRule(r.signatures)).map(keyOf));
  return new Set(rules.map(keyOf).filter((key) => !narrow.has(key)));
}

/**
 * 놓친 문서를 문서 건강 상세의 id 로 푼다. 링크 복사본은 문서 건강처럼 원본 파일 행이 대표다(routes/meta-docs foldRows).
 * 같은 이름의 파일이 여럿이면 이 세션 프로젝트 것 → 사용자 전역 것 순이고, 그래도 못 고르면 null — 다른 파일의 상세를 열지 않는다.
 */
function docIdResolver(docs: ReadonlyArray<MatchDocRow>, project: string | undefined): (kind: string, name: string) => number | null {
  const realpathOf = makeRealpathOf();
  const isLink = (d: MatchDocRow): number => (d.file_path != null && realpathOf(d.file_path) !== d.file_path ? 1 : 0);
  return (kind, name) => {
    const files = new Map<string, MatchDocRow[]>();
    for (const d of docs) {
      if (d.kind !== kind || d.name !== name) continue;
      const key = d.file_path == null ? `\u0001${d.id}` : realpathOf(d.file_path);
      files.set(key, [...(files.get(key) ?? []), d]);
    }
    const groups = [...files.values()];
    const only = (of: (d: MatchDocRow) => boolean): MatchDocRow[] | null => {
      const found = groups.filter((g) => g.some(of));
      return found.length === 1 ? found[0]! : null;
    };
    const picked = only(() => true)
      ?? only((d) => d.source_root != null && basename(d.source_root) === project)
      ?? only((d) => d.source === 'userSettings');
    return picked ? [...picked].sort((a, b) => isLink(a) - isLink(b) || a.id - b.id)[0]!.id : null;
  };
}

/** 요약이 덮지 않은 턴(turn_at > after)의 놓침을 세션 하나만 판정해 얻는다. 실패하면 null. */
function liveMisses(db: Database, sessionId: string, after: number, now: number, judge: typeof computeTurnHits): { rows: MissRow[]; rules_unread: boolean } | null {
  try {
    const { rows, rules_unread } = judge(db, { from: 0, to: now, session: sessionId }, now);
    return {
      rows: rows
        .filter((t) => t.verdict === 'manual' && t.doc !== '' && t.turn_at > after)
        .map(({ turn_id, turn_at, doc, kind, excerpt }) => ({ turn_id, turn_at, doc, kind, excerpt })),
      rules_unread,
    };
  } catch (err) {
    logVerbose(`[session-misses] live judge failed for ${sessionId}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

const memo = createWorkerMemo<SessionMissesData>('session-misses', (d) => d.rules_unread);

function snapshotToOf(db: Database): number | null {
  const v = Number(getMetadata(db, TURN_SNAPSHOT_TO_KEY) ?? NaN);
  return Number.isFinite(v) ? v : null;
}

/** 라우트용 상태(docs-health/worker-memo). 키 = 세션 + snapshot_to(턴 요약을 새로 찍으면 바로 새로 계산). */
export function getSessionMissesState(db: Database, sessionId: string, now: number = Date.now()): WorkerState<SessionMissesData> {
  return memo.get(`${sessionId}\u0000${snapshotToOf(db) ?? ''}`, (runner) => runner.sessionMisses?.(sessionId, now), now);
}

/** 메모를 비운다 — 테스트, 그리고 같은 프로세스에서 판정 입력을 바꾼 뒤 바로 다시 읽어야 할 때. */
export function clearSessionMissesMemo(): void {
  memo.clear();
}

/** 세션 하나의 놓침을 계산한다 — 운영에서는 문서 건강 Worker(docs-health/compute-worker.ts) 안에서만 돈다. */
export function buildSessionMisses(
  db: Database,
  sessionId: string,
  deps: { now?: number; judge?: typeof computeTurnHits } = {},
): SessionMissesData {
  const now = deps.now ?? Date.now();
  const covered = snapshotToOf(db);
  const fromSummary = listSessionTurnMisses(db, sessionId).filter((r) => covered !== null && r.turn_at <= covered);
  const live = liveMisses(db, sessionId, covered ?? -Infinity, now, deps.judge ?? computeTurnHits);
  const rows = [...fromSummary, ...(live?.rows ?? [])].sort((a, b) => a.turn_at - b.turn_at || (a.turn_id < b.turn_id ? -1 : a.turn_id > b.turn_id ? 1 : 0) || (a.doc < b.doc ? -1 : 1));

  let rulesUnread = live?.rules_unread ?? false;
  const turns: SessionMissTurn[] = [];
  if (rows.length > 0) {
    // 규칙 파일은 놓침 행이 있을 때만 읽는다 — 대부분의 세션은 놓침이 없다.
    const { rules, unread_roots } = collectRules(db);
    if (unread_roots.size > 0) rulesUnread = true;
    const broad = broadDocKeys(rules);
    const manualOnly = listManualOnlyDocNames(db);
    const docIdOf = docIdResolver(listMatchDocs(db), getSessionById(db, sessionId)?.project_name);
    for (const r of rows) {
      if (r.kind === 'command' || manualOnly.has(r.doc) || broad.has(`${r.kind}\u0000${r.doc}`)) continue;
      const last = turns.at(-1);
      const miss = { doc: r.doc, doc_id: docIdOf(r.kind, r.doc), kind: r.kind, excerpt: r.excerpt };
      if (last && last.turn_id === r.turn_id) last.misses.push(miss);
      else turns.push({ turn_id: r.turn_id, turn_at: r.turn_at, misses: [miss] });
    }
  }
  return { session_id: sessionId, judged_to: live !== null ? now : covered, turns, rules_unread: rulesUnread };
}
