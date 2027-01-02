/**
 * docs-health/doc-pairs.ts — 같은 요청에서 함께 사용된 문서와 그 차례(순수)
 *
 * 세는 것은 실제로 부른 것뿐이다: 끝난 도구 호출, 「/이름」, 갈라 실행된 스킬. 손으로 했거나 글이 실려 있어 따른 요청은 들지 않는다.
 * 차례는 그 요청에서 두 문서가 처음 사용된 때로 가른다. 사이에 다른 문서가 있어도 이어진다.
 * 요청은 hit-rate/judge buildGroups 의 묶음이고, 연계 흐름(flow.ts)처럼 사람의 말과 새 지시로 시작한 것만 센다.
 *
 * 호출: hit-rate/service computeDocsFlow → buildPairs → GET /api/docs-health/pairs(문서 하나는 aroundOf), 요청 목록은 /flow/evidence.
 *   문서 하나를 쓴 요청들(uses)은 routes/docs-health-cases 의 asks 가 읽는다.
 */
import type { DocAround, DocLink, DocNear, DocNearSide, DocPairs, PairDoc } from '@spyglass/types';
import type { FlowEvidenceRef, FlowGroup } from './flow';

/** 문서를 한 번 부른 것. 부른 때는 from 과 to 사이이고, 정확히 알면 둘이 같다. */
export interface PairUse extends PairDoc {
  from: number;
  to: number;
}

/** 문서를 쓴 요청. 그 요청에서 여러 번 불렀어도 하나다. */
export interface UsedTurn {
  session_id: string;
  turn_id: string;
  /** 부를 때마다의 때, 이른 것부터. 갈라 실행된 스킬은 끝난 때라 문서의 사용된 날과 같은 날이다. */
  times: number[];
}

export interface DocPairsResult extends DocPairs {
  /** 「종류:이름」 → 그 문서를 쓴 요청들. 수는 docs 의 turns 와 같다. */
  uses: Map<string, UsedTurn[]>;
  /** 줄의 키 → 그 요청들(새것부터)과 수. */
  evidence: Map<string, { total: number; turns: FlowEvidenceRef[] }>;
}

const keyOf = (d: PairDoc): string => `${d.kind}:${d.name}`;
/** 둘 다 같은 때면 어느 쪽도 아니다. */
const isBefore = (a: PairUse, b: PairUse): boolean => a.to <= b.from && b.to > a.from;

export function buildPairs(groups: ReadonlyArray<FlowGroup & { uses: ReadonlyArray<PairUse> }>): DocPairsResult {
  const docs = new Map<string, DocPairs['docs'][number]>();
  const links = new Map<string, DocLink>();
  const refs = new Map<string, FlowEvidenceRef[]>();
  const usedIn: DocPairsResult['uses'] = new Map();

  for (const { uses, origin, session_id, turn_id, at } of groups) {
    if (origin !== 'human' && origin !== 'instructed') continue;
    const first = new Map<string, PairUse>();
    for (const u of uses) {
      const seen = first.get(keyOf(u));
      first.set(keyOf(u), { kind: u.kind, name: u.name, from: Math.min(u.from, seen?.from ?? u.from), to: Math.min(u.to, seen?.to ?? u.to) });
    }
    const ref: FlowEvidenceRef = { session_id, turn_id, at, kind: 'skill' };
    const used = [...first].sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [i, [aKey, a]] of used.entries()) {
      const doc = docs.get(aKey) ?? { kind: a.kind, name: a.name, turns: 0 };
      doc.turns += 1;
      docs.set(aKey, doc);
      const turns = usedIn.get(aKey) ?? [];
      turns.push({ session_id, turn_id, times: uses.filter((u) => keyOf(u) === aKey).map((u) => u.to).sort((x, y) => x - y) });
      usedIn.set(aKey, turns);
      for (const [bKey, b] of used.slice(i + 1)) {
        const ordered = isBefore(a, b) || isBefore(b, a);
        const [from, to] = isBefore(b, a) ? [b, a] : [a, b];
        const key = ordered ? `then:${keyOf(from)}>${keyOf(to)}` : `with:${aKey}~${bKey}`;
        const link = links.get(key) ?? { key, from: { kind: from.kind, name: from.name }, to: { kind: to.kind, name: to.name }, ordered, turns: 0 };
        link.turns += 1;
        links.set(key, link);
        const turns = refs.get(key) ?? [];
        turns.push(ref);
        refs.set(key, turns);
      }
    }
  }

  const evidence: DocPairsResult['evidence'] = new Map();
  for (const [key, turns] of refs) evidence.set(key, { total: turns.length, turns: turns.sort((a, b) => b.at - a.at) });
  return {
    docs: [...docs.values()].sort((a, b) => b.turns - a.turns || (keyOf(a) < keyOf(b) ? -1 : 1)),
    links: [...links.values()].sort((a, b) => b.turns - a.turns || (a.key < b.key ? -1 : 1)),
    evidence,
    uses: usedIn,
  };
}

/** 한쪽에 그리는 수. */
const DRAWN = 5;

/** 문서 하나의 앞뒤. */
export function aroundOf({ docs, links, evidence }: DocPairsResult, doc: string): DocAround {
  const near = links.flatMap((link) => {
    const side = keyOf(link.to) === doc ? 'before' : keyOf(link.from) === doc ? 'after' : null;
    return side === null ? [] : [{ side: link.ordered ? side : 'unordered', doc: { ...(side === 'before' ? link.from : link.to), key: link.key, turns: link.turns } }];
  });
  const sum = new Map<string, number>();
  for (const { doc: d } of near) sum.set(keyOf(d), (sum.get(keyOf(d)) ?? 0) + d.turns);
  const isOnce = (d: DocNear): boolean => sum.get(keyOf(d)) === 1;
  const on = (side: string): DocNear[] => near.filter((n) => n.side === side && !isOnce(n.doc)).map((n) => n.doc);
  const sideOf = (all: DocNear[]): DocNearSide => {
    const rest = all.slice(DRAWN);
    const turns = new Set(rest.flatMap((d) => evidence.get(d.key)!.turns.map((t) => `${t.session_id}\u0000${t.turn_id}`)));
    return { docs: all.slice(0, DRAWN), rest: rest.length > 0 ? { docs: rest, turns: turns.size } : null };
  };
  return {
    turns: docs.find((d) => keyOf(d) === doc)?.turns ?? 0,
    before: sideOf(on('before')),
    after: sideOf(on('after')),
    once: near.map((n) => n.doc).filter(isOnce),
    unordered: on('unordered'),
  };
}
