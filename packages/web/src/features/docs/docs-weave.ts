/**
 * features/docs/docs-weave.ts — 문서의 결: 문서마다 30일 가운데 불린 날(순수)
 *
 * 날마다의 수는 /api/picture/docs, 어느 쪽인지(사용됨, 사용되지 않음, 알 수 없음, 지금 없음)와 번호와 안 불린 횟수는
 * /api/docs-health 에서 온다. 둘은 종류와 이름으로 잇는다. 어느 쪽인지는 서버의 한 곳이 정하고 여기서 다시 세지 않는다.
 * 건강 값을 못 읽었으면 불린 문서만 있고, 번호가 없어 누를 수 없고, 고칠 것도 가르지 않는다.
 */
import type { DocDays } from '@spyglass/types';
import { docPathOf, type DocHealthRow, type DocsHealth, type DocUseState } from '../../lib/docs-health-api';

export const DAYS = 30;
/** 펴기 전에 보이는 줄. */
export const SHOWN = 12;

export interface WeaveRow {
  key: string;
  name: string;
  /** 지금 없는 문서(지웠거나 이름을 바꾼 것)는 null. 이름만 보이고 누를 수 없다. */
  id: number | null;
  /** 파일의 경로. 지금 없거나 모르면 null. */
  path: string | null;
  /** 칸마다 불린 수. 기록이 시작되기 전의 날은 null. */
  cells: Array<number | null>;
  days: number;
  /** 부를 만한 부탁과 그 가운데 안 불린 것. 셀 수 없으면 null. */
  missed: { of: number; n: number } | null;
  /** 칸마다 안 불린 수. 셀 수 없거나 한 번도 없으면 null. */
  missedCells: number[] | null;
  /** 고친 날의 칸, 옛것부터. */
  edited: number[];
  state: DocUseState;
  /** 칸을 더한 수. 글이 실려 있어 따른 것은 부른 것이 아니라 들지 않는다. */
  calls: number;
  /** 마지막으로 사용된 날. 30일보다 앞일 수 있다. 기록이 없으면 null. */
  last: string | null;
  /** 이름만 바꾼 문서의 새 이름. */
  renamed: string | null;
}

export const keyOf = ({ kind, name }: { kind: string; name: string }): string => `${kind}:${name}`;
const dayAt = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const cellOf = (from: string, day: string): number => Math.round((dayAt(day) - dayAt(from)) / 86_400_000);

const missedOf = (doc: DocHealthRow | undefined): WeaveRow['missed'] => {
  const rule = doc?.rule;
  return rule && !rule.broad && doc.auto_invocable !== false ? { of: rule.called_turns + rule.manual_turns, n: rule.manual_turns } : null;
};

const inMonth = (cell: number): boolean => cell >= 0 && cell < DAYS;

/**
 * 문서마다 한 줄.
 * @param first 기록이 시작된 칸. 그 앞은 안 불린 날이 아니라 모르는 날이다.
 */
