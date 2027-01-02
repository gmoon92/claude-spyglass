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
  computer: null, excluded: new Set(), now: NOW,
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
