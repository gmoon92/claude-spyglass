/**
 * features/docs/trim/tree-spec.ts — 값을 나무의 가지와 잎으로 바꾼다(순수). 사용량은 어디에도 넣지 않는다.
 *
 * 후보, 다듬은 것, 가지는 key 로 잇는다. 이름이 같은 문서가 둘일 수 있다.
 */
import type { Trim, TrimBranch, TrimItem, TrimTwig } from '@spyglass/types';

/** bare: 사용되지 않음, twist: 겹친 문장, heavy: 사용되지 않은 도구와 시간을 초과한 훅, cut: 다듬은 자리, grown: 다듬은 뒤 14일이 지남, bloom: 재발 없음. */
export type TwigLook = 'bare' | 'twist' | 'heavy' | 'cut' | 'grown' | 'bloom' | null;
export interface TreeTwig {
  /** 가지마다 하나. 그림은 이것으로 모양을 정하므로 다시 그려도 같다. */
  id: string;
  /** 누르면 고르는 것(후보나 다듬은 것의 key). 고를 것이 없으면 null. */
  pick: string | null;
  twig: TrimTwig | null;
  leaves: number;
  look: TwigLook;
  /** 묶은 가지에 든 수. 묶지 않았으면 0. */
  rest: number;
}
export interface TreeLimb { kind: TrimBranch['kind']; count: number; twigs: TreeTwig[] }
export interface TreeShoot { id: string; pick: string | null; /** 이름을 모르면 null. */ name: string | null; look: 'normal' | 'long' | 'idle' }
export interface TreeSpec { months: number; young: boolean; limbs: TreeLimb[]; shoots: TreeShoot[] }

/** 가지 하나에 따로 그리는 작은 가지. 나머지는 하나로 묶는다. */
const MOST_TWIGS = 8;
const MOST_SHOOTS = 8;
const MOST_MONTHS = 12;
/** 규칙은 사용된 날을 세지 않아 늘 같은 수다. 마른 가지로 보이지 않는다. */
const RULE_LEAVES = 12;
const MOST_LEAVES = 30;

const LOOKS: Partial<Record<TrimItem['kind'], TwigLook>> = { 'unused-doc': 'bare', 'repeated-rule': 'twist', 'unused-tool': 'heavy', 'slow-hook': 'heavy' };
const MONTH_MS = 30 * 86_400_000;

/** 지금 있는 것. 옮기거나 끈 것은 더는 읽히지 않아 뺀다. 겹친 문장을 줄인 문서는 그대로 있다. */
export function standing({ done }: Trim, { docs }: TrimBranch): TrimTwig[] {
  const gone = new Set(done.filter((d) => d.how !== 'sentences_cut').map((d) => d.key));
  return docs.filter((d) => d.done === null || !gone.has(d.done));
}

/** 앞에서 most 개. near 가 그 뒤에 있으면 마지막 자리에 세운다. 앞의 것들은 움직이지 않는다. */
function firstOf<T>(list: readonly T[], most: number, isNear: (one: T) => boolean): T[] {
  const near = list.slice(most).find(isNear);
  return near === undefined || list.slice(0, most).some(isNear) ? list.slice(0, most) : [...list.slice(0, most - 1), near];
}

/** 그림에 따로 서 있나. 묶은 가지에 든 것은 아니다. */
export const isDrawn = (spec: TreeSpec, key: string): boolean => spec.shoots.some((s) => s.pick === key) || spec.limbs.some((l) => l.twigs.some((w) => w.pick === key));

