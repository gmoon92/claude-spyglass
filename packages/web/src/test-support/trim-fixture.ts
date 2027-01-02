/**
 * test-support/trim-fixture.ts — GET /api/trim 답의 견본(types trim.ts). 이름과 수는 모두 지어낸 것이다.
 *
 * 보통, 없음, 기록이 30일이 안 됨, 열둘, 다듬은 뒤, 다시 찾음
 */
import type { Trim, TrimBranch, TrimDone, TrimItem, TrimLeftOut, TrimTalk } from '@spyglass/types';

const HOME = '/home/me/.claude';
const REPO = '/home/me/garden';

const NONE_OUT: Record<TrimLeftOut, number> = { new: 0, by_hand: 0, few_talks: 0, named: 0, script_ran: 0, to_fix: 0 };

const unusedDoc = (id: number, name: string, kind: 'skill' | 'agent' | 'command', tokens: number | null, last_used: string | null = null, old_name: string | null = null): TrimItem => ({
  key: `unused-doc:${kind}:${name}`, kind: 'unused-doc', name, doc: { id, kind },
  place: kind === 'skill' ? `${HOME}/skills/${name}/SKILL.md` : `${HOME}/${kind}s/${name}.md`,
  excluded: false, session_id: null, why: { talk_days: 21, last_used, old_name },
  saves: tokens === null ? null : { tokens, per: 'start' },
});

const repeated: TrimItem = {
  key: 'repeated-rule:9f3a61c8d204', kind: 'repeated-rule', name: 'CLAUDE.md', doc: null, place: `${REPO}/CLAUDE.md`,
  excluded: false, session_id: null,
  why: {
    places: [`${REPO}/CLAUDE.md`, `${REPO}/.claude/rules/watering.md`],
    sentences: ['물을 주기 전에 흙이 말랐는지 손가락 한 마디 깊이까지 먼저 확인합니다.', '화분을 옮긴 날에는 새 자리와 옮긴 까닭을 기록장에 함께 적습니다.'],
    count: 2,
  },
  saves: { tokens: 60, per: 'start' },
};
const server: TrimItem = {
  key: 'unused-tool:weather-station', kind: 'unused-tool', name: 'weather-station', doc: null, place: null, excluded: false, session_id: null,
  why: { last_used: '2025-12-02', talks: 14 }, saves: { tokens: 2_400, per: 'request' },
};
const hook: TrimItem = {
  key: 'slow-hook:5d1c0b7e42aa', kind: 'slow-hook', name: 'check-leaves.sh', doc: null, place: null, excluded: false, session_id: null,
  why: { times: 3 }, saves: { wait_ms: 180_000 },
};
const longTalk: TrimItem = {
  key: 'long-talk:s-long', kind: 'long-talk', name: '온실 온도표를 만들어 줘', doc: null, place: null, excluded: false, session_id: 's-long',
  why: { full: 0.86, basis: { max: 400_000, why: 'default' } }, saves: null,
};
const idleTalk: TrimItem = {
  key: 'idle-talk:s-idle', kind: 'idle-talk', name: '씨앗 목록을 정리해 줘', doc: null, place: null, excluded: false, session_id: 's-idle',
  why: { days: 3, memory_bytes: 640 * 1024 * 1024 }, saves: { memory_bytes: 640 * 1024 * 1024 },
};

const MORE = ['rose', 'fern', 'mint', 'basil', 'tulip', 'iris', 'maple', 'olive', 'thyme'].flatMap((plant) => ['notes', 'guide', 'table', 'count'].map((what) => `${plant}-${what}`));

/**
 * 가지의 item 과 done 을 후보와 다듬은 것에 맞춘다. 다듬은 것은 더는 읽히지 않아도 가지로 남는다.
 * 나머지 스킬로 채워, 규칙과 스킬과 도구의 가지에서 지금 있는 것의 합이 docs(문서와 도구의 수)와 같고 그 가운데 unused 만큼은 30일 동안 사용되지 않았다.
 */
