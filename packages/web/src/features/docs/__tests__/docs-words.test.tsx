/**
 * docs-words.test.tsx — 「문서」에 세울 줄과 그 말
 *
 * 기록이 말하지 않는 것을 쓰지 않는지, 한 문서가 한 묶음에만 있는지, 가리면 원문이 새지 않는지 본다. 값은 모두 지어낸 것이다.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Repeat } from '@spyglass/types';
import { parseDocsHealth, type DocsHealth } from '../../../lib/docs-health-api';
import type { DocEffect } from '../../../lib/docs-health-cases-api';
import { maskText, type PrivacyAlias, type PrivacyKind } from '../../../lib/privacy-alias';
import { LANGS, loadLocale } from '../../../test-support/locales';
import { afterRows, askRows, docOf, docsPath, goodRows, groupOfDoc, loadRows, neverRows, placeOf, ruledDocs, ruleRows, toolRows, type AfterRow, type DocsRow } from '../docs-rows';
import { docsWords, spanText, type DocsWords } from '../docs-words';

const NOW = new Date(2027, 0, 1, 12).getTime();
const DAY = 24 * 60 * 60_000;
type Obj = Record<string, unknown>;

const doc = (id: number, name: string, over: Obj = {}): Obj => ({
  id, name, kind: 'skill', real_path: `/w/shop/.claude/skills/${name}/SKILL.md`, has_description: true, calls: 0, content_variants: 1,
  locations: [{ id, project: 'shop', source: 'project', file_path: `/w/shop/.claude/skills/${name}/SKILL.md` }],
  first_seen_at: NOW - 90 * DAY, last_called_at: null, ...over,
});
const hit = (name: string, called: number, manual: number, over: Obj = {}): Obj => ({
  doc: name, kind: 'skill', signatures: [`run ${name}`], called_turns: called, manual_turns: manual, hit_rate: null,
  evidence: [{ session_id: 's1', turn_id: 'old', at: 1 }, { session_id: 's2', turn_id: 'new', at: 2 }], ...over,
});
const rule = (name: string, source = '/w/shop/CLAUDE.md', over: Obj = {}): Obj => ({ doc: name, kind: 'skill', signatures: [`run ${name}`], source_file: source, sentence: `${name} 은 스킬로만 한다`, repo_root: null, ...over });
const health = (docs: Obj[], hits: Obj[] = [], rules: Obj[] = [], over: Obj = {}): DocsHealth => {
  const data = parseDocsHealth({ range: { from: 0, to: NOW }, rules, rule_hits: hits, rule_summary: {}, docs, summary: {}, ...over });
  if (!data) throw new Error('잘못 만든 값');
  return data;
};
const ask = (text: string, called = false, at = NOW - DAY): Repeat['asks'][number] => ({ at, sessionId: 's1', turnId: 't1', text, called });
const repeat = (key: string, asks: Repeat['asks'], name: string | null = null): Repeat =>
  ({ key, count: asks.length, days: 2, asks, doc: name === null ? null : { kind: 'skill', name }, missed: name === null ? 0 : asks.filter((a) => !a.called).length });
const effect = (over: Partial<DocEffect>, before: number | null = null, after: number | null = null): DocEffect => ({
  status: 'ready', changed_at: NOW - 20 * DAY, window_days: 14, min_turns: 20, days_left: null, n: null, project: null, held: 0, same_doc_changes: 0, other_changed_docs: 0, other_changed: [],
  before: { human_turns: 30, miss: before, judged_rate: null, candidates_per_100: null }, after: { human_turns: 30, miss: after, judged_rate: null, candidates_per_100: null }, ...over,
});

const words = ({ lang = 'ko', masked = false, topProject = null as string | null, act = {} } = {}): ((row: DocsRow) => DocsWords) => {
  const t = (key: string, vars: Obj = {}): string => {
    const text = loadLocale(lang, 'ui')[key.replace('ui:', '')];
    if (text === undefined) throw new Error(`${lang} 에 ${key} 가 없다`);
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
      if (vars[name] === undefined) throw new Error(`${key} 의 ${name} 이 없다`);
      return String(vars[name]);
    });
  };
  const mask = (kind: PrivacyKind) => (value: string | null | undefined): string => maskText(kind, value, { masked, t });
  const privacy: PrivacyAlias = { masked, session: (_, x) => mask('session')(x), project: (_, x) => mask('project')(x), input: mask('input'), path: mask('path'), content: mask('content') };
  return docsWords({ t, lang, privacy, now: NOW, copied: null, topProject, act: { read: vi.fn(), copy: vi.fn(), drop: vi.fn(), requests: vi.fn(), retry: vi.fn(), ...act } });
};
const names = (rows: readonly DocsRow[]): string[] => rows.map((r) => `${r.kind}:${'doc' in r ? r.doc : r.id}`);
const lead = (w: DocsWords): string => (w.detail.more && 'lead' in w.detail.more ? w.detail.more.lead : '');
const code = (w: DocsWords): string | undefined => (w.detail.more && 'lead' in w.detail.more ? w.detail.more.code : undefined);
/** 그 줄이 화면에 보일 수 있는 모든 글. */
const allText = (w: DocsWords): string => JSON.stringify([w.name, w.why, w.detail.head, w.detail.todo, w.detail.action?.label, w.detail.more]) + renderToStaticMarkup(<>{w.detail.middle}</>);

