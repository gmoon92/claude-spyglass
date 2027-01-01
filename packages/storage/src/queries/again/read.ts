/**
 * 「또」의 목록과 하나 — 날마다 센 표(Migration 101)를 30일 위에 세운다. 응답의 모양은 @spyglass/types again.ts.
 *
 * 목록은 센 표만 읽는다. 원본 기록은 하나를 열 때만 읽는다(one.ts).
 * 까닭을 아는 막힘(explain.ts ONE_CAUSE)은 원문의 묶음이 여럿이어도 한 줄로 합친다. 대화와 날은 겹친 것을 빼고 센다.
 * 호출자: server routes/again.ts, queries/again/one.ts
 */
import type { Database } from 'bun:sqlite';
import { hideAndCut, hideSecrets, type AgainDoor, type AgainResponse, type AgainRow } from '@spyglass/types';
import { getActiveKey } from '../../runtime/encryption';
import { dayBounds, foundSpan, localDay, openText } from '../find';
import { putAwayKeys } from '../now-away';
import { MIN_ASKS, MIN_DAYS } from '../repeats';
import { ONE_CAUSE } from './explain';
import { docName, isDoor, marksOf, type Mark } from './marks';
import { wallLine } from './wall-line';
import { isCountingWalls } from './walls';

export const CELLS = 30;
const WALL_TALKS = 3;
const WALL_DAYS = 3;
/** 기록이 이만큼 쌓이기 전에는 막힘의 날을 따지지 않는다 — 깐 지 이틀 된 사람에게 사흘은 나올 수 없다. */
const SETTLED_DAYS = 7;
/** 금 뒤로 이만큼 안 나와야 멎은 것이다. */
export const QUIET_DAYS = 14;
/** 금 앞의 30일에 이만큼은 나왔어야 멎었다고 한다. 며칠만 나온 것은 고치지 않아도 14일이 빌 때가 흔하다. */
const STOPPED_DAYS = 6;
const NAME_MAX = 300;

interface GroupRow {
  id: number; kind: 'wall' | 'said'; key: string; tool: string | null; explain: string | null;
  text: string | null; text_algo: string | null; first_at: number; last_at: number;
}
interface Count { group: number; day: string; sessionId: string; n: number; ats: string | null }
/** 나온 때. 옛 기록에는 없을 수 있다. */
export const atsOf = ({ ats }: Pick<Count, 'ats'>): number[] => (ats ?? '').split(',').filter(Boolean).map(Number);
/** 화면의 한 줄이 되는 것. */
export interface Unit { id: string; kind: 'wall' | 'said'; explain: string | null; groups: GroupRow[]; counts: Count[] }

/** 30일의 날, 옛것부터. */
const daysUpTo = (now: number): string[] => Array.from({ length: CELLS }, (_, i) => localDay(dayBounds(now, i - CELLS + 1)[0]));
/** 날과 날 사이. 여름 시간이 끼어도 맞게 자정이 아니라 UTC 로 센다. */
export const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export const unitId = (g: Pick<GroupRow, 'key' | 'explain'>): string => (g.explain !== null && ONE_CAUSE.has(g.explain) ? `w.${g.explain}` : g.key);

/** id 를 주면 그것만. */
export function readUnits(db: Database, id?: string): Unit[] {
  const units = new Map<string, Unit>();
  const byGroup = new Map<number, Unit>();
  const groups = db.query(`SELECT id, kind, key, tool, explain, text, text_algo, first_at, last_at FROM again_groups
    WHERE kind = 'said' OR sort = 'wall' ORDER BY id`).all() as GroupRow[];
  for (const g of groups) {
    const own = unitId(g);
    if (id !== undefined && own !== id) continue;
    const unit = units.get(own) ?? { id: own, kind: g.kind, explain: g.explain, groups: [], counts: [] };
    unit.groups.push(g);
    units.set(own, unit);
    byGroup.set(g.id, unit);
  }
  const counts = db.query(`SELECT group_id AS "group", day, session_id AS sessionId, n, ats FROM again_days
    WHERE ?1 IS NULL OR group_id IN (SELECT value FROM json_each(?1)) ORDER BY day`).all(id === undefined ? null : JSON.stringify([...byGroup.keys()])) as Count[];
  for (const c of counts) byGroup.get(c.group)?.counts.push(c);
  return [...units.values()].filter((u) => u.counts.length > 0);
}

