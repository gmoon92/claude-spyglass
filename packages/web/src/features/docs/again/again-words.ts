/**
 * features/docs/again/again-words.ts — 「또」 한 줄의 이름, 수, 끝의 말, 부탁할 글(순수)
 *
 * 글은 언어 파일 `ui:again.…` 에 있다. 이름 가리기가 켜져 있으면 내 말, 오류, 명령을 여기서 가린다.
 */
import type { AgainAsk, AgainDoc, AgainOne, AgainRow } from '@spyglass/types';
import { clockName, dayName, quoted } from '../../../components/picture/words';
import { againAskText } from '../../../lib/again-ask';
import type { PrivacyAlias } from '../../../lib/privacy-alias';
import { wallWords } from '../../../lib/wall-words';

export type T = (key: string, vars?: Record<string, unknown>) => string;
export type Hide = Pick<PrivacyAlias, 'masked' | 'content' | 'path'>;

const CELLS = 30;

const dayAt = (day: string): Date => new Date(`${day}T12:00:00`);
/** 1월 4일, Jan 4 */
export const dayWords = (at: string | number): string =>
  dayName(typeof at === 'number' ? at : dayAt(at).getTime());
export const clockWords = clockName;

/** 그 칸의 날. from 은 칸 0 의 날이다. */
export function dayOfCell(from: string, cell: number): string {
  const day = dayAt(from);
  day.setDate(day.getDate() + cell);
  return day.toLocaleDateString('en-CA');
}

export interface RowWords {
  name: string;
  /** 이름 밑의 원문 한 줄. 내가 한 말은 이름이 곧 원문이라 null. */
  raw: string | null;
  means: string | null;
  todo: string | null;
  /** 문서에 넣을 한 줄. null 이면 부탁할 글을 쓴다. */
  line: string | null;
}

export function rowWords(t: T, hide: Hide, row: AgainRow): RowWords {
  if (row.kind === 'said') {
    const said = row.name ?? row.door_at?.line ?? row.copied?.line ?? null;
    const name = said === null ? t('ui:again.nameless') : hide.masked ? t('ui:again.masked-name') : said;
    return { name, raw: null, means: null, todo: null, line: hide.masked ? null : said };
  }
  const { name, means, todo, line } = wallWords(t, row.explain, row.tool);
  // 넣을 줄은 복사하는 자리에 이미 있다. 할 일로 또 적지 않는다.
  return { name, raw: row.name === null ? null : hide.content(row.name), means, todo: line === null ? todo : null, line };
}

/** 보이는 이름. 내가 한 말에는 따옴표를 붙인다. */
export const nameWords = (hide: Hide, row: AgainRow, { name }: RowWords): string => (row.kind === 'said' && row.name !== null && !hide.masked ? quoted(name) : name);

/** 내가 한 말은 번으로, 막힌 것은 대화로 센다. */
export const timesWords = (t: T, { kind, days, times, talks }: AgainRow): string =>
  (kind === 'said' ? t('ui:again.times-said', { days, n: times, count: times }) : t('ui:again.times-stuck', { days, n: talks, count: talks }));

/** 줄의 끝. 한 줄에 하나만 보인다. */
export type End =
  | { kind: 'ask-doc'; doc: AgainDoc; day: string }
  | { kind: 'stopped' }
  | { kind: 'quiet'; head: string; what: string }
  | { kind: 'copied' }
  | { kind: 'copy-line' }
  | { kind: 'request' }
  | { kind: 'none' };

export function endOf(t: T, row: AgainRow, words: RowWords): End {
  if (row.maybe) return { kind: 'ask-doc', ...row.maybe };
  if (row.door_at) {
    if (row.stopped) return { kind: 'stopped' };
    const { back } = row;
    return {
      kind: 'quiet',
      head: row.clear === 0 ? t(back > 0 ? 'ui:again.today-again' : 'ui:again.today-added') : t('ui:again.word.clear', { n: row.clear, count: row.clear }),
      // 14일이 비면 멎었다고 할 수 있는 것에만 그렇게 적는다.
      what: back > 0 ? t('ui:again.word.back', { n: back, count: back }) : row.can_stop ? t('ui:again.word.fourteen') : t('ui:again.talks-since', { n: row.clear_talks }),
    };
  }
  if (row.copied) return { kind: 'copied' };
  if (words.line !== null) return { kind: 'copy-line' };
  return { kind: row.kind === 'stuck' ? 'request' : 'none' };
}

/** 그림의 칸에 올렸을 때. */
export function cellWords(t: T, row: AgainRow, cell: number, recordedFrom: number): string {
  if (cell >= CELLS) return t('ui:again.cell-later');
  if (cell === row.door) return t('ui:again.cell-door');
  const n = row.hits[cell] ?? 0;
  if (n > 0) return t(row.kind === 'said' ? 'ui:again.cell-said' : 'ui:again.cell-stuck', { n, count: n });
  return t(cell < recordedFrom ? 'ui:again.cell-unknown' : 'ui:again.cell-none');
}

/** 기록이 있는 첫 칸. 그 앞은 안 나온 날이 아니라 모르는 날이다. */
export const firstCell = (from: string, recorded: string | null): number =>
  (recorded === null || recorded <= from ? 0 : Math.round((dayAt(recorded).getTime() - dayAt(from).getTime()) / 86_400_000));

/** 부탁할 글. 이름 가리기가 켜져 있으면 기록에서 온 글을 먼저 가린다. */
export const requestText = (t: T, hide: Hide, { row }: AgainOne, ask: AgainAsk): string => againAskText(t, row, {
  ...ask,
  cases: ask.cases.map((c) => ({ ...c, line: hide.content(c.line), did: hide.content(c.did) })),
  worked: ask.worked.map((w) => ({ ...w, did: hide.content(w.did) })),
});
