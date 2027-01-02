/**
 * queries/docs-health.ts — 문서 건강(4.17 HR1·HR7) 저장소 집계.
 *
 * 책임:
 *  - getMetaDocTurnStats: 기간 안에 문서(Skill·Agent)가 불린 서로 다른 턴 수와 사용자 중단 수.
 *    중단은 대기 중(pre_tool) 행도 센다 — 멈춘 호출은 PostToolUse 가 없어 pre_tool 로 남는다(5.1 K12).
 *    카탈로그(listMetaDocsWithUsage)의 "호출" 은 호출 수라, 같은 턴에 세 번 부르면 3 이다 — 문서 건강은 "몇 번의 일" 을 본다.
 *    완료된 호출만 센다(pre_tool 제외 — 카탈로그·stats_meta_usage_hourly 와 같은 규칙).
 *  - getMetaDocLastCalls: 365일 요약(stats_meta_usage_hourly)의 문서별 마지막 호출 시각·호출 수.
 *    원본은 30일 뒤 지워져 "90일 동안 안 불림" 을 원본으로는 알 수 없다.
 *  둘 다 갈라 실행된(forked) 스킬을 더한다(forked-skills.ts).
 *  키는 `${kind}\u0000${name}`(kind = skill | agent | command) — 카탈로그 행의 type·name 과 같다.
 *
 * 의존성: project-alias(projectNameIn).
 * 호출 흐름: server docs-health/overview.ts → GET /api/docs-health(docs·summary·cleanup).
 */
import type { Database } from 'bun:sqlite';
import { forkedCallsSql, listForkedCalls, listForkedProjects } from './forked-skills';
import { projectNameIn } from './project-alias';
import { localDayStart } from './request/token-usage';
import { rawKeptFrom } from './usage/usage-rows';

/** 「문서」의 최근 30일. 오늘을 넣어 센다. */
export const USE_WINDOW_DAYS = 30;

/**
 * 「문서」의 최근 30일이 시작하는 때: 29일 전 0시(이 Mac 의 시간대). 날짜 칸의 첫 칸과 같다.
 * 첫 화면, 상세, 칸, 프로젝트별 비교, 그때의 요청, 앞뒤로 사용된 문서, 거르기, 다듬기가 모두 여기서 얻는다.
 */
export function useWindowStart(now: number): number {
  const first = new Date(localDayStart(now));
  first.setDate(first.getDate() - (USE_WINDOW_DAYS - 1));
  return first.getTime();
}

export interface DocTurnStats {
  turns: number;
  interrupts: number;
}

export interface DocLastCall {
  /** 마지막 호출이 든 시(ms, 시 단위 내림). */
  last_called_at: number;
  calls: number;
}

export interface DocTurnStatsFilter {
  fromTs: number;
  toTs: number;
  /** null 은 프로젝트를 모르는 대화만. */
  project?: string | null;
}

const HOUR_MS = 3_600_000;

export const docKey = (kind: string, name: string): string => `${kind}\u0000${name}`;

export function getMetaDocTurnStats(db: Database, f: DocTurnStatsFilter): Map<string, DocTurnStats> {
  const params: (string | number)[] = [f.fromTs, f.toTs];
  let projectClause = '';
  if (f.project) {
    const m = projectNameIn(db, 'project_name', f.project);
    projectClause = `AND session_id IN (SELECT id FROM sessions WHERE ${m.sql})`;
    params.push(...m.params);
  } else if (f.project === null) projectClause = "AND session_id NOT IN (SELECT id FROM sessions WHERE project_name <> '')";
  // tool_name IN (...) + tool_detail IS NOT NULL 로 부분 인덱스(idx_requests_meta_doc)를 탄다.
  // 중단은 대기 중(pre_tool) 행도 센다 — 멈춘 호출은 PostToolUse 가 없어 pre_tool 로 남는다(5.1 K12, interrupt-source.ts).
  //   불린 턴은 지금처럼 완료된 호출만.
  const forked = forkedCallsSql(db, { ...f, fromTs: Math.max(f.fromTs, rawKeptFrom(db)) });
  const rows = db.query(`
    SELECT CASE tool_name WHEN 'Agent' THEN 'agent' ELSE 'skill' END AS kind,
           tool_detail AS name,
           COUNT(DISTINCT CASE WHEN event_type IS NULL OR event_type != 'pre_tool'
                               THEN session_id || char(0) || COALESCE(turn_id, id) END) AS turns,
           COUNT(DISTINCT CASE WHEN tool_interrupted = 1
                               THEN session_id || char(0) || COALESCE(tool_use_id, id) END) AS interrupts
      FROM (
        SELECT tool_name, tool_detail, event_type, session_id, turn_id, id, tool_interrupted, tool_use_id FROM requests
         WHERE tool_name IN ('Agent', 'Skill') AND tool_detail IS NOT NULL
           AND timestamp >= ? AND timestamp <= ?
           ${projectClause}
        UNION ALL
        SELECT 'Skill', f.name, NULL, f.session_id, f.turn_id, f.tool_use_id, 0, f.tool_use_id ${forked.sql}
      )
     GROUP BY tool_name, tool_detail
    HAVING turns > 0 OR interrupts > 0
  `).all(...params, ...forked.params) as Array<{ kind: string; name: string; turns: number; interrupts: number }>;
  const out = new Map<string, DocTurnStats>();
  for (const r of rows) out.set(docKey(r.kind, r.name), { turns: r.turns, interrupts: r.interrupts ?? 0 });
  return out;
}