export function weaveOf(days: DocDays, health: DocsHealth | null, first: number): WeaveRow[] {
  const docs = new Map((health?.overview?.docs ?? []).map((d) => [keyOf(d), d]));
  const missedDays = new Map((health?.rule_hits ?? []).map((h) => [keyOf({ kind: h.kind, name: h.doc }), h.missed_days]));
  const uses = new Map((health?.overview?.uses ?? []).map((u) => [keyOf(u), u]));
  const drawn = new Map(days.docs.map((d) => [keyOf(d), d]));
  return [...new Set([...drawn.keys(), ...uses.keys()])].flatMap((key): WeaveRow[] => {
    const [use, doc, row] = [uses.get(key), docs.get(key), drawn.get(key)];
    const cells = Array.from({ length: DAYS }, (_, i): number | null => (i < first ? null : 0));
    for (const { date, calls } of row?.days ?? []) if (inMonth(cellOf(days.from, date))) cells[cellOf(days.from, date)] = calls;
    const called = cells.filter((n) => n).length;
    if (called === 0 && !use) return [];
    const missed = missedOf(doc);
    const missedCells = Array.from({ length: DAYS }, () => 0);
    for (const { date, n } of missedDays.get(key) ?? []) if (inMonth(cellOf(days.from, date))) missedCells[cellOf(days.from, date)] = n;
    const lastCell = cells.findLastIndex((n) => n);
    const lastDrawn = lastCell < 0 ? '' : row!.days.reduce((a, d) => (d.calls > 0 && d.date > a ? d.date : a), '');
    return [{
      key, name: (use ?? row)!.name, id: doc?.id ?? null, path: doc ? docPathOf(doc) : null, cells, days: called, missed, missedCells: missed && missed.n > 0 ? missedCells : null,
      edited: [...new Set(row?.edited.map((day) => cellOf(days.from, day)))].filter(inMonth).sort((a, b) => a - b),
      // 서버가 센 뒤에 막 불린 것은 칸이 먼저 안다.
      state: use?.state === 'gone' || called === 0 ? use!.state : 'used',
      calls: cells.reduce<number>((a, n) => a + (n ?? 0), 0), last: [use?.last_used ?? '', lastDrawn].sort().at(-1) || null, renamed: use?.renamed_to ?? null,
    }];
  });
}

const SIDE = 7;
/** 앞 7일에 부를 만한 때가 이보다 적으면 견주지 않는다. */
const SIDE_MIN = 5;

export interface Sides {
  /** 고친 칸. */
  cell: number;
  /** 무엇을 세나. 안 불린 것을 셀 수 있으면 그것, 아니면 불린 수. */
  of: 'missed' | 'calls';
  before: number;
  after: number;
  /** 견줄 수 있나, 뒤 7일이 아직 안 찼나, 앞에 기록이 모자라나. */
  state: 'ready' | 'soon' | 'few';
}

/** 마지막으로 고친 날의 앞 7일과 뒤 7일. 뒤가 다 찬 것이 있으면 그 가운데 마지막 것으로 견준다. 고친 적이 없으면 null. */
export function sidesOf({ cells, missed, missedCells, edited }: WeaveRow): Sides | null {
  const full = edited.filter((c) => c + SIDE < DAYS - 1);
  const cell = full.at(-1) ?? edited.at(-1);
  if (cell === undefined) return null;
  const sum = (of: ReadonlyArray<number | null>, from: number): number => of.slice(Math.max(0, from), Math.max(0, from + SIDE)).reduce<number>((a, n) => a + (n ?? 0), 0);
  const [callsBefore, callsAfter] = [sum(cells, cell - SIDE), sum(cells, cell + 1)];
  const [missedBefore, missedAfter] = [sum(missedCells ?? [], cell - SIDE), sum(missedCells ?? [], cell + 1)];
  const known = cell >= SIDE && cells[cell - SIDE] !== null && callsBefore + missedBefore >= SIDE_MIN;
  return {
    cell, of: missed ? 'missed' : 'calls', before: missed ? missedBefore : callsBefore, after: missed ? missedAfter : callsAfter,
    state: full.length === 0 ? 'soon' : known ? 'ready' : 'few',
  };
}

/** 그 무렵(앞뒤 7일) 바뀐 다른 문서의 이름. */
export function changedNear(days: DocDays, key: string, cell: number): string[] {
  return days.docs.filter((d) => keyOf(d) !== key && d.edited.some((day) => Math.abs(cellOf(days.from, day) - cell) <= SIDE)).map((d) => d.name);
}

/** 칸의 짙기. 안 불림, 한 번, 아홉 번까지, 그 위. */
export const shade = (calls: number | null): 'none' | 0 | 1 | 2 | 3 => (calls === null ? 'none' : calls > 9 ? 3 : calls > 1 ? 2 : calls === 1 ? 1 : 0);
