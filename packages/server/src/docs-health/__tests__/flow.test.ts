/**
 * flow.test.ts — 연계 흐름 기간 집계(5.1 HR4, hitrate-plan 3절·K8·K11) 순수 계산.
 *
 * 고정하는 것:
 *  - 단위는 사람 턴 묶음(K8). 한 묶음은 같은 선에 한 번만 센다.
 *  - 선 네 종류: child(부모 호출 ID 로 이어진 실제 호출) · same(같은 묶음 안 첫 호출 순서) · next(같은 세션 바로 다음 묶음) ·
 *    co(같은 묶음, 같은 시각이라 순서 모름 — 이름순, 방향 없음). child 로 센 짝은 same 으로 또 세지 않는다.
 *  - 손으로 한 실행은 규칙 판정의 묶음 결과(K11 적용 뒤)만: manual(놓침)·guided(지침 적용 중). 같은 묶음에 부른 문서가
 *    있으면 그 문서와 same, 없으면 앞 묶음 문서와 next. 선 굵기(turns)에는 넣지 않는다.
 *  - 노드: 호출 수와 같은 묶음에서 바로 다시 부른 수(self). 규칙이 있는 문서는 ruled.
 *  - top: turns + guided + manual 많은 순 3개. 근거 묶음은 선마다 최근순.
 *  - 사람 출처 묶음만 센다(머리말 "사람 턴 기준"). 출처를 모르는 묶음(판정 보류)·첫 사람 턴 전 자동 묶음은 노드·선·근거에서 뺀다.
 *    이웃 턴은 바로 다음 사람 묶음 — 사이에 보류 묶음이 있어도 잇는다.
 */
import { describe, expect, it } from 'bun:test';
import { buildFlow, type FlowCall, type FlowGroup, type FlowVerdict } from '../flow';

const g = (session: string, turn: string, at: number): FlowGroup => ({ session_id: session, turn_id: turn, at, origin: 'human' });
const call = (kind: 'skill' | 'agent' | 'command', name: string, at: number, extra: Partial<FlowCall> = {}): FlowCall => ({
  kind, name, timestamp: at, tool_use_id: null, parent_tool_use_id: null, ...extra,
});
const edge = (r: ReturnType<typeof buildFlow>, key: string) => r.edges.find((e) => e.key === key);

describe('buildFlow — 선 네 종류', () => {
  it('같은 묶음 안 첫 호출 순서는 same, 같은 시각은 co(이름순)', () => {
    const r = buildFlow({
      groups: [{ ...g('s1', 'T1', 0), calls: [call('skill', 'commit', 10), call('skill', 'push', 20), call('skill', 'commit', 30), call('skill', 'zeta', 40), call('skill', 'alpha', 40)] }],
      verdicts: [], ruledDocs: new Set(),
    });
    expect(edge(r, 'same:skill:commit>skill:push')).toMatchObject({ rel: 'same', turns: 1 });
    expect(edge(r, 'same:skill:push>skill:commit')).toBeUndefined(); // 첫 호출 순서로 한 방향만
    expect(edge(r, 'co:skill:alpha~skill:zeta')).toMatchObject({ rel: 'co', from: { kind: 'skill', name: 'alpha' }, to: { kind: 'skill', name: 'zeta' }, turns: 1 });
  });

  it('부모 호출 ID 로 이어진 짝은 child 로만 센다', () => {
    const r = buildFlow({
      groups: [{ ...g('s1', 'T1', 0), calls: [
        call('agent', 'blog-editor', 10, { tool_use_id: 'tu-a' }),
        call('skill', 'text-review', 20, { tool_use_id: 'tu-b', parent_tool_use_id: 'tu-a' }),
      ] }],
      verdicts: [], ruledDocs: new Set(),
    });
    expect(edge(r, 'child:agent:blog-editor>skill:text-review')).toMatchObject({ rel: 'child', turns: 1 });
    expect(edge(r, 'same:agent:blog-editor>skill:text-review')).toBeUndefined();
  });

  it('같은 세션 바로 다음 묶음은 next, 다른 세션·같은 문서는 잇지 않는다', () => {
    const r = buildFlow({
      groups: [
        { ...g('s1', 'T1', 0), calls: [call('agent', 'Explore', 10)] },
        { ...g('s1', 'T2', 100), calls: [call('skill', 'commit', 110), call('agent', 'Explore', 120)] },
        { ...g('s2', 'T1', 200), calls: [call('skill', 'push', 210)] },
      ],
      verdicts: [], ruledDocs: new Set(),
    });
    expect(edge(r, 'next:agent:Explore>skill:commit')).toMatchObject({ turns: 1 });
    expect(r.edges.filter((e) => e.rel === 'next').map((e) => e.key)).toEqual(['next:agent:Explore>skill:commit']);
  });

  it('한 묶음은 같은 선에 한 번, 묶음이 여럿이면 묶음 수', () => {
    const groups = [0, 1, 2].map((i) => ({ ...g('s1', `T${i}`, i * 100), calls: [call('skill', 'commit', i * 100 + 1), call('skill', 'push', i * 100 + 2), call('skill', 'push', i * 100 + 3)] }));
    expect(edge(buildFlow({ groups, verdicts: [], ruledDocs: new Set() }), 'same:skill:commit>skill:push')!.turns).toBe(3);
  });
});

