/**
 * flow-model — 연계 흐름 화면 모델(5.1 HR4). 서버가 기간 전체 nodes·edges 를 주면 가운데 문서 기준으로 앞·뒤·순서 모름을 거른다.
 *  - 앞(prev) = to 가 가운데인 선, 뒤(next) = from 이 가운데인 선, co 는 어느 쪽이든. 턴 많은 순.
 *  - 가운데 고르기: 고른 문서(흐름에 있으면) → 상위 흐름 첫 줄의 from → 호출 많은 노드 → 없음.
 *  - 선 굵기는 turns(호출 턴)만 — 1 ~ 5.
 */
import { describe, expect, it } from 'vitest';
import { linesAround, pickCenter, strokeWidth } from '../flow-model';
import type { DocsFlow, FlowEdge } from '../../../../lib/docs-health-flow-api';

const ref = (name: string, kind: 'skill' | 'agent' = 'skill') => ({ kind, name });
const e = (rel: FlowEdge['rel'], a: string, b: string, turns: number): FlowEdge => ({
  key: `${rel}:skill:${a}>skill:${b}`, from: ref(a), to: ref(b), rel, turns, guided: 0, manual: 0, ruled: false,
});
const flow: DocsFlow = {
  range: { from: 0, to: 1 }, groups: 9,
  nodes: [{ ...ref('push'), calls: 9, self: 0, ruled: true }, { ...ref('commit'), calls: 4, self: 1, ruled: false }, { ...ref('x'), calls: 1, self: 0, ruled: false }],
  edges: [e('same', 'commit', 'push', 4), e('next', 'x', 'commit', 1), e('same', 'commit', 'x', 2), e('co', 'a', 'commit', 1), e('same', 'push', 'x', 3)],
  top: ['same:skill:push>skill:x'],
};

describe('linesAround', () => {
  it('가운데 기준 앞·뒤·순서 모름으로 나누고 턴 많은 순', () => {
    const lines = linesAround(flow, ref('commit'));
    expect(lines.filter((l) => l.dir === 'prev').map((l) => l.other.name)).toEqual(['x']);
    expect(lines.filter((l) => l.dir === 'next').map((l) => l.other.name)).toEqual(['push', 'x']);
    expect(lines.filter((l) => l.dir === 'co').map((l) => l.other.name)).toEqual(['a']);
  });
  it('종류가 다르면 다른 문서', () => {
    expect(linesAround(flow, ref('commit', 'agent'))).toEqual([]);
  });
});

describe('pickCenter', () => {
  it('고른 문서가 흐름에 있으면 그 문서', () => {
    expect(pickCenter(flow, ref('commit'))).toEqual(ref('commit'));
  });
  it('고른 문서가 흐름에 없거나 안 골랐으면 상위 흐름 첫 줄의 from', () => {
    expect(pickCenter(flow, ref('none'))).toEqual(ref('push'));
    expect(pickCenter(flow, null)).toEqual(ref('push'));
  });
  it('상위 흐름이 없으면 호출 많은 노드, 노드도 없으면 null', () => {
    expect(pickCenter({ ...flow, top: [] }, null)).toEqual(ref('push'));
    expect(pickCenter({ ...flow, top: [], nodes: [], edges: [] }, null)).toBeNull();
  });
  it('패널은 고른 문서를 그대로 둔다(흐름이 없어도 — 빈 상태로 그린다)', () => {
    expect(pickCenter(flow, ref('none'), { keepActive: true })).toEqual(ref('none'));
  });
});

describe('strokeWidth', () => {
  it('턴 비율로 1~5, 턴 0(손 실행만)은 1', () => {
    expect(strokeWidth(4, 4)).toBe(5);
    expect(strokeWidth(0, 4)).toBe(1);
    expect(strokeWidth(2, 4)).toBe(3);
    expect(strokeWidth(1, 0)).toBe(1);
  });
});
