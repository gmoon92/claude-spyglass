/**
 * features/talks/talks-rows.ts — 대화 목록에 세울 줄과 그 이름(순수)
 *
 * 보고 있는 동안 있던 줄의 차례는 그대로다. 새로 시작한 대화만 들어온다(최근 순이면 맨 위에). 다시 세우는 것은 화면을 다시 열었을 때다.
 *
 * 호출 흐름: use-talks → mergeTalks · addOlder · withOpened / TalkList → namesOf / TalksScreen → nameIn.
 */
import type { Talk, TalkSort, TalksResponse } from '@spyglass/types';

export interface TalkList { rows: Talk[]; next: string | null; filling: boolean }
type Page = Pick<TalksResponse, 'rows' | 'next' | 'filling'>;

const byNewest = (a: Talk, b: Talk): number => b.at - a.at;
/** 서버가 세운 차례와 같다. */
const ORDER: Record<TalkSort, (a: Talk, b: Talk) => number> = {
  recent: byNewest,
  full: (a, b) => (b.full ?? -1) - (a.full ?? -1) || byNewest(a, b),
};

/** 첫 쪽을 다시 읽은 답을 보던 줄 위에 얹는다. */
export function mergeTalks(was: TalkList | undefined, { rows, next, filling }: Page, opened: boolean, sort: TalkSort = 'recent'): TalkList {
  const last = rows.at(-1);
  // 새 답의 끝이 보던 줄에 닿지 않으면 그 사이에 빠진 대화가 있을 수 있다. 지난 기록을 담는 동안에는 아래도 늘어난다.
  if (!was || filling || was.filling || !last || !was.rows.some((r) => r.sessionId === last.sessionId)) return { rows, next, filling };
  const now = new Map(rows.map((r) => [r.sessionId, r]));
  const kept = was.rows.map((r) => {
    const fresh = now.get(r.sessionId);
    now.delete(r.sessionId);
    return fresh ?? r;
  });
  const fresh = [...now.values()];
  const all = sort === 'recent' ? [...fresh, ...kept] : fresh.reduce<readonly Talk[]>((list, r) => withOpened(list, r, sort), kept);
  return { rows: opened ? [...all].sort(ORDER[sort]) : [...all], next: was.next, filling };
}

export function addOlder({ rows }: TalkList, older: Page): TalkList {
  const seen = new Set(rows.map((r) => r.sessionId));
  return { rows: [...rows, ...older.rows.filter((r) => !seen.has(r.sessionId))], next: older.next, filling: older.filling };
}

/** 주소로 연 대화가 아직 불러오지 않은 줄이거나 목록에서 빼는 대화여도 줄로 보인다. */
export function withOpened(rows: readonly Talk[], opened: Talk | null | undefined, sort: TalkSort = 'recent'): readonly Talk[] {
  if (!opened || rows.some((r) => r.sessionId === opened.sessionId)) return rows;
  const i = rows.findIndex((r) => ORDER[sort](opened, r) < 0);
  return i < 0 ? [...rows, opened] : [...rows.slice(0, i), opened, ...rows.slice(i)];
}

/** 대화를 좁힐 프로젝트의 줄. 찾은 줄의 id 와 겹치지 않는다. */
export const projectRowId = (project: string): string => `project:${project}`;

/** 처음 한 말이 이름이다. 다른 대화와 겹치면 맞장구가 아닌 마지막 말로 가른다. */
export function namesOf(rows: readonly Talk[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const { name } of rows) if (name) count.set(name, (count.get(name) ?? 0) + 1);
  return new Map(rows.map((r) => [r.sessionId, (r.name && count.get(r.name)! > 1 ? r.tellingAsk : r.name) ?? r.name ?? r.project]));
}

/** 그 대화가 선 목록에서의 이름. 어느 목록에도 없거나 처음 한 말을 모르면 없다. */
export function nameIn(lists: readonly (readonly Talk[])[], id: string | null): string | undefined {
  const rows = lists.find((list) => list.some((r) => r.sessionId === id && r.name));
  return rows && id !== null ? namesOf(rows).get(id) : undefined;
}
