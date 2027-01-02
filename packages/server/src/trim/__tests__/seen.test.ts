/** 후보였던 것에서 다듬은 것을 알아채는 법. */
import { describe, expect, it } from 'bun:test';
import type { TrimSeen } from '@spyglass/storage';
import { doneOf, nextSeen, tokensBefore, type Fate, type Found } from '../seen';

const DAY = 86_400_000;
const NOW = new Date(2026, 4, 20, 15).getTime();
const KEY = 'unused-doc:skill:old-planner';
const found: Found = { key: KEY, kind: 'unused-doc', name: 'old-planner', place: '/w/.claude/skills/old-planner/SKILL.md', prints: 'p1', tokens: 400 };
const at = { now: NOW, startTokens: 18_200 };
const first = nextSeen([], [found], {}, at).rows;
const gone = (more: Partial<Extract<Fate, { now: 'gone' }>> = {}): Record<string, Fate> => ({ [KEY]: { now: 'gone', at: NOW - DAY, to: '/w/.claude/archive/skills/old-planner/SKILL.md', wanted: null, ...more } });

describe('nextSeen', () => {
  it('같은 날 다시 열면 크기가 조금 달라져도 아무것도 적지 않는다', () => {
    const again = nextSeen(first, [{ ...found, tokens: 405 }], {}, { now: NOW + 60_000, startTokens: 18_500 });
    expect(again).toEqual({ rows: first, put: [], drop: [] });
    const next = nextSeen(first, [{ ...found, tokens: 405 }], {}, { now: NOW + DAY, startTokens: 18_500 });
    expect(next.put).toMatchObject([{ tokens: 405, start_tokens: 18_500, seen_day: '2026-05-21' }]);
  });

  it('모르면 그대로 두고, 이름만 바꾼 것은 지운다', () => {
    expect(nextSeen(first, [], {}, at)).toEqual({ rows: first, put: [], drop: [] });
    expect(nextSeen(first, [], { [KEY]: { now: 'unknown' } }, at).rows).toEqual(first);
    expect(nextSeen(first, [], { [KEY]: { now: 'moved_name' } }, at)).toEqual({ rows: [], put: [], drop: [KEY] });
  });

  it('없어진 때는 처음 적은 것을 지키고, 다시 찾은 것은 많아질 때만 고친다', () => {
    const moved = nextSeen(first, [], gone(), at).rows;
    expect(moved).toMatchObject([{ gone_at: NOW - DAY, moved_to: '/w/.claude/archive/skills/old-planner/SKILL.md', wanted_at: null }]);
    const wanted = nextSeen(moved, [], gone({ at: NOW, wanted: { at: NOW, talks: 2 } }), at).rows;
    expect(wanted).toMatchObject([{ gone_at: NOW - DAY, wanted_at: NOW, wanted_talks: 2 }]);
    // 원본이 지워져 더는 못 찾아도 적어 둔 것은 남는다.
    expect(nextSeen(wanted, [], gone({ wanted: null }), at).put).toEqual([]);
  });

  it('제자리로 돌아오면 전의 모습이다', () => {
    const wanted = nextSeen(first, [], gone({ wanted: { at: NOW, talks: 1 } }), at).rows;
    expect(nextSeen(wanted, [found], {}, at).rows).toEqual(first);
    expect(nextSeen(wanted, [], { [KEY]: { now: 'here' } }, at).rows).toEqual(first);
    expect(doneOf(first, NOW)).toEqual([]);
  });
});

describe('doneOf', () => {
  const of = (daysAgo: number, more: Partial<TrimSeen> = {}) => doneOf([{ ...first[0]!, gone_at: NOW - daysAgo * DAY, ...more }], NOW)[0]!;

  it('열사흘은 보는 중이고 열나흘이면 꽃이 피며, 날은 14에서 멈춘다', () => {
    expect(of(13)).toMatchObject({ state: 'watching', quiet_days: 13, before: 400, after: 0, how: 'moved' });
    expect(of(14)).toMatchObject({ state: 'quiet', quiet_days: 14 });
    expect(of(40)).toMatchObject({ state: 'quiet', quiet_days: 14 });
    expect(of(20, { wanted_at: NOW - 10 * DAY, wanted_talks: 2 })).toMatchObject({ state: 'wanted', wanted_again: { on: '2026-05-10', talks: 2 } });
  });

  it('겹친 문장은 날을 세지 않고, 재지 못한 크기는 0 이 아니라 모름이다', () => {
    expect(of(20, { kind: 'repeated-rule', tokens: null })).toMatchObject({ state: null, quiet_days: null, wanted_again: null, before: null, after: null, how: 'sentences_cut' });
  });

  it('다듬기 전의 값은 가장 먼저 다듬은 것의 것이고, 비어 있으면 뒤의 것으로 메우지 않는다', () => {
    const row = first[0]!;
    expect(tokensBefore([{ ...row, gone_at: NOW - 2 * DAY, start_tokens: 20_000 }, { ...row, key: 'b', gone_at: NOW - DAY, start_tokens: 19_000 }, { ...row, key: 'c' }])).toBe(20_000);
    expect(tokensBefore([{ ...row, gone_at: NOW - 2 * DAY, start_tokens: null }, { ...row, key: 'b', gone_at: NOW - DAY, start_tokens: 19_000 }])).toBeNull();
    expect(tokensBefore([row])).toBeNull();
  });
});
