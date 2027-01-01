/**
 * features/docs/docs-weave.ts — 문서의 결: 문서마다 30일 가운데 불린 날(순수)
 *
 * 날마다의 수는 /api/picture/docs, 번호와 안 불린 횟수는 /api/docs-health 에서 온다. 둘은 종류와 이름으로 잇는다.
 * 건강 값을 아직 못 읽었으면 번호가 없어 누를 수 없고, 고칠 것도 가르지 않는다.
 */
import type { DocDays } from '@spyglass/types';
import { docPathOf, type DocHealthRow, type DocsHealth } from '../../lib/docs-health-api';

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
}

export interface Weave {
  fix: WeaveRow[];
  rest: WeaveRow[];
  /** 하루만 불린 것. */
  once: WeaveRow[];
  /** 한 번도 안 불린 문서. 건강 값을 못 읽었으면 null. */
  never: DocHealthRow[] | null;
  called: number;
}

export const keyOf = ({ kind, name }: { kind: string; name: string }): string => `${kind}:${name}`;
const dayAt = (day: string): number => new Date(`${day}T12:00:00`).getTime();
const cellOf = (from: string, day: string): number => Math.round((dayAt(day) - dayAt(from)) / 86_400_000);

const missedOf = (doc: DocHealthRow | undefined): WeaveRow['missed'] => {
  const rule = doc?.rule;
  return rule && !rule.broad && doc.auto_invocable !== false ? { of: rule.called_turns + rule.manual_turns, n: rule.manual_turns } : null;
};

const inMonth = (cell: number): boolean => cell >= 0 && cell < DAYS;

/** @param first 기록이 시작된 칸. 그 앞은 안 불린 날이 아니라 모르는 날이다. */
export function weaveOf(days: DocDays, health: DocsHealth | null, first: number): Weave {
  const docs = health?.overview?.docs ?? [];
  const byKey = new Map(docs.map((d) => [keyOf(d), d]));
  const missedDays = new Map((health?.rule_hits ?? []).map((h) => [keyOf({ kind: h.kind, name: h.doc }), h.missed_days]));
  const rows = days.docs.flatMap((d): WeaveRow[] => {
    const cells = Array.from({ length: DAYS }, (_, i): number | null => (i < first ? null : 0));
    for (const { date, calls } of d.days) {
      const cell = cellOf(days.from, date);
      if (inMonth(cell)) cells[cell] = calls;
    }
    const missed = missedOf(byKey.get(keyOf(d)));
    const missedCells = Array.from({ length: DAYS }, () => 0);
    for (const { date, n } of missedDays.get(keyOf(d)) ?? []) if (inMonth(cellOf(days.from, date))) missedCells[cellOf(days.from, date)] = n;
    const called = cells.filter((n) => n).length;
    const doc = byKey.get(keyOf(d));
    return called === 0 ? [] : [{ key: keyOf(d), name: d.name, id: doc?.id ?? null, path: doc ? docPathOf(doc) : null, cells, days: called, missed, missedCells: missed && missed.n > 0 ? missedCells : null, edited: [...new Set(d.edited.map((day) => cellOf(days.from, day)))].filter(inMonth).sort((a, b) => a - b) }];
  }).sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
  const fix = rows.filter((r) => (r.missed?.n ?? 0) > 0).sort((a, b) => b.missed!.n - a.missed!.n);
  const rest = rows.filter((r) => !fix.includes(r));
  const seen = new Set(rows.map((r) => r.key));
  return {
    fix, rest: rest.filter((r) => r.days > 1), once: rest.filter((r) => r.days === 1),
    never: health?.overview ? docs.filter((d) => !seen.has(keyOf(d)) && d.calls === 0) : null, called: rows.length,
  };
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