describe('주소', () => {
  it.each([
    ['/docs', 'fix', null], ['/docs/', 'fix', null], ['/docs/never', 'never', null], ['/docs/12', null, '12'], ['/docs/tools/Bash', 'tools', 'tools/Bash'], ['/docs/모르는말', 'fix', null], ['/docs/load/%E0%A4%A', 'load', null],
  ])('%s', (path, group, id) => expect(placeOf(path)).toEqual({ group, id }));
  it('줄의 id 는 주소로 갔다가 그대로 돌아온다', () => {
    for (const id of ['tools/mcp__a__b', 'load/shop/CLAUDE.md', 'after/배포 50%']) expect(placeOf(docsPath(id)).id).toBe(id);
    expect(docsPath('12')).toBe('/docs/12');
  });
});

describe('고칠 것', () => {
  it('많이 지나친 것부터. 한 단어 명령의 규칙과 스스로 부를 수 없는 문서는 뺀다', () => {
    const data = health([doc(1, 'push'), doc(2, 'commit')], [hit('commit', 20, 3), hit('push', 10, 9), hit('gchat', 1, 8, { broad: true }), hit('manual', 1, 8, { auto_invocable: false }), hit('fine', 9, 0)]);
    expect(names(ruleRows(data))).toEqual(['rule:push', 'rule:commit']);
  });
  it.each([[15, 9, true], [20, 3, false], [1, 9, false], [2, 9, true]])('불림 %i, 지나침 %i → 자주 %s', (called, manual, often) =>
    expect(ruleRows(health([doc(1, 'push')], [hit('push', called, manual)]))[0].often).toBe(often));
  it('지금 문장은 복사본이 아닌 파일의 것이고, 기록은 가장 새것을 연다', () => {
    const data = health([doc(1, 'push')], [hit('push', 15, 9)], [rule('push', '/w/shop/.worktrees/fix/CLAUDE.md', { sentence: '복사본 문장' }), rule('push')]);
    const row = ruleRows(data)[0];
    expect(row.sentence).toBe('push 은 스킬로만 한다');
    const read = vi.fn();
    const w = words({ act: { read } })(row);
    expect(w.detail.todo).toBe('CLAUDE.md 에 이 문장을 더해 보세요.');
    expect(lead(w)).toContain('24번 가운데 9번');
    if (w.detail.more && 'links' in w.detail.more) w.detail.more.links?.[0].run();
    expect(read).toHaveBeenCalledWith('s2', 'new');
  });
  it('되풀이한 부탁은 서로 다른 말 셋까지 보이고, 어림한 수를 말하지 않는다', () => {
    const copy = vi.fn();
    const row = askRows([repeat('k', ['가', '가', '나', '다', '라'].map((x) => ask(x)))], null, new Set())[0];
    const w = words({ act: { copy } })(row);
    w.detail.action?.run();
    expect(copy.mock.calls[0][1].split('\n').slice(1)).toEqual(['- 가', '- 나', '- 다']);
    expect(lead(w)).not.toMatch(/\d번/);
  });
  it('안 불린 말은 안 불린 것을 보인다. 잘 불리거나, 설명을 고쳐도 소용없는 문서면 줄이 없다', () => {
    const data = health([doc(1, 'deploy'), doc(2, 'manual', { auto_invocable: false })]);
    const rows = askRows([
      repeat('a', [ask('올려', true), ask('시험 서버에 올려')], 'deploy'), repeat('b', [ask('올려', true)], 'deploy'),
      repeat('c', [ask('해 줘')], 'manual'), repeat('d', [ask('해 줘')], 'gone'), repeat('e', [ask('뺀 것')]),
    ], data, new Set(['e']));
    expect(rows).toMatchObject([{ kind: 'uncalled', ask: '시험 서버에 올려', sometimes: true }]);
    expect(lead(words()(rows[0]))).toBe('비슷한 말에 불린 때도 있습니다.');
  });
});

