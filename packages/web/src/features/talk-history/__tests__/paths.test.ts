/** 대화의 차례를 가리키는 주소. 먼저 나간 알림과 메뉴 막대가 옛 주소를 보내므로 계속 읽는다. */
import { describe, expect, it } from 'vitest';
import { historyPath, historyPlace, lengthPath, rawPath } from '../paths';

describe('주소', () => {
  it('만든 주소를 그대로 읽는다. 한글과 빈칸, 빗금이 든 id 도 같다', () => {
    const id = '대화 1/2';
    expect(historyPlace(historyPath(id))).toEqual({ sessionId: id, tab: 'all', turn: null });
    expect(historyPlace(historyPath(id, '턴/1'))).toEqual({ sessionId: id, tab: 'all', turn: '턴/1' });
    expect([historyPlace(rawPath(id))?.tab, historyPlace(lengthPath(id))?.tab]).toEqual(['raw', 'full']);
  });
  it('다른 화면과 깨진 주소는 null 이다', () => {
    expect(['/sessions/a', '/sessions/a/etc', '/sessions/a/all/%E0%A4%A', '/'].map(historyPlace)).toEqual([null, null, null, null]);
  });
});
