/** trim-values.test.ts — 「다듬기」의 글, 가지와 잎, 이름표의 자리. 값은 모두 지어낸 것이다(test-support/trim-fixture). */
import { describe, expect, it } from 'vitest';
import type { Trim, TrimDone, TrimItem } from '@spyglass/types';
import { docsView } from '../../../../lib/docs-path';
import { LANGS, loadLocale, type Lang } from '../../../../test-support/locales';
import { trimAfter, trimNone, trimTwelve, trimUsual, trimWanted, trimYoung } from '../../../../test-support/trim-fixture';
import { panels } from '../../../../components/panels/list';
import { TRIM_PANELS } from '../panel-ids';
import { placeLabels, type Label } from '../place-labels';
import { isDrawn, keysOf, specOf, standing, type TreeTwig } from '../tree-spec';
import { askOf, cutOf, gainOf, leadOf, placeText, restoreOf, stateOf, twigWords, whyOf } from '../trim-words';
import { withPut } from '../use-trim';

const NOW = new Date('2026-05-20T00:00:00').getTime();
const say = (lang: Lang) => (key: string, vars: Record<string, unknown> = {}): string => {
  const words = loadLocale(lang, 'ui');
  const id = key.replace(/^ui:/, '');
  const text = (vars.count === 1 ? words[`${id}_one`] : undefined) ?? words[id];
  if (text === undefined) throw new Error(`없는 글: ${lang} ${id}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => { if (!(name in vars)) throw new Error(`빈칸: ${id} ${name}`); return String(vars[name]); });
};
const ko = say('ko');
const open = { masked: false, path: String, input: String, content: String } as Parameters<typeof whyOf>[1];
const item = (trim: Trim, kind: TrimItem['kind']): TrimItem => trim.items.find((i) => i.kind === kind)!;
const done = (trim: Trim, how: TrimDone['how']): TrimDone => trim.done.find((d) => d.how === how)!;
const twigs = (trim: Trim, kind: string, shown = trim.items.map((i) => i.key)): TreeTwig[] => specOf(trim, new Set(shown), NOW).limbs.find((l) => l.kind === kind)!.twigs;

describe('복사하는 글', () => {
  it.each(LANGS)('%s: 모든 후보와 되돌리기에 빈칸이 남지 않는다', (lang) => {
    const t = say(lang);
    for (const i of trimTwelve.items) {
      const ask = askOf(t, i);
      expect(ask === null).toBe(i.session_id !== null);
      expect(ask ?? '').not.toMatch(/\{\{|undefined|null/);
      expect(`${whyOf(t, open, i, trimTwelve.since)} ${gainOf(t, i)?.value ?? ''}`).not.toMatch(/\{\{|undefined|null|NaN/);
    }
    for (const d of trimWanted.done) expect(restoreOf(t, d) ?? '').not.toMatch(/\{\{|undefined|null/);
  });
  it('사용되지 않은 문서는 지우지 말고 같은 종류의 보관 폴더로 옮기고, 부르는 곳이 있으면 멈추라고 한다', () => {
    const ask = askOf(ko, item(trimUsual, 'unused-doc'))!;
    expect(ask).toContain('「compost-guide」(~/.claude/skills/compost-guide/SKILL.md)');
    expect(ask).toContain('지우지 말고 `~/.claude/archive/skills/`');
    expect(ask).toContain('있으면 옮기지 말고');
  });
  it('프로젝트의 .claude 안은 프로젝트에서부터, 밖은 ~ 에서부터 적는다', () => {
    expect(placeText('/Users/me/garden/.claude/rules/a.md')).toBe('.claude/rules/a.md');
    expect(placeText('/home/me/.claude/skills/a/SKILL.md')).toBe('~/.claude/skills/a/SKILL.md');
    expect(placeText('/Users/me/garden/CLAUDE.md')).toBe('~/garden/CLAUDE.md');
  });
  it('되돌리기: 스킬은 폴더째, 끈 서버는 자리를 몰라도 낸다. 옮긴 자리를 모르는 문서와 겹친 문장은 내지 않는다', () => {
    const moved = done(trimAfter, 'moved');
    expect(restoreOf(ko, moved)).toContain('`~/.claude/archive/skills/old-planner` 에 있는 것을 원래 자리인 `~/.claude/skills/old-planner`');
    expect(restoreOf(ko, { ...moved, to: null })).toBeNull();
    expect(restoreOf(ko, done(trimAfter, 'unloaded'))).toContain('tide-table');
    expect(restoreOf(ko, done(trimAfter, 'sentences_cut'))).toBeNull();
  });
});

describe('까닭과 양', () => {
  it('재지 못한 것에는 양이 없다', () => {
    expect(gainOf(ko, trimUsual.items.find((i) => i.name === 'frost-watch')!)).toBeNull();
    expect(gainOf(ko, item(trimUsual, 'unused-tool'))).toEqual({ value: '약 2,400 토큰', what: '요청마다 줄일 수 있는 양' });
  });
  it('겹친 문장의 까닭은 이 문서가 아닌 쪽을 가리킨다', () => {
    const rule = item(trimUsual, 'repeated-rule') as Extract<TrimItem, { kind: 'repeated-rule' }>;
    const [first, second] = rule.why.places;
    expect(whyOf(ko, open, { ...rule, place: first }, trimUsual.since)).toContain('「watering.md」');
    expect(whyOf(ko, open, { ...rule, name: 'watering.md', place: second }, trimUsual.since)).toContain('「CLAUDE.md」');
  });
  it('오늘 나온 문제를 재발 없음이라고 하지 않는다', () => {
    const twig = trimUsual.branches.find((b) => b.kind === 'problem')!.docs[0];
    expect(twigWords(ko, 'problem', { ...twig, days_30: 0 })).toBe('오늘 재발함');
    expect(twigWords(ko, 'problem', { ...twig, days_30: 3 })).toBe('3일째 재발 없음');
  });
  it('이름 안의 줄바꿈이 복사하는 글의 줄을 가르지 않는다', () => {
    expect(askOf(ko, { ...item(trimUsual, 'unused-tool'), name: 'weather\n\nstation' })).toContain('weather station');
  });
  it('긴 대화는 컨텍스트 사용률, 대기하는 대화는 대기한 날과 메모리', () => {
    expect(gainOf(ko, item(trimUsual, 'slow-hook'))?.value).toMatch(/^모두 3/);
    const long = item(trimUsual, 'long-talk') as TrimItem & { kind: 'long-talk' };
    expect(gainOf(ko, long)?.value).toBe('컨텍스트 86% 사용');
    expect(gainOf(ko, { ...long, why: { full: .41, basis: { max: 1_000_000, why: 'model' } } })?.value).toMatch(/^모델 한도 .+ 중 41%$/);
    expect(whyOf(ko, open, item(trimUsual, 'idle-talk'), trimUsual.since)).toContain('3일째 대기 중');
    expect(gainOf(ko, item(trimUsual, 'idle-talk'))?.value).toContain('메모리');
  });
  it('하루가 안 된 대기는 날이 아니라 기준의 시간을 적는다', () => {
    const idle = item(trimUsual, 'idle-talk') as Extract<TrimItem, { kind: 'idle-talk' }>;
    for (const lang of LANGS) expect(whyOf(say(lang), open, { ...idle, why: { ...idle.why, days: 0 } }, trimUsual.since)).toMatch(/^(3시간 넘게|Idle for over 3 hours|3時間以上|已空闲超过 3小时)/);
  });
  it('겹친 문장을 줄인 것은 줄어든 양만 있고 날을 세지 않는다', () => {
    const cut = done(trimAfter, 'sentences_cut');
    expect([stateOf(ko, cut), cutOf(cut)]).toEqual([null, '−60']);
    expect(stateOf(ko, done(trimAfter, 'moved'))).toBe('4일째 다시 찾지 않음');
    expect(stateOf(ko, done(trimAfter, 'unloaded'))).toBe('14일 동안 다시 찾지 않음');
  });
  it('화면의 글에 「꽃」, 「열매」, 「마른 가지」가 없다', () => {
    const mine = Object.entries(loadLocale('ko', 'ui')).filter(([k]) => k.startsWith('trim.'));
    expect(mine.length).toBeGreaterThan(50);
    expect(mine.filter(([, v]) => /꽃|열매|마른 가지/.test(v))).toEqual([]);
  });
});

describe('머리', () => {
  it.each([
    ['다시 찾은 것이 먼저다', trimWanted, '다시 필요해 보이는 것 1개'],
    ['다듬을 것', trimTwelve, '다듬을 것 12개'],
    ['다듬을 것이 없고 다듬은 것이 있다', { ...trimAfter, items: [] }, '약 2,860 토큰 줄었습니다'],
    ['줄어든 양을 모른다', { ...trimAfter, items: [], saved: null }, '다듬은 것 3개'],
    ['30일이 안 됐고 후보가 없다', { ...trimYoung, items: [] }, '기록을 모으는 중입니다'],
    ['세는 중에는 없다고 하지 않는다', { ...trimNone, waiting: true }, '지난 기록에서 찾는 중입니다'],
    ['세지 못했으면 없다고 하지 않는다', { ...trimNone, gap: 'failed' as const }, '기록을 읽지 못했습니다'],
    ['읽지 못한 문서가 있어도 없다고 하지 않는다', { ...trimNone, gap: 'unread' as const }, '읽지 못한 문서가 있습니다'],
    ['없음', trimNone, '다듬을 것이 없습니다'],
  ])('%s', (_, trim, title) => expect(leadOf(ko, trim).title).toBe(title));
  it('더한 것의 수에는 크기를 잰 것만 센다', () => {
    const [first, ...rest] = trimAfter.done;
    expect(leadOf(ko, { ...trimAfter, items: [] }).sub).toBe('다듬은 것 3개를 더한 양입니다');
    expect(leadOf(ko, { ...trimAfter, items: [], done: [{ ...first, before: null }, ...rest] }).sub).toBe('다듬은 것 2개를 더한 양입니다');
  });
});

describe('가지와 잎', () => {
  it('이름이 아니라 key 로 잇는다', () => {
    const [first, second] = [item(trimUsual, 'unused-doc'), { ...item(trimUsual, 'unused-doc'), key: 'unused-doc:command:compost-guide' }];
    const twig = { name: first.name, days: 0, days_30: 0, bloomed: false, done: null };
    const trim: Trim = { ...trimUsual, items: [second], branches: [{ kind: 'skill', docs: [{ ...twig, key: 'skill', item: first.key }, { ...twig, key: 'command', item: second.key }] as never }] };
    expect(twigs(trim, 'skill').map((w) => [w.id, w.pick, w.look])).toEqual([['skill', null, null], ['command', second.key, 'bare']]);
  });
  it('규칙은 늘 잎 열둘이고 날 수를 말하지 않는다. 나머지는 최근 30일의 날만큼이다', () => {
    const rule = twigs(trimNone, 'rule');
    expect(rule.every((w) => w.leaves === 12 && w.look === null)).toBe(true);
    expect(twigWords(ko, 'rule', rule[0].twig!)).toBeNull();
    for (const w of twigs(trimNone, 'skill')) expect(w.leaves).toBe(w.twig!.days_30);
  });
  it('시간을 초과한 훅은 도구의 가지에 달린다', () => {
    expect(twigs(trimUsual, 'tool').find((w) => w.pick === item(trimUsual, 'slow-hook').key)?.look).toBe('heavy');
    expect(keysOf(specOf(trimUsual, new Set(trimUsual.items.map((i) => i.key)), NOW), trimUsual)).toContain('both');
  });
  it('다섯 밖의 후보는 묶은 가지에 들고 수는 그대로다', () => {
    const shown = trimTwelve.items.slice(0, 5).map((i) => i.key);
    const skill = specOf(trimTwelve, new Set(shown), NOW).limbs.find((l) => l.kind === 'skill')!;
    const all = trimTwelve.branches.find((b) => b.kind === 'skill')!.docs.length;
    expect(skill.twigs.filter((w) => w.look === 'bare').every((w) => shown.includes(w.pick!))).toBe(true);
    expect([skill.count, skill.twigs.filter((w) => w.rest === 0).length + skill.twigs.at(-1)!.rest]).toEqual([all, all]);
  });
  it('고른 것은 묶지 않는다. 이미 보이는 것이면 가지의 차례와 자리가 그대로다', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ ...item(trimUsual, 'unused-doc'), key: `unused-doc:skill:s${i}`, name: `s${i}` }));
    const docs = items.map((i) => ({ key: `skill:${i.name}`, name: i.name, days: 0, days_30: 0, bloomed: false, item: i.key, done: null }));
    const trim: Trim = { ...trimNone, items, branches: [{ kind: 'skill', docs }] };
    const ids = (near?: string) => specOf(trim, new Set(items.map((i) => i.key)), NOW, { near }).limbs[0].twigs.map((w) => w.id);
    expect(ids(items[3].key)).toEqual(ids());
    expect(ids(items[10].key)).toEqual([...ids().slice(0, 7), 'skill:s10', 'skill rest']);
    const talks = items.map((i) => ({ session_id: i.name, name: i.name, state: 'long' as const }));
    const long = { ...trim, talks, items: talks.map((t) => ({ ...item(trimUsual, 'long-talk'), key: `long-talk:${t.session_id}`, session_id: t.session_id })) } as Trim;
    expect(specOf(long, new Set(), NOW, { near: 'long-talk:s10' }).shoots.map((s) => s.id)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's10']);
  });
  it('묶은 가지의 잎은 든 것들의 평균이다. 모두 사용되지 않았으면 없다', () => {
    const many = (days: (i: number) => number): Trim => ({ ...trimNone, branches: [{ kind: 'skill', docs: Array.from({ length: 12 }, (_, i) => ({ key: `skill:${i}`, name: `s${i}`, days: 1, days_30: days(i), bloomed: false, item: null, done: null })) }] });
    const leaves = (trim: Trim) => { const last = twigs(trim, 'skill').at(-1)!; return [last.rest, last.leaves]; };
    expect(leaves(many(() => 0))).toEqual([4, 0]);
    expect(leaves(many((i) => (i < 8 ? 30 : i)))).toEqual([4, 10]);
  });
  it('꽃의 풀이는 재발하지 않은 문제와 다시 찾지 않은 것을 가른다', () => {
    const calm = (trim: Trim) => keysOf(specOf(trim, new Set(), NOW), trim).filter((k) => k.startsWith('calm'));
    const noProblems = { ...trimAfter, branches: trimAfter.branches.filter((b) => b.kind !== 'problem') };
    expect([trimUsual, noProblems, trimAfter].map(calm)).toEqual([['calm'], ['calm-done'], ['calm-both']]);
  });
  it('무거운 가지의 풀이는 그 가지가 가리키는 것만 말한다', () => {
    const items = trimUsual.items.filter((i) => i.kind === 'slow-hook');
    const trim = { ...trimAfter, items, branches: [...trimAfter.branches.filter((b) => b.kind !== 'tool'), { ...trimAfter.branches.find((b) => b.kind === 'tool')!, docs: [...trimAfter.branches.find((b) => b.kind === 'tool')!.docs.filter((d) => d.item === null), { key: items[0].key, name: items[0].name, days: null, days_30: null, bloomed: false, item: items[0].key, done: null }] }] };
    expect(keysOf(specOf(trim, new Set(items.map((i) => i.key)), NOW), trim)).toEqual(expect.arrayContaining(['hook']));
    expect(keysOf(specOf(trim, new Set(items.map((i) => i.key)), NOW), trim)).not.toContain('both');
  });
  it('그림의 수와 글의 수가 같다. 옮기거나 끈 것은 세지 않는다', () => {
    for (const { kind, count } of specOf(trimAfter, new Set(), NOW).limbs) expect(count).toBe(standing(trimAfter, trimAfter.branches.find((b) => b.kind === kind)!).length);
    expect(standing(trimAfter, trimAfter.branches.find((b) => b.kind === 'skill')!).some((d) => d.name === 'old-planner')).toBe(false);
  });
  it('제목의 문서와 도구의 수는 규칙, 스킬, 도구 가지의 수를 더한 것이다', () => {
    for (const trim of [trimUsual, trimNone, trimYoung, trimTwelve, trimAfter, trimWanted]) {
      expect(trim.start.docs).toBe(specOf(trim, new Set(), NOW).limbs.filter((l) => l.kind !== 'problem').reduce((sum, l) => sum + l.count, 0));
    }
  });
  it('14일이 지난 것에만 꽃이 피고, 겹친 문장을 줄인 것에는 피지 않는다. 전의 모습은 다듬기 전의 가지다', () => {
    const look = (before: boolean) => Object.fromEntries(specOf(trimAfter, new Set(), NOW, { before }).limbs.flatMap((l) => l.twigs).filter((w) => trimAfter.done.some((d) => d.key === w.pick)).map((w) => [done(trimAfter, trimAfter.done.find((d) => d.key === w.pick)!.how).how, w.look]));
    expect(look(false)).toEqual({ moved: 'cut', sentences_cut: 'cut', unloaded: 'grown' });
    expect(look(true)).toEqual({ moved: 'bare', sentences_cut: 'twist', unloaded: 'heavy' });
  });
  it('제외한 대화는 여느 대화처럼 그린다', () => {
    const long = item(trimUsual, 'long-talk');
    const trim = withPut(trimUsual, { [long.key]: true });
    expect(specOf(trim, new Set(), NOW).shoots.find((s) => s.id === long.session_id)).toMatchObject({ pick: null, look: 'normal' });
    expect(trim.excluded.map((i) => i.key)).toContain(long.key);
  });
});

describe('고른 것은 늘 그림에 있다', () => {
  it('같은 문장이 문서 셋에 있으면 짝이 셋이다. 가지를 나눠 쓰는 짝을 골라도 그 가지가 그것이 된다', () => {
    const items = ['ab', 'ac', 'bc'].map((pair) => ({ ...item(trimUsual, 'repeated-rule'), key: `repeated-rule:${pair}` }));
    const rule = (key: string, own: string, also?: string[]) => ({ key: `rule:${key}`, name: 'CLAUDE.md', days: null, days_30: null, bloomed: false, item: `repeated-rule:${own}`, also, done: null });
    const trim: Trim = { ...trimNone, items, branches: [{ kind: 'rule', docs: [rule('a', 'ab', ['repeated-rule:ac']), rule('b', 'ab', ['repeated-rule:bc']), rule('c', 'ac', ['repeated-rule:bc'])] }] };
    for (const { key } of items) expect(isDrawn(specOf(trim, new Set([key]), NOW, { near: key }), key)).toBe(true);
  });
});

describe('잎의 풀이', () => {
  const only = (...kinds: string[]) => { const trim = { ...trimUsual, branches: trimUsual.branches.filter((b) => kinds.includes(b.kind)) }; return keysOf(specOf(trim, new Set(), NOW), trim).filter((k) => k.startsWith('leaf')); };
  it('사용된 날과 재발하지 않은 날을 가려 적는다. 규칙의 잎은 날이 아니라 적지 않는다', () => {
    expect([only('rule'), only('rule', 'skill'), only('tool'), only('rule', 'problem'), only('rule', 'skill', 'tool', 'problem')]).toEqual([[], ['leaf'], ['leaf'], ['leaf-calm'], ['leaf-both']]);
  });
});

describe('이름표의 자리', () => {
  it('한 줄로 설 빈자리가 없을 때만 두 줄이 된다', () => {
    const at = new Map([['#skill', [300, 200] as const]]);
    const label: Label = { id: '#skill', width: 160, height: 20, far: 110, limb: true, split: { width: 90, height: 40 } };
    const room = (right: number) => ({ left: 200, right, top: 60, bottom: 420, lead: { right: 0, bottom: 0 } });
    expect(placeLabels([label], { at, busy: [] }, room(700))[0]).toMatchObject({ split: false, width: 160, height: 20 });
    expect(placeLabels([label], { at, busy: [] }, room(320))[0]).toMatchObject({ split: true, width: 90, height: 40 });
    expect(placeLabels([{ ...label, split: undefined }], { at, busy: [] }, room(320))).toEqual([]);
  });
  it('서로, 머리의 글, 창의 끝과 겹치지 않는다', () => {
    const at = new Map(Array.from({ length: 9 }, (_, i) => [`${i}`, [380 + (i % 3) * 30, 200 + Math.floor(i / 3) * 24] as const]));
    const labels: Label[] = [...at.keys()].map((id) => ({ id, width: 120, height: 26, far: 130 }));
    const room = { left: 200, right: 700, top: 60, bottom: 420, lead: { right: 360, bottom: 180 } };
    const placed = placeLabels(labels, { at, busy: [] }, room);
    expect(placed.length).toBeGreaterThan(5);
    for (const [i, a] of placed.entries()) {
      expect(a.x >= room.left && a.x + a.width <= room.right && a.y >= room.top && a.y + a.height <= room.bottom).toBe(true);
      expect(a.x < room.lead.right && a.y < room.lead.bottom).toBe(false);
      for (const b of placed.slice(i + 1)) expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
    }
  });
});

describe('보기의 주소와 패널', () => {
  it.each([['/docs', '', 'list'], ['/docs/', '?view=trim', 'trim'], ['/docs', '?view=x', 'list'], ['/docs/12', '?view=trim', null], ['/docs', '?again=a', null], ['/docs', '?hooks=1', null]])('%s%s', (path, search, view) => expect(docsView(path, search)).toBe(view));
  it('그림이 켜는 패널이 목록에 있다', () => expect(panels.filter((p) => p.scenes.includes('trim')).map((p) => p.id)).toEqual([TRIM_PANELS.todo, TRIM_PANELS.done]));
});
