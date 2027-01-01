/** today-route · hit-path — 「오늘」의 주소를 만들고 읽는다. 그림에서 누른 것이 가는 곳 */
import { describe, expect, it } from 'vitest';
import { hitPath } from '../hit-path';
import { dayPath, hourPath, TODAY_ASKS_PATH, todayPlace } from '../today-route';

const AT = new Date(2027, 0, 1, 9, 30).getTime();
const NINE = new Date(2027, 0, 1, 9).getTime();
const read = (path: string) => { const [pathname, search = ''] = path.split('?'); return todayPlace(pathname, search); };

describe('「오늘」의 주소', () => {
  it('날과 시각은 그 처음부터 마지막 ms 까지다', () => {
    expect([dayPath(AT), hourPath(AT)]).toEqual(['/today/2027-01-01', '/today/2027-01-01/09']);
    expect(read(dayPath(AT))).toEqual({ kind: 'day', from: new Date(2027, 0, 1).getTime(), to: new Date(2027, 0, 2).getTime() - 1 });
    expect(read(hourPath(AT))).toEqual({ kind: 'hour', from: NINE, to: NINE + 3_599_999, talkId: null });
  });
  it('대화의 id 는 그대로 돌아온다', () => {
    expect(read(hourPath(AT, 'a/b&c'))).toMatchObject({ kind: 'hour', talkId: 'a/b&c' });
  });
  it.each(['/', '/today', '/today/', '/today/2027-02-30', '/today/2027-13-01', '/today/2027-01-01/24', '/today/어제', '/no-such'])('%s 는 그림이다', (path) => {
    expect(read(path)).toEqual({ kind: 'picture' });
  });
  it('다섯 밖의 목록', () => expect(read('/today?rest=1')).toEqual({ kind: 'rest' }));
  it('수로만 적은 나머지 물음', () => expect(read(TODAY_ASKS_PATH)).toEqual({ kind: 'asks' }));
});

describe('그림에서 누른 것', () => {
  const day = { picture: 'day', range: 'day' } as const;
  it.each([
    [{ kind: 'talk', id: 's1', at: AT }, day, '/today/2027-01-01/09?talk=s1'],
    [{ kind: 'rest', id: NINE, at: NINE }, day, '/today/2027-01-01/09'],
    [{ kind: 'mark', id: 's1waiting', at: AT, talkId: 's1' }, day, '/sessions/s1'],
    [{ kind: 'mark', id: 's1stuck', at: AT, talkId: 's1', turnId: 't/1' }, day, '/sessions/s1/all/t%2F1'],
    [{ kind: 'mark', id: 's1stuck', at: AT, talkId: 's1', turnId: 't1' }, { picture: 'day', range: 'month' }, '/sessions/s1/all/t1'],
    [{ kind: 'sky', id: AT, at: AT, talkId: 's1', turnId: 't1' }, day, '/sessions/s1/all/t1'],
    [{ kind: 'sky', id: AT, at: AT, talkId: 's1', turnId: null }, day, '/sessions/s1'],
    [{ kind: 'talk', id: 's1', at: AT, turnId: 't1' }, day, '/sessions/s1/all/t1'],
    [{ kind: 'clear', id: 'w.a b', at: AT }, { picture: 'day', range: 'month' }, '/docs?again=w.a%20b'],
    [{ kind: 'day', id: '2027-01-01', at: AT }, { picture: 'day', range: 'week' }, '/today/2027-01-01'],
    [{ kind: 'talk', id: 's1', at: AT }, { picture: 'day', range: 'month' }, '/today/2027-01-01'],
    [{ kind: 'turn', id: 't/1', at: AT }, { picture: 'talk', talkId: 's1' }, '/sessions/s1/all/t%2F1'],
  ] as const)('%o', (hit, from, path) => expect(hitPath(hit, from)).toBe(path));
});