/** 나온 대화들이 열린 폴더. 원본이 지워진 대화의 것은 모른다. 없는 번호면 null. */
export function againFolders(db: Database, id: string): string[] | null {
  const [unit] = readUnits(db, id);
  if (!unit) return null;
  const folder = db.query('SELECT cwd FROM claude_events WHERE session_id = ? AND cwd IS NOT NULL ORDER BY timestamp LIMIT 1');
  const cwds = [...new Set(unit.counts.map((c) => c.sessionId))].map((s) => (folder.get(s) as { cwd: string } | null)?.cwd);
  return [...new Set(cwds.filter((c) => c !== undefined))];
}

/** 갈래마다 30일의 번 수, 많은 것부터. 같으면 나중에 나온 것. */
export function kindsOf({ groups, counts }: Unit, from: string): Array<{ group: GroupRow; times: number }> {
  return groups.map((group) => ({ group, times: counts.reduce((n, c) => n + (c.group === group.id && c.day >= from ? c.n : 0), 0) }))
    .sort((a, b) => b.times - a.times || b.group.last_at - a.group.last_at);
}

/** 막힘은 마지막으로 나온 원문에서 고른 줄이다. text 는 묶으려고 숫자와 경로를 지운 글이라 읽어도 무엇인지 모른다. */
export function openName(db: Database, g: GroupRow): string | null {
  const secret = getActiveKey();
  if (g.kind === 'wall') {
    const { sample, sample_algo } = db.query('SELECT sample, sample_algo FROM again_groups WHERE id = ?').get(g.id) as { sample: string | null; sample_algo: string | null };
    const last = openText(sample, sample_algo, secret);
    const line = last && wallLine(g.tool ?? '', last)?.raw;
    if (line) return hideAndCut(line, NAME_MAX);
  }
  const text = openText(g.text, g.text_algo, secret);
  return text && hideSecrets(text);
}

/**
 * 금 뒤에 나온 횟수. 금이 선 날의 것은 문구가 들어간 시각을 알 때만 그 뒤의 것을 센다.
 * 사람이 날을 골랐거나 확인만 한 금은 그 날의 앞뒤를 가를 수 없다.
 */
function timesAfter(counts: Count[], mark: Mark, doorDay: string): number {
  const exact = mark.how === 'copied' && mark.exact;
  return counts.reduce((sum, c) => {
    if (c.day > doorDay) return sum + c.n;
    return c.day === doorDay && exact ? sum + atsOf(c).filter((at) => at > mark.foundAt!).length : sum;
  }, 0);
}

function talksAfter(db: Database, kind: Unit['kind'], at: number): number {
  const mine = kind === 'said' ? "AND COALESCE(hub_role, '') <> 'worker'" : '';
  return (db.query(`SELECT COUNT(*) AS n FROM sessions WHERE started_at > ? ${mine}`).get(at) as { n: number }).n;
}