describe('buildFlow — 손으로 한 실행(K11)', () => {
  const verdict = (turn: string, doc: string, v: FlowVerdict['verdict']): FlowVerdict => ({ session_id: 's1', turn_id: turn, doc, verdict: v });

  it('같은 묶음에 부른 문서가 있으면 그 문서 다음 same 으로 manual·guided 를 센다(turns 는 그대로)', () => {
    const r = buildFlow({
      groups: [
        { ...g('s1', 'T1', 0), calls: [call('skill', 'commit', 10)] },
        { ...g('s1', 'T2', 100), calls: [call('skill', 'commit', 110)] },
        { ...g('s1', 'T3', 200), calls: [call('skill', 'commit', 210), call('skill', 'push', 220)] },
      ],
      verdicts: [verdict('T1', 'push', 'manual'), verdict('T2', 'push', 'guided'), verdict('T3', 'push', 'called')],
      ruledDocs: new Set(['push']),
    });
    expect(edge(r, 'same:skill:commit>skill:push')).toMatchObject({ turns: 1, manual: 1, guided: 1, ruled: true });
  });

  it('같은 묶음에 부른 문서가 없으면 앞 묶음 문서와 next', () => {
    const r = buildFlow({
      groups: [
        { ...g('s1', 'T1', 0), calls: [call('skill', 'commit', 10)] },
        { ...g('s1', 'T2', 100), calls: [] },
      ],
      verdicts: [verdict('T2', 'push', 'manual')],
      ruledDocs: new Set(['push']),
    });
    expect(edge(r, 'next:skill:commit>skill:push')).toMatchObject({ turns: 0, manual: 1, guided: 0 });
  });

  it('보류·직접 호출 판정은 손으로 한 실행에 넣지 않는다', () => {
    const r = buildFlow({
      groups: [{ ...g('s1', 'T1', 0), calls: [call('skill', 'commit', 10)] }],
      verdicts: [verdict('T1', 'push', 'held'), verdict('T1', 'push', 'direct')],
      ruledDocs: new Set(['push']),
    });
    expect(r.edges).toEqual([]);
  });

  it('규칙이 없는 문서끼리의 선은 ruled false', () => {
    const r = buildFlow({ groups: [{ ...g('s1', 'T1', 0), calls: [call('agent', 'Explore', 1), call('agent', 'Plan', 2)] }], verdicts: [], ruledDocs: new Set(['push']) });
    expect(edge(r, 'same:agent:Explore>agent:Plan')!.ruled).toBe(false);
  });
});

