/**
 * docs-health/doc-pairs.ts — 같은 요청에서 함께 사용된 문서와 그 차례(순수)
 *
 * 세는 것은 실제로 부른 것뿐이다: 끝난 도구 호출, 「/이름」, 갈라 실행된 스킬. 손으로 했거나 글이 실려 있어 따른 요청은 들지 않는다.
 * 차례는 그 요청에서 두 문서가 처음 사용된 때로 가른다. 사이에 다른 문서가 있어도 이어진다.
 * 요청은 hit-rate/judge buildGroups 의 묶음이고, 연계 흐름(flow.ts)처럼 사람의 말과 새 지시로 시작한 것만 센다.
 *
 * 호출: hit-rate/service computeDocsFlow → GET /api/docs-health/pairs, 요청 목록은 /flow/evidence.
 */
import type { DocLink, DocPairs, PairDoc } from '@spyglass/types';
import { FLOW_EVIDENCE_LIMIT, type FlowEvidenceRef, type FlowGroup } from './flow';

/** 문서를 한 번 부른 것. 부른 때는 from 과 to 사이이고, 정확히 알면 둘이 같다. */
export interface PairUse extends PairDoc {
  from: number;
  to: number;
}

export interface DocPairsResult extends DocPairs {
  /** 줄의 키 → 그 요청들(새것부터, 한도까지)과 전체 수. */
  evidence: Map<string, { total: number; turns: FlowEvidenceRef[] }>;
}

const keyOf = (d: PairDoc): string => `${d.kind}:${d.name}`;
/** 둘 다 같은 때면 어느 쪽도 아니다. */
const isBefore = (a: PairUse, b: PairUse): boolean => a.to <= b.from && b.to > a.from;

export function buildPairs(groups: ReadonlyArray<FlowGroup & { uses: ReadonlyArray<PairUse> }>): DocPairsResult {
  const docs = new Map<string, DocPairs['docs'][number]>();
  const links = new Map<string, DocLink>();
  const refs = new Map<string, FlowEvidenceRef[]>();

  for (const { uses, origin, session_id, turn_id, at } of groups) {
    if (origin !== 'human' && origin !== 'instructed') continue;
    const first = new Map<string, PairUse>();
    for (const u of uses) {
      const seen = first.get(keyOf(u));
      first.set(keyOf(u), { kind: u.kind, name: u.name, from: Math.min(u.from, seen?.from ?? u.from), to: Math.min(u.to, seen?.to ?? u.to) });
    }
    const used = [...first].sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [i, [aKey, a]] of used.entries()) {
      const doc = docs.get(aKey) ?? { kind: a.kind, name: a.name, turns: 0 };
      doc.turns += 1;
      docs.set(aKey, doc);
      for (const [bKey, b] of used.slice(i + 1)) {
        const ordered = isBefore(a, b) || isBefore(b, a);
        const [from, to] = isBefore(b, a) ? [b, a] : [a, b];
        const key = ordered ? `then:${keyOf(from)}>${keyOf(to)}` : `with:${aKey}~${bKey}`;
        const link = links.get(key) ?? { key, from: { kind: from.kind, name: from.name }, to: { kind: to.kind, name: to.name }, ordered, turns: 0 };
        link.turns += 1;
        links.set(key, link);
        const turns = refs.get(key) ?? [];
        turns.push({ session_id, turn_id, at, kind: 'skill' });
        refs.set(key, turns);
      }
    }
  }

  const evidence: DocPairsResult['evidence'] = new Map();
  for (const [key, turns] of refs) evidence.set(key, { total: turns.length, turns: turns.sort((a, b) => b.at - a.at).slice(0, FLOW_EVIDENCE_LIMIT) });
  return {
    docs: [...docs.values()].sort((a, b) => b.turns - a.turns || (keyOf(a) < keyOf(b) ? -1 : 1)),
    links: [...links.values()].sort((a, b) => b.turns - a.turns || (a.key < b.key ? -1 : 1)),
    evidence,
  };
}
