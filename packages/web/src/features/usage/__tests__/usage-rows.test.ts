/** usage-rows.test.ts — 조회의 답이 「사용량」의 줄과 문장이 되는 규칙 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ContextBasis } from '@spyglass/types';
import { i18next } from '../../../lib/i18n';
import type { PrivacyAlias } from '../../../lib/privacy-alias';
import { msg } from '../../../test-support/locales';
import { usageRows, type T, type UsageData, type UsageDetail, type UsageId } from '../usage-rows';

const t: T = (key, vars = {}) => (msg('ko', key) ?? `없는 문구 ${key}`).replace(/\{\{(\w+)\}\}/g, (_, v: string) => String(vars[v]));
const plain = (masked: boolean): PrivacyAlias => {
  const hide = (word: string) => (v: string | null | undefined): string => (masked ? word : v ?? '');
  return { masked, input: hide('입력 가림'), path: hide('경로 가림'), content: hide('내용 가림'), session: (_, v) => hide('세션')(v), project: (n, v) => hide(`프로젝트 ${n}`)(v) };
};
const NOW = new Date(2027, 0, 1, 20).getTime();
const NONE: UsageData = { today: null, asks: null, models: null, talks: null, week: null, blocked: null, limits: null, calls: null, failedUnread: false };
const rows = (data: Partial<UsageData>, masked = false) => usageRows({ ...NONE, ...data }, { t, locale: 'ko', privacy: plain(masked), now: NOW });
const one = (id: UsageId, data: Partial<UsageData>, masked = false): { name: string; why: string } & UsageDetail => {
  const row = rows(data, masked).find((r) => r.id === id)!;
  return { name: row.name, why: row.why, ...row.detail! };
};

const day = (weight: number) => ({ dayStart: 0, weight, tokens: 0, sessions: 1 });
const today = (over: object = {}) => ({ weight: 8_200_000, tokens: 1, typicalWeight: 10_300_000, ratio: 0.8, daysOfHistory: 14, days: [day(3), day(8)], topSessions: [], ...over });
const ask = (over: object = {}) => ({ requestId: 'r', sessionId: 's6', turnId: 't1', name: '회의록 요약', ask: '회의록을 모아 줘', worker: false, from: null, at: NOW, share: 0.31, calls: 4, rereadShare: 0.65, ...over });
type Ask = ReturnType<typeof ask>;
/** mine 을 주지 않으면 맨 위가 내 부탁이다. */
const asks = (top?: Ask, mine: Ask | null = top ?? null) => ({ weight: 1, rows: top ? [top] : [], mine });
const work = (over: object = {}): Ask => ask({ requestId: 'w', sessionId: 's9', turnId: 't9', worker: true, name: null, ask: null, share: 0.4, rereadShare: 0, ...over });

// 토큰의 수는 화면의 언어로 적는다(40만)
beforeAll(async () => { await i18next.changeLanguage('ko'); });

describe('목록', () => {
  it('하나라도 읽는 중이면 모두 제자리에 세워 두고, 다 읽은 뒤에 값이 없는 줄을 한 번에 뺀다', () => {
    const reading = rows({ week: undefined, asks: asks(ask()) });
    expect(reading.map((r) => r.id)).toEqual(['today', 'top', 'full', 'week', 'limit', 'requests']);
    expect(reading.filter((r) => r.detail).map((r) => r.id)).toEqual(['top']);
    expect(rows({ asks: asks(ask()) }).map((r) => r.id)).toEqual(['top']);
  });
});

describe('오늘', () => {
  it.each([[0.8, '적게'], [0.95, '평소만큼'], [1.1, '평소만큼'], [1.3, '많이']])('평소의 %s배면 「%s」', (ratio, word) => {
    expect(one('today', { today: today({ ratio }) }).head).toContain(word);
  });
  it('견줄 날이 모자라면 비교하지 않는다', () => {
    const d = one('today', { today: today({ ratio: null, typicalWeight: null }) });
    expect([d.head, d.why, d.more!.lead, d.bars!.usual]).toEqual(['오늘 쓴 양입니다', '8.2M', '오늘 8.2M 입니다.', undefined]);
  });
  it('한 부탁이 20% 이상일 때만 그 몫을 말한다. 단추는 부탁이 있으면 늘 있다', () => {
    expect(one('today', { today: today(), asks: asks(ask({ share: 0.2 })) }).todo).toBe('오늘 쓴 양의 20%가 부탁 하나에 들었습니다.');
    const small = one('today', { today: today(), asks: asks(ask({ share: 0.19 })) });
    expect([small.todo, small.button]).toEqual([undefined, { label: '가장 비싼 부탁 보기', path: '/usage/top' }]);
    expect(one('today', { today: today(), asks: asks() }).button).toBeUndefined();
  });
  it('버전이 다른 같은 계열을 모아 가장 많이 쓴 모델을 말한다', () => {
    const models = [{ model: 'gpt-x', pct: 35, tone: 'other' }, { model: 'claude-opus-4-1', pct: 34, tone: 'opus' }, { model: 'claude-opus-4-5', pct: 31, tone: 'opus' }];
    expect(one('today', { today: today(), models }).more!.lead).toBe('오늘 8.2M, 평소 10.3M 입니다. 가장 많이 쓴 모델은 Opus 65%입니다.');
  });
  it('아직 쓰지 않은 날은 비교도 단추도 없다', () => {
    const d = one('today', { today: today({ weight: 0, ratio: 0 }) });
    expect([d.head, d.todo, d.button, d.more]).toEqual(['오늘은 아직 쓰지 않았습니다', undefined, undefined, undefined]);
  });
});

