/**
 * features/docs/docs-sift.ts — 「문서」의 줄을 거르고 세운다(순수). 고른 것은 앱을 다시 켜도 그대로다.
 */
import type { DocUseState } from '../../lib/docs-health-api';
import type { WeaveRow } from './docs-weave';

export const KINDS = ['all', 'skill', 'agent', 'command'] as const;
export type Kind = (typeof KINDS)[number];
export const SHOWS = ['all', 'used', 'unused', 'unsure', 'gone'] as const satisfies ReadonlyArray<'all' | DocUseState>;
export type Show = (typeof SHOWS)[number];
export const ORDERS = ['recent', 'most', 'name'] as const;
export type Order = (typeof ORDERS)[number];

export interface Sift { kind: Kind; show: Show; order: Order }

const KIND_KEY = 'spyglass:docs-kind';
const SIFT_KEY = 'spyglass:docs-sift';

/** 모르는 값이면 처음으로. */
export function keptSift(): Sift {
  const read = (key: string): string => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } };
  const [show, order] = read(SIFT_KEY).split(',');
  return { kind: KINDS.find((k) => k === read(KIND_KEY)) ?? 'all', show: SHOWS.find((s) => s === show) ?? 'all', order: ORDERS.find((o) => o === order) ?? 'recent' };
}

export function keepSift({ kind, show, order }: Sift): void {
  try {
    localStorage.setItem(KIND_KEY, kind);
    localStorage.setItem(SIFT_KEY, `${show},${order}`);
  } catch { /* 못 남겨도 지금은 바뀐다 */ }
}

const byName = (a: WeaveRow, b: WeaveRow): number => a.name.localeCompare(b.name);
const byLast = (a: WeaveRow, b: WeaveRow): number => ((a.last ?? '') === (b.last ?? '') ? 0 : (a.last ?? '') < (b.last ?? '') ? 1 : -1);
const SORTS: Record<Order, (a: WeaveRow, b: WeaveRow) => number> = {
  recent: (a, b) => byLast(a, b) || byName(a, b), most: (a, b) => b.calls - a.calls || byName(a, b), name: byName,
};

export const sorted = (rows: readonly WeaveRow[], order: Order): WeaveRow[] => [...rows].sort(SORTS[order]);

/** 접어 두는 줄들. */
export const FOLDS = ['once', 'unused', 'unsure', 'gone'] as const;

export interface FirstLook extends Record<(typeof FOLDS)[number], WeaveRow[]> {
  /** 고칠 것. 안 불린 때가 많은 것부터. */
  fix: WeaveRow[];
  rest: WeaveRow[];
}

/** 아무것도 고르지 않았을 때의 차례. 모든 줄이 한 곳에만 든다. */
export function firstLook(rows: readonly WeaveRow[]): FirstLook {
  const of = (state: DocUseState): WeaveRow[] => sorted(rows.filter((r) => r.state === state), 'recent');
  const used = rows.filter((r) => r.state === 'used').sort((a, b) => b.days - a.days || byName(a, b));
  const isFix = (r: WeaveRow): boolean => (r.missed?.n ?? 0) > 0;
  return {
    fix: used.filter(isFix).sort((a, b) => b.missed!.n - a.missed!.n),
    rest: used.filter((r) => !isFix(r) && r.days !== 1), once: used.filter((r) => !isFix(r) && r.days === 1),
    unused: of('unused'), unsure: of('unsure'), gone: of('gone'),
  };
}