export function rowOf(db: Database, unit: Unit, marks: Mark[], now: number): AgainRow {
  const days = daysUpTo(now);
  const first = dayNumber(days[0]!);
  const seen = unit.counts.filter((c) => c.day >= days[0]! && c.day <= days.at(-1)!);
  const hits = days.map((day) => {
    const that = seen.filter((c) => c.day === day);
    return unit.kind === 'wall' ? new Set(that.map((c) => c.sessionId)).size : that.reduce((n, c) => n + c.n, 0);
  });

  const mark = marks.findLast(isDoor) ?? null;
  const copied = marks.findLast((m) => m.how !== 'picked' && m.how !== 'dropped') ?? null;
  const newest = marks.at(-1);
  const asking = newest?.how === 'asked' && newest.docPath !== null ? newest : null;
  const doorDay = mark && localDay(mark.foundAt!);
  const lastDay = unit.counts.at(-1)!.day;
  const last = Math.max(...unit.groups.map((g) => g.last_at));
  // 금 뒤로 또 나오면 그날부터 다시 센다.
  const quietFrom = dayNumber(doorDay !== null && doorDay > lastDay ? doorDay : lastDay);
  const clear = Math.max(0, first + CELLS - 1 - quietFrom);
  const goal = doorDay === null ? null : quietFrom - first + QUIET_DAYS;
  const before = doorDay === null ? [] : unit.counts.filter((c) => c.day <= doorDay && dayNumber(c.day) > dayNumber(doorDay) - CELLS);
  const canStop = new Set(before.map((c) => c.day)).size >= STOPPED_DAYS;
  const named = kindsOf(unit, days[0]!)[0]!.group;
  return {
    id: unit.id,
    kind: unit.kind === 'wall' ? 'stuck' : 'said',
    hits,
    door: doorDay === null || dayNumber(doorDay) < first ? null : dayNumber(doorDay) - first,
    goal: goal === null || goal < 0 ? null : goal,
    ahead: 0,
    top: Math.max(...hits),
    stopped: canStop && clear >= QUIET_DAYS,
    name: openName(db, named),
    tool: named.tool,
    explain: unit.explain,
    times: seen.reduce((n, c) => n + c.n, 0),
    talks: new Set(seen.map((c) => c.sessionId)).size,
    days: hits.filter((n) => n > 0).length,
    first: Math.min(...unit.groups.map((g) => g.first_at)),
    last,
    clear,
    can_stop: canStop,
    clear_talks: talksAfter(db, unit.kind, Math.max(last, mark?.foundAt ?? 0)),
    back: mark ? timesAfter(seen, mark, doorDay!) : 0,
    copied: copied && { at: copied.copiedAt, line: copied.line },
    maybe: asking && { doc: { name: docName(asking.docPath!), path: asking.docPath! }, day: localDay(asking.foundAt ?? asking.copiedAt) },
    door_at: mark && {
      how: mark.how as AgainDoor['how'], day: doorDay!, exact: mark.exact,
      doc: { name: docName(mark.docPath!), path: mark.docPath! }, line: mark.how === 'copied' ? mark.line : null,
    },
  };
}

/** 30일에 이만큼 나왔으면 반복되는 것이다. settled 는 기록이 이레 넘게 쌓였나. */
export const isRepeated = (kind: AgainRow['kind'], { times, days, talks }: Pick<AgainRow, 'times' | 'days' | 'talks'>, settled = true): boolean => (kind === 'said'
  ? times >= MIN_ASKS && days >= MIN_DAYS
  : talks >= WALL_TALKS && (!settled || days >= WALL_DAYS));

/** 사람이 목록에서 치운 것. */
export const awayIds = (db: Database): Set<string> => new Set([...putAwayKeys(db, 'wall'), ...putAwayKeys(db, 'repeat')]);

export function getAgain(db: Database, now = Date.now()): AgainResponse {
  const days = daysUpTo(now);
  const recorded = recordedFrom(db);
  const settled = recorded !== null && dayNumber(days.at(-1)!) - dayNumber(recorded) >= SETTLED_DAYS;
  const marks = marksOf(db);
  const away = awayIds(db);
  // 복사했거나 금이 선 것은 덜 나와도 지킨다 — 줄어드는 것을 보려고 세운 줄이다. 글을 지운 뒤에는 부를 이름이 있을 때만.
  const kept = (r: AgainRow): boolean => r.door_at !== null || (r.copied !== null && (r.name ?? r.copied.line) !== null);
  const all = readUnits(db).map((u) => rowOf(db, u, marks.get(u.id) ?? [], now)).filter((r) => isRepeated(r.kind, r, settled) || kept(r))
    .sort((a, b) => b.days - a.days || b.talks - a.talks || b.times - a.times || b.last - a.last);
  const ahead = all.some((r) => r.goal !== null && r.goal >= CELLS) ? 14 : 0;
  const top = (kind: AgainRow['kind']): number => Math.max(0, ...all.filter((r) => r.kind === kind).map((r) => r.top));
  const tops = { stuck: top('stuck'), said: top('said') };
  const rows = all.map((r) => ({ ...r, ahead, top: tops[r.kind] }) satisfies AgainRow);
  return {
    asOf: now, from: days[0]!, to: days.at(-1)!, recorded_from: recorded,
    filling: isCountingWalls(db) || foundSpan(db).filling,
    rows: rows.filter((r) => !away.has(r.id)), away: rows.filter((r) => away.has(r.id)),
  };
}

/** 세어 둔 날과 남아 있는 원본 가운데 이른 것. */
function recordedFrom(db: Database): string | null {
  const { day, at } = db.query('SELECT (SELECT MIN(day) FROM again_days) AS day, (SELECT MIN(timestamp) FROM claude_events) AS at').get() as { day: string | null; at: number | null };
  const event = at === null ? null : localDay(at);
  return day === null || (event !== null && event < day) ? event : day;
}