describe('가장 비싼 부탁', () => {
  it('친 말과 그 자리로 가는 단추. 새 대화는 다시 읽은 몫이 절반 이상일 때만 권한다', () => {
    const d = one('top', { asks: asks(ask()) });
    expect([d.why, d.say, d.button]).toEqual(['회의록 요약', '회의록을 모아 줘', { label: '지난 기록 읽기', path: '/sessions/s6/all/t1' }]);
    expect(d.todo).toContain('새 대화에서');
    expect(d.more!.lead).toBe('이 부탁이 쓴 양의 65%는 쌓인 대화를 다시 읽은 것입니다.');
    expect(one('top', { asks: asks(ask({ rereadShare: 0.49 })) }).todo).toBeUndefined();
    expect(one('top', { asks: asks(ask({ rereadShare: 0 })) }).more).toBeUndefined();
  });
  it('맡긴 일이 더 비싸도 내 부탁을 먼저 보이고, 더 비싼 일이 어느 부탁에서 나왔는지 적는다', () => {
    const d = one('top', { asks: asks(work({ from: { sessionId: 's1', turnId: 't3', ask: '보고서를 만들어 줘' } }), ask({ rereadShare: 0 })) });
    expect([d.head, d.why, d.say, d.button]).toEqual(['내가 한 부탁 가운데 오늘 가장 비쌌습니다', '회의록 요약', '회의록을 모아 줘', { label: '지난 기록 읽기', path: '/sessions/s6/all/t1' }]);
    expect(d.more!.lead).toBe('「보고서를 만들어 줘」에서 나온 일이 더 비쌌습니다. 오늘 쓴 양의 40%입니다.');
  });
  it.each([[true, '다른 대화가 맡긴 일이 더 비쌌습니다. 오늘 쓴 양의 40%입니다.'], [false, '저절로 이어진 일이 더 비쌌습니다. 오늘 쓴 양의 40%입니다.']])('시킨 부탁을 못 찾으면 지어내지 않는다(워커 %s)', (worker, lead) =>
    expect(one('top', { asks: asks(work({ worker }), ask({ rereadShare: 0 })) }).more!.lead).toBe(lead));
  it('몫이 아주 작으면 0%라고 하지 않는다', () =>
    expect(one('top', { asks: asks(work({ share: 0.004 }), ask({ rereadShare: 0, share: 0.003 })) }).more!.lead).toBe('다른 대화가 맡긴 일이 더 비쌌습니다.'));
  it('내가 한 부탁이 없는 날에는 맡긴 일을 세우고, 나온 부탁을 알 때만 글을 보인다', () => {
    const known = one('top', { asks: asks(work({ from: { sessionId: 's1', turnId: null, ask: '보고서를 만들어 줘' } }), null) });
    expect([known.head, known.why, known.say, known.button]).toEqual(['이 일이 오늘 가장 비쌌습니다', '내 부탁에서 나온 일', '보고서를 만들어 줘', { label: '지난 기록 읽기', path: '/sessions/s9/all/t9' }]);
    const unknown = one('top', { asks: asks(work(), null) });
    expect([unknown.why, unknown.say]).toEqual(['다른 대화가 맡긴 일', undefined]);
  });
});

