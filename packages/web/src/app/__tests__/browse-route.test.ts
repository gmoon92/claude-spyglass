/**
 * browse-route.test.ts — 세션 주소·옛 주소(ADR-417 ADR-001, 순수 함수).
 *
 * 단정:
 *   - 세션 상세 주소는 /sessions/:id. id 는 주소 안전하게 인코딩하고 읽을 때 되돌린다.
 *   - 옛 주소 /?session=<id>(메뉴 막대 4.17 이전)는 세션 id 로 읽는다.
 *   - 옛 주소는 지금 주소로 바꾼다. 바꾼 주소를 또 바꾸지 않는다.
 */
import { dayPath } from '../today-route';
import { describe, it, expect } from 'vitest';
import {
  sessionPath, sessionIdFromPath, legacySessionId, currentRoute,
} from '../browse-route';

describe('세션 주소', () => {
  it('/sessions/:id 를 만들고 읽는다', () => {
    expect(sessionPath('abc-123')).toBe('/sessions/abc-123');
    expect(sessionIdFromPath('/sessions/abc-123')).toBe('abc-123');
    expect(sessionIdFromPath('/sessions/abc-123/')).toBe('abc-123');
  });
  it('주소에 쓸 수 없는 글자는 인코딩하고 되돌린다', () => {
    expect(sessionPath('a/b c')).toBe('/sessions/a%2Fb%20c');
    expect(sessionIdFromPath('/sessions/a%2Fb%20c')).toBe('a/b c');
  });
  it('세션 주소가 아니면 null — 홈·목록(4.18)·하위 경로·깨진 인코딩', () => {
    for (const p of ['/', '/sessions', '/sessions/', '/sessions/a/b', '/settings', '/sessions/%E0%A4%A']) {
      expect(sessionIdFromPath(p)).toBeNull();
    }
  });
  it('옛 주소 ?session= 을 읽는다', () => {
    expect(legacySessionId('?session=abc')).toBe('abc');
    expect(legacySessionId('?lang=ko&session=abc')).toBe('abc');
    expect(legacySessionId('?session=')).toBeNull();
    expect(legacySessionId('')).toBeNull();
  });
});

describe('옛 주소', () => {
  it.each([
    ['/#limits', '/?panel=limit'], ['/usage#limits', '/?panel=limit'], ['/usage/limit', '/?panel=limit'],
    ['/weekly', '/?panel=last-week'], ['/weekly/', '/?panel=last-week'], ['/usage/week', '/?panel=last-week'], ['/usage/full', '/?panel=run'],
    ['/usage', '/'], ['/usage/', '/'], ['/usage/today', '/'], ['/usage/none', '/'], ['/usage/top', dayPath(Date.now())],
    ['/usage/requests', '/docs/tools'], ['/usage/requests?failed=1', '/docs/tools'], ['/usage/requests?failed=1&tool=mcp__a%2Fb', '/docs/tools/mcp__a%2Fb'],
    ['/?session=a%2Fb', '/sessions/a%2Fb'], ['/meta-docs', '/docs'], ['/meta-docs/tools?x=1#y', '/docs/tools?x=1#y'],
    ['/sessions/a%2Fb?turn=t%2F9', '/sessions/a%2Fb/all/t%2F9'],
  ])('%s → %s', (old, now) => {
    expect(currentRoute(old)).toBe(now);
    expect(currentRoute(now)).toBe(now);
  });
  it.each(['/', '/?session=', '/sessions', '/sessions/a', '/sessions/a/full', '/sessions/a/all/t', '/find?q=a', '/docs/tools', '/?range=week', '/?panel=limit', '/today/2027-01-01', '/today/2027-01-01/09?talk=a', '/today?rest=1', '/usage-note', '/settings#hooks', '/weekly-plan', '/meta-docs-old'])('%s 는 그대로', (path) => {
    expect(currentRoute(path)).toBe(path);
  });
});

describe('sessionTurnPath / turnIdFromSearch — 근거 턴 주소(5.0.0 D4)', () => {
  it('세션 주소에 ?turn= 을 싣고 읽는다', async () => {
    const { sessionTurnPath, turnIdFromSearch } = await import('../browse-route');
    expect(sessionTurnPath('s 1', 't/9')).toBe('/sessions/s%201?turn=t%2F9');
    expect(turnIdFromSearch('?turn=t%2F9')).toBe('t/9');
    expect(turnIdFromSearch('?x=1')).toBeNull();
    expect(turnIdFromSearch('?turn=')).toBeNull();
  });
});
