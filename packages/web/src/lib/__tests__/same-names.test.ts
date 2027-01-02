/** same-names.test.ts — 앞 글이 같은 대화를 시작한 때로 가른다. 이름은 모두 지어냈다 */
import { expect, it } from 'vitest';
import { apart, type NamedTalk } from '../same-names';

const NOW = Date.UTC(2027, 0, 1, 12); // 시험은 UTC 로 돈다
const MINUTE = 60_000, DAY = 86_400_000;
const LONG = '회의록을 읽고 할 일을 표로 정리해 주세요. 끝나면 알려 주세요'; // 앞 20자가 넘는다
const say = (lang: string) => (when: string) => ({ ko: `${when} 시작`, en: `Started ${when}`, ja: `${when} 開始`, zh: `${when} 开始` })[lang]!;
const talk = (id: string, over: Partial<NamedTalk> = {}): NamedTalk => ({ id, name: LONG, project: '가나', startedAt: NOW, ...over });
const words = (talks: NamedTalk[], lang = 'ko') => Object.fromEntries(apart(talks, NOW, lang, say(lang)));

it('앞 20자가 같은 줄에만 붙는다. 뒤가 달라도 붙고, 앞이 다르면 그대로다', () => {
  expect(words([
    talk('a', { startedAt: NOW - 40 * MINUTE }),
    talk('b', { name: `${LONG} 둘째`, startedAt: NOW - 20 * MINUTE }),
    talk('c', { name: '가을 소식지 마무리' }),
    talk('d', { name: LONG.slice(0, 19) }),
  ])).toEqual({ a: '11:20 시작', b: '11:40 시작' });
  expect(words([talk('a'), talk('c', { name: '가을 소식지 마무리' })])).toEqual({});
});

it('짧아도 이름이 모두 같으면 붙는다', () => {
  expect(words([talk('a', { name: '안녕', startedAt: NOW - MINUTE }), talk('b', { name: '안녕' })])).toEqual({ a: '11:59 시작', b: '12:00 시작' });
});

it.each([
  ['ko', '11:20 시작', '12월 30일 12:00 시작'],
  ['en', 'Started 11:20 AM', 'Started Dec 30, 12:00 PM'],
  ['ja', '11:20 開始', '12月30日 12:00 開始'],
  ['zh', '11:20 开始', '12月30日 12:00 开始'],
])('%s: 오늘 시작했으면 시각, 아니면 날짜와 시각', (lang, today, before) => {
  const got = words([talk('a', { startedAt: NOW - 40 * MINUTE }), talk('b', { startedAt: NOW - 2 * DAY })], lang);
  expect([got.a, got.b].map((x) => x.replace(/\s/g, ' '))).toEqual([today, before]);
});

it('시각까지 같으면 프로젝트 이름을 더한다. 시각이 다른 줄에는 더하지 않는다', () => {
  expect(words([talk('a'), talk('b', { project: '다라' }), talk('c', { startedAt: NOW - MINUTE })])).toEqual({
    a: '12:00 시작 · 가나', b: '12:00 시작 · 다라', c: '11:59 시작',
  });
});

it('프로젝트까지 같으면 초를 적어 다섯이 모두 다르게 읽힌다', () => {
  const got = words(Array.from({ length: 5 }, (_, i) => talk(`t${i}`, { startedAt: NOW + i * 1000 })));
  expect(got.t1).toBe('12:00:01 시작 · 가나');
  expect(new Set(Object.values(got)).size).toBe(5);
});

it('시작한 때를 모르면 프로젝트만 적고, 그것도 모르면 붙이지 않는다', () => {
  expect(words([talk('a', { startedAt: null }), talk('b', { startedAt: null, project: null })])).toEqual({ a: '가나' });
});