describe('buildFlow — 노드·상위 흐름·근거', () => {
  it('노드는 호출 수와 같은 묶음에서 바로 다시 부른 수, 호출 많은 순', () => {
    const r = buildFlow({
      groups: [{ ...g('s1', 'T1', 0), calls: [call('skill', 'commit', 1), call('skill', 'commit', 2), call('skill', 'push', 3), call('skill', 'commit', 4)] }],
      verdicts: [], ruledDocs: new Set(['commit']),
    });
    expect(r.nodes).toEqual([
      { kind: 'skill', name: 'commit', calls: 3, self: 1, ruled: true },
      { kind: 'skill', name: 'push', calls: 1, self: 0, ruled: false },
    ]);
  });

  it('top 은 turns + guided + manual 많은 순 3개', () => {
    const groups: Array<FlowGroup & { calls: FlowCall[] }> = [];
    const add = (n: number, a: string, b: string) => {
      for (let i = 0; i < n; i += 1) groups.push({ ...g(`s-${a}-${i}`, 'T1', groups.length), calls: [call('skill', a, 1), call('skill', b, 2)] });
    };
    add(5, 'a', 'b'); add(2, 'c', 'd'); add(4, 'e', 'f'); add(1, 'g', 'h');
    groups.push({ ...g('s-m', 'T1', 999), calls: [call('skill', 'c', 1)] });
    const verdicts: FlowVerdict[] = [{ session_id: 's-m', turn_id: 'T1', doc: 'd', verdict: 'manual' }, { session_id: 's-m', turn_id: 'T1', doc: 'd', verdict: 'guided' }];
    const r = buildFlow({ groups, verdicts, ruledDocs: new Set(['d']) });
    expect(r.top).toEqual(['same:skill:a>skill:b', 'same:skill:e>skill:f', 'same:skill:c>skill:d']);
  });

  it('근거 묶음은 선마다 최근순, 한도까지만 두고 total 은 전부', () => {
    const groups = Array.from({ length: 25 }, (_, i) => ({ ...g('s1', `T${i}`, i * 100), calls: [call('skill', 'commit', i * 100 + 1), call('skill', 'push', i * 100 + 2)] }));
    const r = buildFlow({ groups, verdicts: [], ruledDocs: new Set() }, { evidenceLimit: 20 });
    const ev = r.evidence.get('same:skill:commit>skill:push')!;
    expect(ev.total).toBe(25);
    expect(ev.turns).toHaveLength(20);
    expect(ev.turns[0]).toEqual({ session_id: 's1', turn_id: 'T24', at: 2400, kind: 'skill' });
  });

  it('호출이 없으면 빈 결과', () => {
    expect(buildFlow({ groups: [{ ...g('s1', 'T1', 0), calls: [] }], verdicts: [], ruledDocs: new Set() })).toMatchObject({ nodes: [], edges: [], top: [] });
  });
});

describe('buildFlow — 사람 출처 묶음만', () => {
  it('출처를 모르는 묶음(보류)과 자동 묶음의 호출은 노드·선·근거에 넣지 않는다', () => {
    const r = buildFlow({
      groups: [
        { ...g('s1', 'T1', 0), origin: 'unknown', calls: [call('skill', 'commit', 1), call('skill', 'push', 2)] },
        { ...g('s2', 'T1', 0), origin: 'auto-only', calls: [call('skill', 'commit', 1), call('skill', 'push', 2)] },
        { ...g('s3', 'T1', 0), origin: 'instructed', calls: [call('skill', 'commit', 1)] },
      ],
      verdicts: [{ session_id: 's1', turn_id: 'T1', doc: 'push', verdict: 'manual' }],
      ruledDocs: new Set(['push']),
    });
    expect(r.edges).toEqual([]);
    expect(r.nodes).toEqual([{ kind: 'skill', name: 'commit', calls: 1, self: 0, ruled: false }]);
    expect(r.groups).toBe(1);
  });

  it('이웃 턴은 바로 다음 사람 묶음 — 사이의 보류 묶음을 건너 잇는다', () => {
    const r = buildFlow({
      groups: [
        { ...g('s1', 'T1', 0), origin: 'human', calls: [call('skill', 'commit', 1)] },
        { ...g('s1', 'T2', 100), origin: 'unknown', calls: [call('skill', 'x', 101)] },
        { ...g('s1', 'T3', 200), origin: 'human', calls: [call('skill', 'push', 201)] },
      ],
      verdicts: [], ruledDocs: new Set(),
    });
    expect(r.edges.map((e) => e.key)).toEqual(['next:skill:commit>skill:push']);
  });
});

