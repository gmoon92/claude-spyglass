/**
 * 대화 목록 — 내가 말을 건 대화와 마지막 답. 응답의 모양은 @spyglass/types talks.ts.
 *
 * 내 대화는 찾을 글만 모은 표(find_texts, Migration 098)의 내 말에서 고른다. 워커와 스크립트가 넣은 말의 대화는 뺀다.
 * 이름(name)과 마지막 부탁(lastAsk, tellingAsk)은 getNow 처럼 서버가 붙인다.
 * 호출자: server routes/talks.ts (GET /api/talks) · routes/find.ts(findTalkProject) / queries/find-one.ts(getTalk)
 */
import type { Database } from 'bun:sqlite';
import type { Talk, TalkFolds, TalkGroup, TalkSort } from '@spyglass/types';
import { answerParts } from './answer-text';
import { fold } from './find';
import { foldersOf, readable, shownStates, type WaitingRow } from './now';
import { listOpenTodos, type LeftRow } from './now-left';
import { talkFullReader } from './picture-talk';
import { canonicalProjectNameExpr, resolveProjectNames } from './project-alias';
import { isScripted } from './repeats';
import { LIVE_STALE_THRESHOLD_MS } from './session';
import { ASK_WAIT_MS, listSessionStates, type SessionStateRow } from './session-state';
import { lastAnswerText } from './talk-turn';

export type TalkRow = Omit<Talk, 'name' | 'lastAsk' | 'tellingAsk' | 'waiting' | 'left'> & { waiting: WaitingRow | null; left: LeftRow | null };

export interface TalksOptions {
  now: number;
  /** 이 프로젝트의 대화만. 합친 옛 이름이어도 된다. */
  project?: string;
  /** 이 묶음의 대화만. 없으면 open 과 once 를 함께 준다. */
  group?: TalkGroup;
  /** 없으면 최근 순. */
  sort?: TalkSort;
  /** 앞 쪽의 next. */
  before?: string;
  limit: number;
}

interface Position { at: number; id: string }
interface Candidate extends Position { ended: number | null; /** 기록된 이름과 합친 이름. */ named: string; project: string }

/** 마지막으로 오간 때. 이벤트는 보지 않는다 — 열어만 둔 창에도 설정이 바뀐 기록이 남아, 오래된 대화가 새것처럼 올라온다. */
const LAST_AT = '(SELECT MAX(timestamp) FROM requests WHERE session_id = s.id AND timestamp <= ?1)';

/** 쪽의 자리를 읽는다. 읽을 수 없으면 null. */
export function parseTalkPosition(raw: string): Position | null {
  const m = /^(\d+)\.(.+)$/.exec(raw);
  return m ? { at: Number(m[1]), id: m[2]! } : null;
}

export function listTalks(db: Database, { now, project, group, sort = 'recent', before, limit }: TalksOptions): { rows: TalkRow[]; next: string | null } {
  const start = before === undefined ? null : parseTalkPosition(before);
  const all = inGroup(db, now, { project, group }).sort(byNewest);
  const candidates = sort === 'full' ? afterId(byFullest(db, all), start?.id) : all.filter((c) => !start || c.at < start.at || (c.at === start.at && c.id < start.id));
  // 한 세션씩 따로 읽는 조건이라, 한 쪽이 찰 때까지만 본다.
  const page: Candidate[] = [];
  for (const c of candidates) {
    if (!isReadable(db, now, c)) continue;
    page.push(c);
    if (page.length > limit) break;
  }
  const more = page.length > limit;
  const rows = rowsOf(db, now, page.slice(0, limit).map((c) => c.id));
  const last = page[limit - 1];
  return { rows, next: more && last ? `${last.at}.${last.id}` : null };
}

/** 접은 묶음마다 대화의 수. */
export function countTalkFolds(db: Database, { now, project }: Pick<TalksOptions, 'now' | 'project'>): TalkFolds {
  const count = (group: TalkGroup): number => inGroup(db, now, { project, group }).filter((c) => isReadable(db, now, c)).length;
  return { once: count('once'), given: count('given') };
}

const DAY_MS = 24 * 60 * 60_000;

/** 하루 안의 것은 접지 않는다 — 방금 물은 것을 찾으러 묶음을 펴지 않게. */
function inGroup(db: Database, now: number, { project, group }: Pick<TalksOptions, 'project' | 'group'>): Candidate[] {
  const only = project === undefined ? null : resolveProjectNames(db, project)[0];
  const all = candidatesOf(db, now, group === 'given').filter((c) => only === null || c.project === only);
  if (group === undefined || group === 'given') return all;
  const asked = new Set((db.query("SELECT session_id AS id FROM find_texts WHERE kind = 'mine' GROUP BY session_id HAVING COUNT(*) > 1").all() as Array<{ id: string }>).map((s) => s.id));
  return all.filter((c) => (group === 'once') === (now - c.at > DAY_MS && !asked.has(c.id)));
}

/** 같이 찼거나 모르는 대화끼리는 최근 순 그대로다. */
function byFullest(db: Database, rows: Candidate[]): Candidate[] {
  const fullOf = talkFullReader(db);
  const full = new Map(rows.map((c) => [c.id, fullOf(c.id)?.full ?? -1]));
  return rows.sort((a, b) => full.get(b.id)! - full.get(a.id)!);
}

