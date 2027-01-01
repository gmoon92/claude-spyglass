/**
 * browse-route.test.ts — 세션 주소·홈 앵커 주소(ADR-417 ADR-001, 순수 함수).
 *
 * 단정:
 *   - 세션 상세 주소는 /sessions/:id. id 는 주소 안전하게 인코딩하고 읽을 때 되돌린다.
 *   - 옛 주소 /?session=<id>(메뉴 막대 4.17 이전)는 세션 id 로 읽는다.
 *   - 한도 칸 앵커는 /usage#limits — 칸이 생기면(F04 웹) 그 id 를 단다.
 *   - scrollToAnchor: 해시가 가리키는 요소가 있으면 스크롤하고 true, 없으면 false(다음 프레임에 다시).
 */
import { describe, it, expect } from 'vitest';
import {
  sessionPath, sessionIdFromPath, legacySessionId, HOME_ANCHORS, homeAnchorPath, currentRoute, scrollToAnchor,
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

describe('홈 앵커', () => {
  it('한도 칸은 /usage#limits — 옛 주소는 거기로 바꾼다', () => {
    expect(HOME_ANCHORS.limits).toBe('limits');
    expect(homeAnchorPath('limits')).toBe('/usage#limits');
    expect(currentRoute('/#limits')).toBe('/usage#limits');
    expect(currentRoute('/docs')).toBe('/docs');
  });
  it('scrollToAnchor — 요소가 있으면 스크롤하고 true, 없거나 해시가 비면 false', () => {
    document.body.innerHTML = '<section id="limits"></section>';
    const el = document.getElementById('limits') as HTMLElement & { scrollIntoView: (o?: unknown) => void };
    let scrolled = 0;
    el.scrollIntoView = () => { scrolled += 1; };
    expect(scrollToAnchor('#limits', document)).toBe(true);
    expect(scrolled).toBe(1);
    expect(scrollToAnchor('#nothing', document)).toBe(false);
    expect(scrollToAnchor('', document)).toBe(false);
    document.body.innerHTML = '';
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