describe('가장 길어진 대화', () => {
  const talk = (name: string, share: number, stage: 'warn' | null, basis: ContextBasis = { max: 400_000, why: 'default' }) => ({ sessionId: name, name, share, stage, basis });
  it('길다고 본 대화는 새 대화를 권하고, 그다음으로 긴 것을 말한다', () => {
    const d = one('full', { talks: [talk('요약', 0.74, 'warn'), talk('검색', 0.63, null)] });
    expect([d.head, d.why, d.say]).toEqual(['이 대화는 너무 길어졌습니다', '요약', '요약']);
    expect(d.more).toEqual({ lead: '자동 압축 기준 40만의 74%를 썼습니다. 그다음은 「검색」(컨텍스트 63% 사용)입니다.', links: [{ label: '길어진 모습 보기', path: '/sessions/%EC%9A%94%EC%95%BD/full' }] });
  });
  it('나눈 기준이 서로 다르면 저마다 무엇으로 나눴는지 말한다', () => {
    const d = one('full', { talks: [talk('요약', 0.74, 'warn', { max: 1_000_000, why: 'model' }), talk('검색', 0.63, null)] });
    expect(d.more!.lead).toBe('모델 한도 100만의 74%를 썼습니다. 그다음은 「검색」(컨텍스트 63% 사용)입니다.');
  });
  it('길지 않으면 넉넉하다고 말한다', () => {
    const d = one('full', { talks: [talk('요약', 0.36, null)] });
    expect([d.head, d.why, d.todo]).toEqual(['가장 긴 대화도 아직 넉넉합니다', '넉넉함', '자동 압축 기준 40만의 36%를 썼습니다.']);
  });
  it('이어 쓸 대화가 없으면 줄이 없다', () => expect(rows({ talks: [] })).toEqual([]));
});

describe('지난주', () => {
  const week = (weight: number, prevWeight: number | null) => ({ weight, cacheReadTokens: 0, prevWeight, days: [day(1)], projects: [{ name: 'shop-web', aliasNo: 3, weight: 1 }] });
  it('복사하는 글은 화면의 문장을 이은 것이다', () => {
    const d = one('week', { week: week(88, 100), blocked: { count: 2, prev: 5 } });
    expect([d.why, d.head, d.todo]).toEqual(['조금 줄어듦', '지난주는 그 앞 주보다 적게 썼습니다', '막힌 일도 5번에서 2번으로 줄었습니다.']);
    expect(d.button).toEqual({
      label: '지난주 요약 복사', copy: '지난주는 그 앞 주보다 12% 적게 썼습니다. 막힌 일도 5번에서 2번으로 줄었습니다. 가장 많이 쓴 프로젝트는 shop-web 입니다.',
    });
  });
  it('쓴 양과 막힌 일이 엇갈리면 「도」라고 하지 않는다. 같으면 말하지 않는다', () => {
    expect(one('week', { week: week(88, 100), blocked: { count: 6, prev: 2 } }).todo).toBe('막힌 일은 2번에서 6번으로 늘었습니다.');
    expect(one('week', { week: week(88, 100), blocked: { count: 2, prev: 2 } }).todo).toBeUndefined();
    expect(one('week', { week: week(88, 100), blocked: { count: null, prev: 2 } }).todo).toBeUndefined();
  });
  it('그 앞 주를 모르면 아무것도 견주지 않는다', () => {
    const d = one('week', { week: week(88, null), blocked: { count: 2, prev: 0 } });
    expect([d.head, d.todo, d.more!.lead]).toEqual(['지난주에 쓴 양입니다', undefined, '가장 많이 쓴 프로젝트는 shop-web 입니다.']);
  });
  it('쓰지 않은 주는 줄이 없다', () => expect(rows({ week: week(0, 10) })).toEqual([]));
});

describe('한도', () => {
  const win = (pct: number, status: string | null = null) => ({ pct, resetsAt: new Date(2027, 0, 1, 23).getTime(), status });
  const quota = (over: object) => ({
    reason: 'ok' as const, five: null, week: null, fiveState: null, weekState: null, fiveRefilledAt: null, weekRefilledAt: null, fiveFullAt: null, bind: null,
    observedAt: NOW, source: null, sources: { statusline: null, proxy: null }, count429: 0, last429At: null, ...over,
  });
  it('막힌 것이 없으면 주간을 말하고 다른 한도는 자세히에 둔다', () => {
    const d = one('limit', { limits: quota({ week: win(34), five: win(12) }) });
    expect([d.name, d.head, d.todo, d.more!.lead]).toEqual(['주간 한도', '주간 한도는 넉넉합니다', '34%를 썼고 23:00에 다시 찹니다.', '5시간 한도는 12%를 썼습니다.']);
  });
  it('80%부터는 얼마 남지 않았고, 막힌 쪽이 5시간이면 그것을 말한다', () => {
    expect(one('limit', { limits: quota({ week: win(80) }) }).head).toBe('주간 한도가 얼마 남지 않았습니다');
    const d = one('limit', { limits: quota({ week: win(40), five: win(100, 'rejected'), bind: 'five' }) });
    expect([d.name, d.head, d.todo]).toEqual(['5시간 한도', '5시간 한도를 다 썼습니다', '23:00에 다시 찹니다.']);
  });
  it('오래된 값은 「적어도」. 리셋이 지난 한도는 다시 찼다고 말한다', () => {
    expect(one('limit', { limits: quota({ week: win(34), observedAt: NOW - 16 * 60_000 }) }).todo).toContain('적어도 34%');
    expect(one('limit', { limits: quota({ weekState: 'reset' }) }).head).toBe('주간 한도가 다시 찼습니다');
    expect(one('limit', { limits: quota({ week: { ...win(95), resetsAt: NOW - 1 } }) }).head).toBe('주간 한도가 다시 찼습니다');
  });
});