describe('문서는 한 묶음에만 있다', () => {
  const data = health([
    doc(1, 'push', { has_description: false }), doc(2, 'old'), doc(3, 'new', { first_seen_at: NOW - 2 * DAY }), doc(4, 'blank', { has_description: false, first_seen_at: NOW - DAY }), doc(9, 'called', { has_description: false, calls: 2 }),
    doc(5, 'used', { calls: 41 }), doc(6, 'some', { calls: 4 }), doc(7, 'older', { first_seen_at: NOW - 99 * DAY, last_called_at: NOW - 40 * DAY }),
    doc(8, 'copies', { content_variants: 2, locations: [1, 2, 3].map((i) => ({ id: 80 + i, file_path: `/w/${i}/SKILL.md`, work_copy: i === 3 })) }),
  ], [hit('push', 1, 5)]);
  it('안 불린 문서는 손댈 수 있는 것부터이고, 이틀 된 문서는 넣지 않는다. 설명이 비었어도 불렸으면 잘 불린 문서다', () => {
    expect(names(neverRows(data, NOW))).toEqual(['never:copies', 'never:blank', 'never:older', 'never:old']);
    expect(names(goodRows(data, NOW))).toEqual(['good:used', 'good:some', 'good:called']);
  });
  it('번호로 열면 묶음이 정해진다. 목록에 없는 새 문서도, 접힌 사본의 번호도 열린다', () => {
    const at = (id: string): string => { const row = docOf(data, id, NOW); return `${groupOfDoc(row)}:${row?.kind}`; };
    expect(['1', '3', '5', '82', '999'].map(at)).toEqual(['fix:rule', 'never:fresh', 'good:good', 'never:never', 'fix:undefined']);
  });
  it('이름이 같은 에이전트와 스킬은 종류를 붙여 가른다', () => {
    const twins = health([doc(1, 'designer', { kind: 'agent' }), doc(2, 'designer'), doc(3, 'solo')]);
    expect(neverRows(twins, NOW).map((r) => words()(r).name)).toEqual(['designer 에이전트', 'designer 스킬', 'solo']);
  });
  it('경로는 작업 복사본을 빼고 복사한다', () => {
    const copy = vi.fn();
    const w = words({ act: { copy } })(neverRows(data, NOW)[0]);
    expect(w.detail.todo).toContain('2곳');
    w.detail.action?.run();
    expect(copy).toHaveBeenCalledWith('8', '/w/1/SKILL.md\n/w/2/SKILL.md');
  });
  it('전에 불린 문서를 한 번도 안 불렸다고 하지 않는다', () => {
    const [, , older, old] = neverRows(data, NOW).map(words());
    expect([older.detail.head, old.detail.head]).toEqual(['요즘 안 불립니다', '오랫동안 한 번도 안 불렸습니다']);
    expect([lead(older), lead(old)]).toEqual(['마지막으로 불린 날은 11월 22일입니다.', '처음 본 날은 90일 전입니다.']);
  });
  it('가장 많이 쓰는 프로젝트는 알 때만 말한다', () => {
    const [used, some] = goodRows(data, NOW);
    expect(lead(words()(used))).toBe('30일 동안 41번 불렸습니다.');
    expect(lead(words({ topProject: 'shop' })(used))).toBe('30일 동안 41번 불렸고, shop 에서 가장 많이 씁니다.');
    expect(words()(some).detail.head).toBe('가끔 불립니다');
  });
});

it('늘 실리는 규칙은 이름이 갈릴 때까지 폴더를 붙인다', () => {
  const rows = loadRows(['/w/shop/CLAUDE.md', '/w/blog/CLAUDE.md', '/w/shop/.claude/rules/style.md'].map((path) => ({ path, sessions: 41, since: NOW - 4 * DAY })));
  expect(rows.map((r) => r.name)).toEqual(['shop/CLAUDE.md', 'blog/CLAUDE.md', 'style.md']);
  expect(lead(words()(rows[0]))).toBe('12월 28일부터 대화 41개에 실렸습니다.');
});