function branchesOf(items: TrimItem[], { docs, unused }: { docs: number; unused: number }, done: TrimDone[] = []): TrimBranch[] {
  const used: Array<[string, number]> = [['prune-roses', 148], ['water-plan', 19], ['seed-finder', 7]];
  const twig = (key: string, name: string, days: number | null, days_30: number | null, item: string | null = null, was: string | null = null) => ({ key, name, days, days_30, bloomed: false, item, done: was });
  const of = (kind: TrimItem['kind']) => items.filter((i) => i.kind === kind);
  const was = (kind: TrimDone['kind']) => done.filter((d) => d.kind === kind);
  const [found, tools] = [of('unused-doc').length, of('unused-tool').length + of('slow-hook').length + 1];
  const more = MORE.slice(0, docs - 3 - found - used.length - tools)
    .map((name, i) => (i < unused - found ? twig(`skill:${name}`, name, i % 3, 0) : twig(`skill:${name}`, name, 6 + (i * 7) % 50, 1 + (i * 5) % 20)));
  return [
    { kind: 'rule', docs: [
      twig('rule:1b7e04aa93c2', 'CLAUDE.md', null, null, of('repeated-rule')[0]?.key ?? null, was('repeated-rule')[0]?.key ?? null),
      twig('rule:c40d5e91f6b8', 'CLAUDE.md', null, null), // 이름이 같은 규칙. 프로젝트마다 CLAUDE.md 가 있다
      twig('rule:7a2f8c13d05e', 'watering.md', null, null),
    ] },
    { kind: 'skill', docs: [
      ...of('unused-doc').map((i) => twig(`${i.doc?.kind}:${i.name}`, i.name, i.kind === 'unused-doc' && i.why.last_used !== null ? 4 : 0, 0, i.key)),
      ...was('unused-doc').map((d) => twig(`skill:${d.name}`, d.name, 0, 0, null, d.key)),
      ...used.map(([name, days]) => twig(`skill:${name}`, name, days, Math.min(days, 30))),
      ...more,
    ] },
    { kind: 'tool', docs: [
      ...of('unused-tool').map((i) => twig(`tool:${i.name}`, i.name, 2, 0, i.key)),
      ...of('slow-hook').map((i) => twig(i.key, i.name, null, null, i.key)),
      ...was('unused-tool').map((d) => twig(`tool:${d.name}`, d.name, 2, 0, null, d.key)),
      twig('tool:plant-book', 'plant-book', 33, 12),
    ] },
    { kind: 'problem', docs: [twig('problem:1', '잎 색을 잘못 읽음', 5, 3), { ...twig('problem:2', '물 주는 날을 건너뜀', 4, 26), bloomed: true }] },
  ];
}

const talks: TrimTalk[] = [
  { session_id: 's-open', name: '오늘 심을 것을 골라 줘', state: 'normal' },
  { session_id: 's-long', name: longTalk.name, state: 'long' },
  { session_id: 's-idle', name: idleTalk.name, state: 'idle' },
];

const usualItems: TrimItem[] = [
  unusedDoc(11, 'compost-guide', 'skill', 410, '2025-11-11', 'compost-helper'),
  server,
  repeated,
  longTalk,
  idleTalk,
  hook,
  unusedDoc(12, 'frost-watch', 'agent', null),
];

/** 보통: 여섯 종류가 모두 있다. 줄어드는 양을 재지 못한 것과, 사람이 제외한 것이 하나씩 있다. */
export const trimUsual: Trim = {
  since: '2025-10-01', unused_from: null, waiting: false, gap: null, start: { tokens: 18_200, docs: 46, before_tokens: null },
  items: usualItems,
  unused: 12,
  left_out: { total: 9, by: { new: 2, by_hand: 3, few_talks: 1, named: 1, script_ran: 1, to_fix: 1 } },
  excluded: [{ ...unusedDoc(13, 'greenhouse-keys', 'skill', 90), excluded: true }],
  talks,
  done: [], saved: null,
  branches: branchesOf(usualItems, { docs: 46, unused: 12 }),
};