describe('요청 기록', () => {
  const call = (tool: string, detail: string | null, state: 'failed' | 'done' | 'asking' = 'done') => ({ id: `${tool}${detail}`, sessionId: 's1', turnId: null, at: NOW, tool, detail, state });
  const calls = { total: 1412, failed: 7, lastFailed: call('Read', '/w/a.csv', 'failed'), rows: [call('Read', '/w/a.csv', 'failed'), call('Bash', 'bun test cart\n--watch'), call('mcp__sheet__get_rows', '{}')] };
  it('파일은 이름만, 명령은 첫 줄, 모르는 도구는 도구 이름', () => {
    const d = one('requests', { calls });
    expect(d.head).toBe('마지막 실패는 파일 읽기입니다');
    expect(d.calls!.map((c) => [c.name, c.why])).toEqual([['a.csv 읽기', '실패'], ['bun test cart', '마침'], ['get rows', '마침']]);
    expect(d.more).toEqual({ lead: '오늘 요청은 1,412번이고 그 가운데 7번 실패했습니다.', failedOnly: true });
  });
  it('골라 달라고 물은 것은 허락을 물은 것이 아니다', () => {
    const d = one('requests', { calls: { ...calls, rows: [call('AskUserQuestion', 'Q×1 어느 쪽?', 'asking'), call('Bash', 'rm a', 'asking')] } });
    expect(d.calls!.map((c) => [c.name, c.why])).toEqual([['고를 것 묻기', '골라 달라고 함'], ['rm a', '허락을 물음']]);
  });
  it('한 도구의 실패만 볼 때는 오늘이 아니라 30일을 말한다. 오늘 요청이 없어도 줄이 있다', () => {
    const ofTool = (over: object) => one('requests', { calls: null, ofTool: { tool: 'mcp__sheet__get_rows', calls: { ...calls, rows: [calls.rows[0]], ...over } } });
    expect([ofTool({}).head, ofTool({}).more]).toEqual(['get rows 도구가 실패한 요청입니다', { lead: '30일 동안 7번 실패했습니다. 마지막 1번을 보입니다.', failedOnly: true }]);
    expect(ofTool({ failed: 1 }).more!.lead).toBe('30일 동안 1번 실패했습니다.');
    expect([ofTool({ failed: 0, rows: [] }).head, ofTool({ failed: 0, rows: [] }).calls]).toEqual(['get rows 도구는 30일 동안 실패가 없습니다', undefined]);
    expect(one('requests', { calls, ofTool: { tool: 'Bash', calls: null } }).retry).toBe(true);
    expect(rows({ calls, ofTool: { tool: 'Bash', calls: undefined } }).find((r) => r.id === 'requests')!.detail).toBeNull();
  });
  it('실패가 없으면 실패만 보기도 없다', () => {
    const d = one('requests', { calls: { ...calls, failed: 0, lastFailed: null } });
    expect([d.head, d.more]).toEqual(['오늘은 실패가 없습니다', { lead: '오늘 요청은 1,412번입니다.' }]);
  });
});

it('가리면 대화 이름, 친 말, 프로젝트, 파일, 명령이 어디에도 없다', () => {
  const secret = '비밀';
  const text = JSON.stringify(rows({
    asks: asks(work({ from: { sessionId: 'a', turnId: null, ask: secret } }), ask({ name: secret, ask: secret })),
    talks: [{ sessionId: 'a', name: secret, share: 0.9, stage: 'critical', basis: { max: 1, why: 'model' } }, { sessionId: 'b', name: secret, share: 0.5, stage: null, basis: { max: 1, why: 'model' } }],
    week: { weight: 1, cacheReadTokens: 0, prevWeight: 2, days: [], projects: [{ name: secret, aliasNo: 1, weight: 1 }] },
    calls: { total: 1, failed: 0, lastFailed: null, rows: [{ id: 'x', sessionId: 's', turnId: null, at: 0, tool: 'Bash', detail: secret, state: 'done' }] },
  }, true));
  expect(text).not.toContain(secret);
});
