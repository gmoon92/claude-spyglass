/**
 * 부탁의 방울과 그 목록, 비싼 까닭 — 어느 부탁이 컸나. 응답의 모양은 @spyglass/types picture.ts.
 *
 * 대화 이름과 친 말은 사람 것인지 가리는 규칙이 서버에 있어 여기서 주지 않는다.
 * 호출자: server routes/picture.ts
 */
import type { Database } from 'bun:sqlite';
import type { AskSum, AsksWhole, AskWhy, DayAsk, DayAsks } from '@spyglass/types';
import { USAGE_WEIGHT, usageWeight } from '../domain/usage-weight';
import { projectAliasNumbers } from './alias-numbers';
import { labelsOf, tokensOf } from './picture-day';
import { projectsOf } from './project-alias';
import { inScope, type ProjectScope } from './project-scope';
import { round, withGoneSessions } from './request/token-usage';
import { attachToAsks, type AskUse } from './usage/asks';
import { contextOf, mainCallReader, talkCalls } from './usage/talk-calls';
import { callRows, type UsageRow } from './usage/usage-rows';

const ROWS_MAX = 200;
const DID_MAX = 3;

export type DayAskRow = Omit<DayAsk, 'ask' | 'name'>;
export interface AsksFilter { fromTs: number; toTs: number; scope?: ProjectScope | null; talkId?: string | null; who?: 'mine' | 'workers' | null }

export function getDayAsks(db: Database, { fromTs, toTs, scope = null, talkId = null, who = null }: AsksFilter): Omit<DayAsks, 'rows'> & { rows: DayAskRow[] } {
  const inProject = withGoneSessions(db, scope, fromTs);
  const calls = callRows(db, fromTs, toTs).filter((c) => inScope(inProject, c.sessionId) && (!talkId || c.sessionId === talkId));
  const all = attachToAsks(db, calls, fromTs, toTs);
  const workers = new Set((db.query("SELECT id FROM sessions WHERE hub_role = 'worker'").all() as Array<{ id: string }>).map((s) => s.id));
  const [byWorkers, byMe] = [all.asks.filter((a) => workers.has(a.sessionId)), all.asks.filter((a) => !workers.has(a.sessionId))];
  const sums = { mine: who === 'workers' ? sumOf([]) : sumOf(byMe), workers: who === 'mine' ? sumOf([]) : sumOf(byWorkers) };
  const asks = who === 'mine' ? byMe : who === 'workers' ? byWorkers : all.asks;
  const weight = who ? sums.mine.weight + sums.workers.weight : all.weight;

  const byTalk = !talkId && sumOf(asks.slice(0, ROWS_MAX)).weight < weight / 2;
  const sorted = byTalk ? talksOf(asks) : asks;
  const top = sorted.slice(0, ROWS_MAX);
  const labels = labelsOf(db, [...new Set(top.map((a) => a.sessionId))]);
  const rows = top.map((a): DayAskRow => ({
    requestId: byTalk ? null : a.requestId, sessionId: a.sessionId, turnId: byTalk ? null : a.turnId, at: a.at, weight: round(a.weight, 2), calls: a.calls,
    model: [...a.models].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null, rereadShare: (a.cacheRead * USAGE_WEIGHT.cacheRead) / a.weight,
    worker: workers.has(a.sessionId), project: labels.projects[a.sessionId] ?? null,
    alias_no: labels.alias_no[a.sessionId] ?? null, project_alias_no: labels.project_alias_no[a.sessionId] ?? null,
  }));
  const rounded = (s: AskSum): AskSum => ({ count: s.count, weight: round(s.weight, 2) });
  return {
    by: byTalk ? 'talk' : 'ask', weight: round(weight, 2), mine: rounded(sums.mine), workers: rounded(sums.workers), unattached: who ? 0 : round(all.unattached, 2),
    rows, rest: { count: sorted.length - top.length, weight: round(weight - sumOf(top).weight, 2) },
    whole: who ? null : wholeOf(db, calls),
  };
}

const sumOf = (asks: AskUse[]): AskSum => ({ count: asks.length, weight: asks.reduce((n, a) => n + a.weight, 0) });

/** 목록에서 잘린 것까지 세므로 rows 를 더한 것과 다르다. */
function wholeOf(db: Database, calls: UsageRow[]): AsksWhole {
  const projects = projectsOf(db, [...new Set(calls.flatMap((c) => c.sessionId ?? []))]);
  const numbers = projectAliasNumbers(db);
  const split = (nameOf: (c: UsageRow) => string | null): { name: string | null; weight: number }[] => {
    const sums = new Map<string | null, number>();
    for (const c of calls) sums.set(nameOf(c), (sums.get(nameOf(c)) ?? 0) + usageWeight(c));
    return [...sums].map(([name, weight]) => ({ name, weight: round(weight, 2) })).filter((s) => s.weight > 0).sort((a, b) => b.weight - a.weight);
  };
  return {
    tokens: tokensOf(calls),
    models: split((c) => c.model),
    projects: split((c) => (c.sessionId === null ? null : projects[c.sessionId] ?? null)).map((p) => ({ ...p, alias_no: p.name === null ? null : numbers.get(p.name) ?? null })),
  };
}

/** 부탁을 대화로 묶는다. 많이 쓴 것부터. */
function talksOf(asks: AskUse[]): AskUse[] {
  return [...Map.groupBy(asks, (a) => a.sessionId).values()].map((own): AskUse => {
    const models = new Map<string, number>();
    for (const a of own) for (const [m, w] of a.models) models.set(m, (models.get(m) ?? 0) + w);
    return {
      ...own[0]!, at: Math.min(...own.map((a) => a.at)), models,
      weight: sumOf(own).weight, calls: own.reduce((n, a) => n + a.calls, 0), cacheRead: own.reduce((n, a) => n + a.cacheRead, 0),
    };
  }).sort((a, b) => b.weight - a.weight || b.at - a.at);
}

/** 모르는 부탁이면 null. */
export function getAskWhy(db: Database, requestId: string): AskWhy | null {
  const ask = db.query("SELECT session_id, timestamp AS at FROM requests WHERE id = ? AND type = 'prompt'").get(requestId) as { session_id: string; at: number } | null;
  if (!ask) return null;
  const next = (db.query("SELECT MIN(timestamp) AS at FROM requests WHERE session_id = ? AND type = 'prompt' AND turn_id IS NOT NULL AND timestamp > ?")
    .get(ask.session_id, ask.at) as { at: number | null }).at ?? Number.MAX_SAFE_INTEGER;
  const isMain = mainCallReader(db);
  const first = talkCalls(db, ask.session_id).find((c) => c.ts >= ask.at && c.ts < next && contextOf(c) > 0 && isMain(c));
  const did = db.query(`SELECT tool_name AS tool, COUNT(*) AS count FROM requests
    WHERE session_id = ? AND type = 'tool_call' AND timestamp >= ? AND timestamp < ? AND tool_name IS NOT NULL AND (event_type IS NULL OR event_type = 'tool')
    GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ?`).all(ask.session_id, ask.at, next, DID_MAX) as AskWhy['did'];
  return { start_tokens: first ? contextOf(first) : null, did };
}