/** 찬 몫은 쪽을 넘기는 사이에도 바뀌므로 값이 아니라 마지막으로 준 대화의 자리에서 잇는다. */
const afterId = (rows: Candidate[], id: string | undefined): Candidate[] => rows.slice(id === undefined ? 0 : rows.findIndex((c) => c.id === id) + 1);

const byNewest = (a: Position, b: Position): number => b.at - a.at || (a.id < b.id ? 1 : -1);

/** 스크립트가 넣은 말의 대화와, 답을 한 번도 받지 못하고 끝난 대화는 읽을 것이 없다. 첫 부탁에서 바로 물었으면 답이 없어도 내가 답할 것이 있다. */
function isReadable(db: Database, now: number, { id, at, ended }: Candidate): boolean {
  const over = ended !== null || now - at > LIVE_STALE_THRESHOLD_MS;
  return !isScripted(db, id) && !(over && lastSaid(db, id) === null && !(ended === null && now - at <= ASK_WAIT_MS && isAsking(db, now, id)));
}

function isAsking(db: Database, now: number, id: string): boolean {
  return listSessionStates(db, { now, activeSince: now - LIVE_STALE_THRESHOLD_MS, sessionIds: [id] }).some((s) => s.state === 'waiting' && shownStates(db, now, [s]).get(id)!.asks.length > 0);
}

/** 이보다 짧은 말은 이름이 똑같을 때만 맞는다 — 한 글자마다 프로젝트가 나오지 않게. */
const PART_MIN = 2;

/**
 * 찾는 말과 이름이 맞는 프로젝트 하나. 똑같은 것, 그 말로 시작하는 것, 그 말이 든 것 순이고 같으면 최근에 이야기한 것이다.
 * 목록에 보일 대화가 없는 프로젝트는 뺀다 — 골라도 빈 목록이다.
 */
export function findTalkProject(db: Database, now: number, q: string): string | null {
  const word = fold(q.normalize('NFC').trim());
  if (word === '') return null;
  const rankOf = (raw: string): number => {
    const name = fold(raw.normalize('NFC'));
    if (name === word) return 0;
    return word.length < PART_MIN || !name.includes(word) ? Infinity : name.startsWith(word) ? 1 : 2;
  };
  const found = candidatesOf(db, now).map((c) => ({ c, rank: Math.min(rankOf(c.project), rankOf(c.named)) })).filter(({ rank }) => rank < Infinity);
  return found.sort((a, b) => a.rank - b.rank || byNewest(a.c, b.c)).find(({ c }) => isReadable(db, now, c))?.c.project ?? null;
}

/** 대화 하나. 목록에서 빼는 대화도 주소로 열면 준다. 없으면 null. */
export function getTalk(db: Database, now: number, id: string): TalkRow | null {
  return rowsOf(db, now, [id])[0] ?? null;
}

/** given 이면 다른 Claude 가 말을 건 대화다. */
function candidatesOf(db: Database, now: number, given = false): Candidate[] {
  return db.query(`
    SELECT * FROM (
      SELECT s.id, s.ended_at AS ended, s.project_name AS named, ${canonicalProjectNameExpr(db, 's.project_name')} AS project, ${LAST_AT} AS at FROM sessions s
       WHERE ${given ? "s.hub_role = 'worker'" : "s.id IN (SELECT session_id FROM find_texts WHERE kind = 'mine') AND s.hub_role IS NOT 'worker'"}
    ) WHERE at IS NOT NULL
  `).all(now) as Candidate[];
}

/** ids 의 차례를 지킨다. */
function rowsOf(db: Database, now: number, ids: string[]): TalkRow[] {
  const states = new Map(listSessionStates(db, { now, activeSince: 1, sessionIds: ids }).map((s) => [s.id, s]));
  const shown = shownStates(db, now, [...states.values()]);
  const left = new Map(listOpenTodos(db, now, [...states.values()]).map((l) => [l.sessionId, l]));
  const session = db.query(`SELECT ${LAST_AT} AS at, s.alias_no AS aliasNo FROM sessions s WHERE s.id = ?2`);
  const fullOf = talkFullReader(db);
  const folders = foldersOf(db, ids.filter((id) => states.has(id)), now);
  return ids.flatMap((id) => {
    const s = states.get(id);
    if (!s) return [];
    const { state, live, asks } = shown.get(id)!;
    const ask = asks[0] ?? null;
    const { first, rest } = answerParts(lastAnswerText(db, id, lastSaid(db, id), now) ?? '');
    const full = fullOf(id);
    const { at, aliasNo } = session.get(now, id) as { at: number | null; aliasNo: number | null };
    return [{
      sessionId: id, at: at ?? s.startedAt, project: s.project, projectAliasNo: s.projectAliasNo, aliasNo, folder: ask ? ask.folder : folders.get(id) ?? null,
      state, live, waiting: ask, left: left.get(id) ?? null, full: full?.full ?? null, basis: full?.basis ?? null, answer: first, rest,
    }];
  });
}

/** 나에게 마지막으로 한 말. 하위 에이전트의 답은 나에게 한 말이 아니다. */
function lastSaid(db: Database, sessionId: string): { at: number; text: string } | null {
  const row = db.query(`
    SELECT timestamp AS at, preview, preview_algo FROM requests
     WHERE session_id = ? AND type = 'response' AND agent_id IS NULL ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId) as { at: number; preview: string | null; preview_algo: string | null } | null;
  return row && { at: row.at, text: readable(row.preview, row.preview_algo) ?? '' };
}