/** 기간 안에 이 문서를 부른 대화의 프로젝트. 이름을 모르는 대화는 뺀다. getMetaDocTurnStats 의 turns 에 드는 호출만 본다. */
export function listCallingProjects(db: Database, doc: { kind: string; name: string }, f: Pick<DocTurnStatsFilter, 'fromTs' | 'toTs'>): string[] {
  const rows = db.query(`
    SELECT DISTINCT s.project_name AS project
      FROM requests r JOIN sessions s ON s.id = r.session_id
     WHERE r.tool_name = ? AND r.tool_detail = ? AND r.tool_name IN ('Agent', 'Skill') AND r.tool_detail IS NOT NULL
       AND (r.event_type IS NULL OR r.event_type != 'pre_tool')
       AND r.timestamp >= ? AND r.timestamp <= ? AND s.project_name <> ''
  `).all(doc.kind === 'agent' ? 'Agent' : 'Skill', doc.name, f.fromTs, f.toTs) as Array<{ project: string }>;
  const forked = doc.kind === 'agent' ? [] : listForkedProjects(db, { ...f, fromTs: Math.max(f.fromTs, rawKeptFrom(db)), name: doc.name });
  return [...new Set([...rows.map((r) => r.project), ...forked])].filter((name) => name !== '');
}

export function getMetaDocLastCalls(db: Database): Map<string, DocLastCall> {
  const rows = db.query(`
    SELECT kind, name, MAX(hour_ts) AS last_hour, SUM(calls) AS calls
      FROM stats_meta_usage_hourly
     WHERE calls > 0
     GROUP BY kind, name
  `).all() as Array<{ kind: string; name: string; last_hour: number; calls: number }>;
  const out = new Map<string, DocLastCall>();
  // hour_ts 는 초 단위(073 트리거: timestamp / 1000 / 3600 * 3600) — ms 로 바꿔 준다.
  for (const r of rows) out.set(docKey(r.kind, r.name), { last_called_at: r.last_hour * 1000, calls: r.calls });
  for (const { name, called_at } of listForkedCalls(db)) {
    const key = docKey('skill', name);
    const { last_called_at = 0, calls = 0 } = out.get(key) ?? {};
    out.set(key, { last_called_at: Math.max(last_called_at, Math.floor(called_at / HOUR_MS) * HOUR_MS), calls: calls + 1 });
  }
  return out;
}

/** 지운 이름(docKey) → 같은 파일에 지금 있는 이름. 이름만 바꾼 문서다. */
export function listRenamedDocs(db: Database): Map<string, string> {
  const rows = db.query(`SELECT o.type AS kind, o.name, MIN(n.name) AS now FROM meta_documents o
    JOIN meta_documents n ON n.type = o.type AND n.file_path = o.file_path AND n.source_root IS o.source_root AND n.deleted_at IS NULL AND n.name <> o.name
    WHERE o.deleted_at IS NOT NULL GROUP BY o.type, o.name`).all() as Array<{ kind: string; name: string; now: string }>;
  return new Map(rows.map((r) => [docKey(r.kind, r.name), r.now]));
}