/** 없음: 후보도 다듬은 것도 없다. */
export const trimNone: Trim = {
  ...trimUsual, start: { tokens: 9_600, docs: 12, before_tokens: null }, items: [], unused: 0, left_out: { total: 0, by: NONE_OUT }, excluded: [], talks: talks.slice(0, 1), branches: branchesOf([], { docs: 12, unused: 0 }),
};

const youngItems: TrimItem[] = [repeated, longTalk];
/** 기록이 30일이 안 됨: 사용되지 않은 것은 없고 겹친 문장과 열려 있는 대화만 있다. */
export const trimYoung: Trim = {
  ...trimNone, since: '2026-05-06', unused_from: '2026-06-05', unused: null, left_out: null, items: youngItems, talks: talks.slice(0, 2), branches: branchesOf(youngItems, { docs: 12, unused: 0 }),
};

const twelveItems: TrimItem[] = [
  ...usualItems,
  unusedDoc(14, 'soil-report-with-a-very-long-name-that-has-to-be-cut-somewhere', 'skill', 320),
  unusedDoc(15, 'moss-check', 'command', 150),
  unusedDoc(16, 'pot-size', 'skill', 120, '2025-12-24'),
  unusedDoc(17, 'leaf-names', 'skill', 80),
  unusedDoc(18, 'bee-count', 'agent', 70),
];
/** 열둘: 다섯을 넘어 나머지를 수로 적는다. */
export const trimTwelve: Trim = { ...trimUsual, unused: 17, items: twelveItems, branches: branchesOf(twelveItems, { docs: 46, unused: 17 }) };

const moved: TrimDone = {
  key: 'unused-doc:skill:old-planner', kind: 'unused-doc', name: 'old-planner', on: '2026-05-16', how: 'moved',
  from: `${HOME}/skills/old-planner/SKILL.md`, to: `${HOME}/archive/skills/old-planner/SKILL.md`, before: 400, after: 0,
  state: 'watching', quiet_days: 4, wanted_again: null,
};
const unloaded: TrimDone = {
  key: 'unused-tool:tide-table', kind: 'unused-tool', name: 'tide-table', on: '2026-05-02', how: 'unloaded',
  from: null, to: null, before: 2_400, after: 0, state: 'quiet', quiet_days: 14, wanted_again: null,
};
const cut: TrimDone = {
  key: 'repeated-rule:9f3a61c8d204', kind: 'repeated-rule', name: 'CLAUDE.md', on: '2026-05-15', how: 'sentences_cut',
  from: `${REPO}/CLAUDE.md`, to: null, before: 60, after: 0, state: null, quiet_days: null, wanted_again: null,
};

const afterItems: TrimItem[] = [longTalk, hook];
const afterDone: TrimDone[] = [moved, cut, unloaded];
/** 다듬은 뒤: 보는 중인 문서, 14일이 지난 서버, 세지 않는 겹친 문장. */
export const trimAfter: Trim = { ...trimUsual, start: { tokens: 17_800, docs: 43, before_tokens: 20_700 }, items: afterItems, talks: talks.slice(0, 2), unused: 10, done: afterDone, saved: 2_860, branches: branchesOf(afterItems, { docs: 43, unused: 10 }, afterDone) };

const wantedDone: TrimDone[] = [{ ...moved, state: 'wanted', wanted_again: { on: '2026-05-19', talks: 2 } }, cut, unloaded];
/** 다시 찾음: 옮긴 문서를 Claude 가 대화 둘에서 다시 찾았다. */
export const trimWanted: Trim = { ...trimAfter, done: wantedDone, branches: branchesOf(afterItems, { docs: 43, unused: 10 }, wantedDone) };
