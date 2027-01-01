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
}

const MAX_EVENTS = 100_000;
/** 규칙 파일이 제자리에 있는 점 폴더. 이것을 떼고도 점 폴더가 남으면 작업 복사본이다. */
const RULE_HOME = /(^|\/)\.claude(\/rules(\/[^/.][^/]*)*)?\/[^/]+$/;

function copyTest(db: Database): (path: string) => boolean {
  const home = homedir();
  // 홈이 뿌리로 등록되면 점 폴더에 둔 프로젝트가 모두 복사본이 된다.
  const roots = listRuleRoots(db).map((r) => `${r.root}/`).filter((r) => !`${home}/`.startsWith(r));
  return (path) => roots.some((r) => path.startsWith(r) && /(^|\/)\./.test(path.slice(r.length).replace(RULE_HOME, '')));
}

/** 많이 실린 것부터. */
export function getRulesAtStart(db: Database, range: { from: number; to: number }): RuleAtStart[] {
  const files = new Map<string, { sessions: Set<string>; since: number }>();
  const events = getEventsByTypesInRange(db, { eventTypes: ['InstructionsLoaded'], fromTs: range.from, toTs: range.to, limit: MAX_EVENTS });
  for (const e of events) {
    let p: { file_path?: unknown; load_reason?: unknown };
    try { p = JSON.parse(e.payload); } catch { continue; }
    if (p.load_reason !== 'session_start' || typeof p.file_path !== 'string') continue;
    const file = files.get(p.file_path);
    if (file) {
      file.sessions.add(e.session_id);
      file.since = Math.min(file.since, e.timestamp);
    } else files.set(p.file_path, { sessions: new Set([e.session_id]), since: e.timestamp });
  }
  const isCopy = copyTest(db);
  return [...files].filter(([path]) => !isCopy(path))
    .map(([path, f]) => ({ path, sessions: f.sessions.size, since: f.since }))
    .sort((a, b) => b.sessions - a.sessions || (a.path < b.path ? -1 : 1));
}