describe('고친 뒤', () => {
  const data = health(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x, i) => doc(i + 1, x)), [], ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => rule(x)));
  const rows = afterRows(ruledDocs(data), { 1: effect({ status: 'waiting', days_left: 9 }), 2: effect({}, 4, 0), 3: effect({}, 4, 3), 4: null, 5: effect({ status: 'trimmed' }), 6: effect({}, 2, 2) });
  it('아직 지나치는 것이 먼저다. 고친 적이 없거나 영영 견줄 수 없는 문서는 뺀다', () => expect(names(rows)).toEqual(['after:c', 'after:f', 'after:b', 'after:a']));
  it('줄었으면 줄었다고, 그대로면 아직이라고, 없으면 지켜진다고 한다', () => {
    expect(rows.map((r) => words()(r).why)).toEqual(['나아짐', '아직 지나침', '잘 지켜짐', '세는 중']);
    expect(lead(words()(rows[0]))).toBe('고치기 전 14일에는 4번, 고친 뒤 14일에는 3번 지나쳤습니다.');
    expect(words()(rows[3]).detail.todo).toBe('9일 뒤에 결과가 나옵니다.');
  });
  it('0번이라고 쓰지 않는다', () => {
    for (const [before, after] of [[0, 0], [0, 3], [4, 0]]) expect(lead(words()({ ...rows[0] as AfterRow, effect: effect({}, before, after) }))).not.toMatch(/(^|\D)0번/);
  });
});

it('도구는 많이 쓴 것부터이고, 실패한 만큼만 말한다', () => {
  const rows = toolRows([{ tool_name: 'Read', call_count: 2444, error_count: 24 }, { tool_name: 'Bash', call_count: 2838, error_count: 43, p50_duration_ms: 210 }, { tool_name: 'Web', call_count: 10, error_count: 3 }, { tool_name: 'None', call_count: 0 }, { tool_name: 'Edit', call_count: 5, p50_duration_ms: 20 },
    { tool_name: 'Skill(push)', call_count: 9 }, { tool_name: 'mcp__a-b__get_page', call_count: 1 }]);
  expect(rows.map((r) => `${r.name}:${r.fails}`)).toEqual(['Bash:sometimes', 'Read:rarely', 'Web:often', 'Edit:rarely', 'get_page:rarely']);
  expect(code(words()(rows[4]))).toBe('mcp__a-b__get_page');
  expect(lead(words()(rows[0]))).toBe('30일 동안 2,838번 가운데 43번 실패했습니다. 보통 0.2초 걸립니다.');
  expect(lead(words()(rows[3]))).toBe('30일 동안 5번 썼고 실패한 적이 없습니다.');
});
it.each([['ko', 210, '0.2초'], ['en', 12_400, '12 seconds'], ['ja', 210, '0.2秒'], ['ko', 180_000, '3분']])('걸린 시간 %s %i', (lang, ms, text) => expect(spanText(ms, lang)).toBe(text));

describe('모든 줄의 말', () => {
  const SECRET = '비밀';
  const path = `/w/${SECRET}/SKILL.md`;
  const data = health([
    doc(1, 'push'), doc(2, 'deploy', { calls: 9, real_path: path, locations: [{ id: 2, file_path: path }] }),
    doc(3, 'old', { real_path: path, locations: [{ id: 3, file_path: path }, { id: 4, file_path: `${path}2` }], content_variants: 2 }), doc(5, 'new', { first_seen_at: NOW, real_path: path }),
  ], [hit('push', 15, 9)], [rule('push', `/w/${SECRET}.md`, { sentence: `${SECRET} 문장`, signatures: [`${SECRET} push`] })]);
  const rows: DocsRow[] = [
    ...ruleRows(data), ...askRows([repeat('a', [ask(`${SECRET} 부탁`)]), repeat('b', [ask(`${SECRET} 말`)], 'deploy')], data, new Set()),
    ...neverRows(data, NOW), ...goodRows(data, NOW), docOf(data, '5', NOW)!, ...loadRows([{ path, sessions: 3, since: NOW }]),
    ...afterRows(data.overview!.docs, { 1: effect({}, 2, 2), 2: effect({ status: 'short' }), 3: effect({ status: 'waiting', days_left: 1 }) }), ...toolRows([{ tool_name: 'Bash', call_count: 10, error_count: 5 }]),
  ];
  it.each(LANGS)('%s: 빠진 말이 없고 덜 보인다', (lang) => {
    expect(new Set(rows.map((r) => r.kind)).size).toBe(10);
    for (const w of rows.map(words({ lang }))) {
      expect(w.name && w.why && w.detail.head).toBeTruthy();
      expect(allText(w)).not.toContain('{{');
    }
  });
  it('가리면 부탁·문장·명령·경로가 어디에도 없고, 원문을 주는 단추를 누를 수 없다', () => {
    for (const row of rows) {
      const w = words({ masked: true })(row);
      expect(allText(w)).not.toContain(SECRET);
      if (row.kind !== 'tool' && row.kind !== 'unread') expect(w.detail.action?.disabled ?? true).toBe(true);
    }
  });
  it('자세히의 원문은 가리지 않을 때만 그대로다', () => expect(code(words()(ruleRows(data)[0]))).toBe(`${SECRET} 문장`));
});
