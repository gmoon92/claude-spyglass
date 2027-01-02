import { describe, expect, it } from 'bun:test';
import type { TrimSeen } from '@spyglass/storage';
import { trimAnswer, type TrimParts } from '../answer';
import { printOf } from '../print';

const NOW = new Date('2026-05-20T12:00:00').getTime();
const DAY = 86_400_000;
const gone = (key: string, kind: TrimSeen['kind'], place: string | null): TrimSeen => ({
  key, kind, name: key.split(':').at(-1)!, place, prints: null, tokens: 10, start_tokens: 20_000, seen_day: '2026-05-10', gone_at: NOW - DAY, moved_to: null, wanted_at: null, wanted_talks: 0,
});
const twig = (key: string) => ({ key, name: key.split(':').at(-1)!, days: 3, days_30: 1, last: '2026-05-19', item: null });
const server = (name: string) => ({ name, days: 3, days_30: 1, last: '2026-05-19', unused: null });
const parts: TrimParts = {
  docs: {
    unread: false, unused: [], repeated: [], start_tokens: 18_000, left_out: { new: 0, by_hand: 0, few_talks: 0, named: 0, script_ran: 0, to_fix: 0 },
    rules: [twig(`rule:${printOf('/garden/CLAUDE.md')}`)], skills: [twig('skill:water-plan'), twig('skill:seed-finder')], later: {},
  },
  records: {
    since: '2025-10-01', filling: false, servers: [server('plant-book'), server('tide-table')], long: [], fates: {},
    hooks: [{ id: 'h1', name: 'check-leaves.sh', times: 3, wait_ms: 1_000 }], problems: [{ id: 'p1', name: '잎 색을 잘못 읽음', days: 2, clear: 1, stopped: false }],
  },
  docsFailed: false, computer: null, closed: new Set(), excluded: new Set(), now: NOW,
  seen: [gone('unused-doc:skill:old-planner', 'unused-doc', '/garden/.claude/skills/old-planner/SKILL.md'), gone('unused-tool:tide-table', 'unused-tool', null), gone('repeated-rule:x', 'repeated-rule', '/garden/CLAUDE.md')],
};

describe('문서와 도구의 수', () => {
  it('규칙, 스킬, 도구의 가지에서 지금 있는 것의 합이다. 훅은 들고, 옮긴 문서와 끈 서버와 문제는 들지 않는다', () => {
    const { start, branches } = trimAnswer(parts);
    const names = branches.filter((b) => b.kind !== 'problem').flatMap((b) => b.docs.filter((d) => d.done === null || b.kind === 'rule').map((d) => d.key));
    expect(names.sort()).toEqual(['hook:h1', `rule:${printOf('/garden/CLAUDE.md')}`, 'skill:seed-finder', 'skill:water-plan', 'tool:plant-book'].sort());
    expect(start.docs).toBe(names.length);
    expect(trimAnswer({ ...parts, docs: null }).start.docs).toBeNull();
  });
});

describe('후보는 모두 그림에 있다', () => {
  const places = ['/garden/CLAUDE.md', '/garden/soil.md', '/garden/water.md'];
  it('같은 문장이 문서 셋에 있으면 짝 셋이 모두 규칙의 가지에 걸린다', () => {
    const repeated = [[0, 1], [0, 2], [1, 2]].map(([a, b]) => ({ key: `repeated-rule:${a}${b}`, kind: 'repeated-rule' as const, name: 'x.md', place: places[b], places: [places[a], places[b]] as [string, string], sentences: ['물은 아침에 준다'], prints: null, tokens: 5 }));
    const { items, branches } = trimAnswer({ ...parts, seen: [], docs: { ...parts.docs!, repeated, rules: places.map((p) => twig(`rule:${printOf(p)}`)) } });
    const held = branches[0].docs.flatMap((d) => [d.item, ...(d.also ?? [])]);
    expect(items.filter((i) => i.kind === 'repeated-rule').map((i) => i.key).filter((key) => !held.includes(key))).toEqual([]);
  });
  it('긴 대화는 후보와 열린 대화에 함께 있거나 함께 없다. 꺼진 것이 확실하면 제외한 것에서도 빠진다', () => {
    const long = [{ id: 's-long', name: '온실 온도표를 만들어 줘', full: 0.88, basis: { max: 400_000, why: 'default' as const } }];
    const talk = { sessionId: 's-long', name: '온실 온도표를 만들어 줘', state: 'working', memory: null, since: null } as unknown as NonNullable<TrimParts['computer']>['talks'][number];
    const [both, none] = [{ items: 1, excluded: 0, talks: ['long'] }, { items: 0, excluded: 0, talks: [] }];
    const seenIn = (more: Partial<TrimParts>) => {
      const { items, excluded, talks } = trimAnswer({ ...parts, records: { ...parts.records, long }, ...more });
      const count = (list: typeof items) => list.filter((i) => i.kind === 'long-talk').length;
      return { items: count(items), excluded: count(excluded), talks: talks.map((t): string => t.state) };
    };
    const [closed, excluded] = [new Set(['s-long']), new Set(['long-talk:s-long'])];
    expect(seenIn({ computer: null })).toEqual(both);
    expect(seenIn({ computer: { talks: [], asOf: NOW } })).toEqual(both);
    expect(seenIn({ computer: { talks: [talk], asOf: NOW } })).toEqual(both);
    expect(seenIn({ computer: { talks: [], asOf: NOW }, closed })).toEqual(none);
    expect(seenIn({ computer: { talks: [], asOf: NOW }, excluded })).toEqual({ ...none, excluded: 1 });
    expect(seenIn({ computer: { talks: [], asOf: NOW }, closed, excluded })).toEqual(none);
  });
});
