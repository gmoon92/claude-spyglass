/**
 * features/talks/talks-rows.ts — 대화 목록에 세울 줄과 그 이름(순수)
 *
 * 보고 있는 동안 있던 줄의 차례는 그대로다. 새로 시작한 대화만 맨 위에 붙는다. 새것부터 다시 세우는 것은 화면을 다시 열었을 때다.
 *
 * 호출 흐름: use-talks → mergeTalks · addOlder · withOpened / TalksScreen → namesOf.
 */
import type { Talk, TalksResponse } from '@spyglass/types';

export interface TalkList { rows: Talk[]; next: string | null; filling: boolean }
type Page = Pick<TalksResponse, 'rows' | 'next' | 'filling'>;

const byNewest = (a: Talk, b: Talk): number => b.at - a.at;

/** 첫 쪽을 다시 읽은 답을 보던 줄 위에 얹는다. */
export function mergeTalks(was: TalkList | undefined, { rows, next, filling }: Page, opened: boolean): TalkList {
  const last = rows.at(-1);
  // 새 답의 끝이 보던 줄에 닿지 않으면 그 사이에 빠진 대화가 있을 수 있다. 지난 기록을 담는 동안에는 아래도 늘어난다.
  if (!was || filling || was.filling || !last || !was.rows.some((r) => r.sessionId === last.sessionId)) return { rows, next, filling };
  const now = new Map(rows.map((r) => [r.sessionId, r]));
  const kept = was.rows.map((r) => {
    const fresh = now.get(r.sessionId);
    now.delete(r.sessionId);
    return fresh ?? r;
  });
  const all = [...now.values(), ...kept];
  return { rows: opened ? all.sort(byNewest) : all, next: was.next, filling };
}

export function addOlder({ rows }: TalkList, older: Page): TalkList {
  const seen = new Set(rows.map((r) => r.sessionId));
  return { rows: [...rows, ...older.rows.filter((r) => !seen.has(r.sessionId))], next: older.next, filling: older.filling };
}

/** 주소로 연 대화가 아직 불러오지 않은 줄이거나 목록에서 빼는 대화여도 줄로 보인다. */
export function withOpened(rows: readonly Talk[], opened: Talk | null | undefined): readonly Talk[] {
  if (!opened || rows.some((r) => r.sessionId === opened.sessionId)) return rows;
  const i = rows.findIndex((r) => r.at < opened.at);
  return i < 0 ? [...rows, opened] : [...rows.slice(0, i), opened, ...rows.slice(i)];
}

/** 처음 한 말이 이름이다. 다른 대화와 겹치면 마지막으로 한 말로 가른다. */
export function namesOf(rows: readonly Talk[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const { name } of rows) if (name) count.set(name, (count.get(name) ?? 0) + 1);
  return new Map(rows.map((r) => [r.sessionId, (r.name && count.get(r.name)! > 1 ? r.lastAsk : r.name) ?? r.name ?? r.project]));
}
