/**
 * queries/rules-at-start.ts — 대화를 열 때 실린 규칙 파일(CLAUDE.md, rules)과 실린 대화의 수
 *
 * InstructionsLoaded 훅의 session_start 만 센다. 압축 뒤에 다시 실린 것과 파일을 열 때 실린 것은 아니다.
 * 호출: server routes/instructions.ts GET /api/instructions/at-start
 */
import type { Database } from 'bun:sqlite';
import { homedir } from 'node:os';
import { getEventsByTypesInRange } from './event';
import { listRuleRoots } from './hit-rate/events';

export interface RuleAtStart {
  path: string;
  /** 이 파일이 실린 대화의 수. */
  sessions: number;
  /** 기간 안에서 처음 실린 때. */
  since: number;
  /** 요즘 대화 다섯까지, 새것부터. */
  recent: { sessionId: string; at: number }[];
  /** 마지막으로 실린 판의 크기. 실린 뒤에 파일이 바뀌었거나 아직 재지 않았으면 null. */
  bytes: number | null;
}

const MAX_EVENTS = 100_000;
const RECENT = 5;
/** 규칙 파일이 제자리에 있는 점 폴더. 이것을 떼고도 점 폴더가 남으면 작업 복사본이다. */
const RULE_HOME = /(^|\/)\.claude(\/rules(\/[^/.][^/]*)*)?\/[^/]+$/;

/** 그 경로가 작업 복사본의 규칙 파일인가. */
export function copyTest(db: Database): (path: string) => boolean {
  const home = homedir();
  // 홈이 뿌리로 등록되면 점 폴더에 둔 프로젝트가 모두 복사본이 된다.
  const roots = listRuleRoots(db).map((r) => `${r.root}/`).filter((r) => !`${home}/`.startsWith(r));
  return (path) => roots.some((r) => path.startsWith(r) && /(^|\/)\./.test(path.slice(r.length).replace(RULE_HOME, '')));
}

/** from 뒤에 대화에 실린 규칙 글. 하위 폴더의 CLAUDE.md 와 @ 로 불러온 글처럼 뿌리만 보아서는 모르는 것도 있다. */
export function listLoadedRulePaths(db: Database, from: number): string[] {
  const rows = db.query("SELECT DISTINCT file_path FROM doc_loads WHERE source = 'instructions' AND loaded_at >= ?").all(from) as Array<{ file_path: string }>;
  const isCopy = copyTest(db);
  return rows.map((r) => r.file_path).filter((path) => !isCopy(path));
}

/** 많이 실린 것부터. */
export function getRulesAtStart(db: Database, range: { from: number; to: number }): RuleAtStart[] {
  const files = new Map<string, Map<string, number>>();
  const events = getEventsByTypesInRange(db, { eventTypes: ['InstructionsLoaded'], fromTs: range.from, toTs: range.to, limit: MAX_EVENTS });
  for (const e of events) {
    let p: { file_path?: unknown; load_reason?: unknown };
    try { p = JSON.parse(e.payload); } catch { continue; }
    if (p.load_reason !== 'session_start' || typeof p.file_path !== 'string') continue;
    const file = files.get(p.file_path);
    if (file) file.set(e.session_id, Math.min(file.get(e.session_id) ?? Infinity, e.timestamp));
    else files.set(p.file_path, new Map([[e.session_id, e.timestamp]]));
  }
  // MAX 와 함께 고른 bytes 는 가장 늦은 줄의 것이다(sqlite).
  const sizes = new Map((db.query(`SELECT file_path, bytes, MAX(loaded_at) FROM doc_loads
    WHERE source = 'instructions' AND bytes IS NOT NULL AND loaded_at >= ? AND loaded_at <= ? GROUP BY file_path`).all(range.from, range.to) as { file_path: string; bytes: number }[]).map((r) => [r.file_path, r.bytes]));
  const isCopy = copyTest(db);
  return [...files].filter(([path]) => !isCopy(path))
    .map(([path, file]) => {
      const opened = [...file].map(([sessionId, at]) => ({ sessionId, at })).sort((a, b) => b.at - a.at);
      return { path, sessions: opened.length, since: opened.at(-1)!.at, recent: opened.slice(0, RECENT), bytes: sizes.get(path) ?? null };
    })
    .sort((a, b) => b.sessions - a.sessions || (a.path < b.path ? -1 : 1));
}