/** @param shown 목록에 선 후보의 key. 다섯 밖의 후보는 묶은 가지에 든다. before: 다듬기 전의 모습. near: 묶지 않을 것의 key. */
export function specOf(trim: Trim, shown: ReadonlySet<string>, now: number, { before = false, near }: { before?: boolean; near?: string } = {}): TreeSpec {
  const items = new Map(trim.items.map((i) => [i.key, i]));
  const done = new Map(trim.done.map((d) => [d.key, d]));
  const limbs = trim.branches.map((branch): TreeLimb => {
    const { kind, docs } = branch;
    const look = (d: TrimTwig): TwigLook => {
      const was = d.done === null ? undefined : done.get(d.done);
      if (was) return before ? LOOKS[was.kind] ?? null : was.state === 'quiet' ? 'grown' : 'cut';
      const item = d.item === null ? undefined : items.get(d.item);
      return item ? LOOKS[item.kind] ?? null : d.bloomed ? 'bloom' : null;
    };
    const leaves = (d: TrimTwig): number => (kind === 'rule' ? RULE_LEAVES : Math.min(MOST_LEAVES, d.days_30 ?? 0));
    const pickOf = (d: TrimTwig): string | null => d.done ?? (near !== undefined && d.also?.includes(near) ? near : d.item !== null && items.has(d.item) ? d.item : null);
    const isNear = (d: TrimTwig): boolean => near !== undefined && pickOf(d) === near;
    const own = firstOf(docs.filter((d) => d.item === null || !items.has(d.item) || shown.has(d.item) || isNear(d)), MOST_TWIGS, isNear);
    const twigs = own.map((d): TreeTwig => ({ id: d.key, pick: pickOf(d), twig: d, leaves: leaves(d), look: look(d), rest: 0 }));
    const rest = docs.filter((d) => !own.includes(d));
    // 묶은 가지는 든 것들의 평균이다. 모두 사용되지 않았으면 잎이 없다.
    if (rest.length > 0) twigs.push({ id: `${kind} rest`, pick: null, twig: null, leaves: Math.round(rest.reduce((sum, d) => sum + leaves(d), 0) / rest.length), look: null, rest: rest.length });
    return { kind, count: before ? docs.length : standing(trim, branch).length, twigs };
  });
  const order = { long: 0, idle: 1, normal: 2 } as const;
  const talks = trim.talks.map((talk): TreeShoot => {
    const item = trim.items.find((i) => i.session_id === talk.session_id);
    return { id: talk.session_id, pick: item?.key ?? null, name: talk.name, look: item ? talk.state : 'normal' };
  }).sort((a, b) => order[a.look] - order[b.look]);
  const shoots = firstOf(talks, MOST_SHOOTS, (s) => near !== undefined && s.pick === near);
  const months = Math.max(1, Math.min(MOST_MONTHS, Math.round((now - new Date(`${trim.since}T12:00:00`).getTime()) / MONTH_MS)));
  return { months, young: months < 2, limbs, shoots };
}

export type KeyName = 'leaf' | 'leaf-calm' | 'leaf-both' | 'unused' | 'same' | 'tool' | 'hook' | 'both' | 'talk' | 'done' | 'calm' | 'calm-done' | 'calm-both';

/** 그림에 있는 것만 풀어 적는다. */
export function keysOf(spec: TreeSpec, trim: Trim): KeyName[] {
  const looks = new Set(spec.limbs.flatMap((l) => l.twigs.map((w) => w.look)));
  const weighs = new Set(spec.limbs.flatMap((l) => l.twigs.filter((w) => w.look === 'heavy').map((w) => w.pick)));
  const has = (kind: TrimItem['kind']): boolean => [...trim.items, ...trim.done].some((i) => i.kind === kind && weighs.has(i.key));
  const heavy: KeyName | false = looks.has('heavy') && (has('unused-tool') ? (has('slow-hook') ? 'both' : 'tool') : 'hook');
  const calm: KeyName | false = looks.has('bloom') ? (looks.has('grown') ? 'calm-both' : 'calm') : looks.has('grown') && 'calm-done';
  const leafy = new Set(spec.limbs.filter((l) => l.twigs.some((w) => w.leaves > 0)).map((l) => l.kind));
  // 규칙의 잎은 날이 아니라 늘 같은 수라 풀이가 없다.
  const used = leafy.has('skill') || leafy.has('tool');
  const leaf: KeyName | false = leafy.has('problem') ? (used ? 'leaf-both' : 'leaf-calm') : used && 'leaf';
  const names: Array<KeyName | false> = [
    leaf, looks.has('bare') && 'unused', looks.has('twist') && 'same', heavy,
    spec.shoots.length > 0 && 'talk', (looks.has('cut') || looks.has('grown')) && 'done', calm,
  ];
  return names.filter((n): n is KeyName => n !== false);
}
