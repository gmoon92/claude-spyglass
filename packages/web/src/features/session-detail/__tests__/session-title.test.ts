/**
 * sessionTitleOf — 세션 제목 = 첫 사람 입력 (4.17 F31, dev-plan 6-4). 상세 머리·세션 목록이 같은 함수를 쓴다.
 *
 * 고정하는 것:
 *  - 응답에 first_human_prompt 가 { text } 면 text, null 이면 none(자동 입력만 있는 세션), 필드가 없으면 unknown(옛 서버 — 지금 표시 유지).
 *  - parseAnomaliesResponse 가 단건 응답에서 같은 값을 꺼낸다.
 */
import { describe, expect, it } from 'vitest';
import { sessionTitleOf } from '../session-title';
import { parseAnomaliesResponse } from '../detail-view';

describe('sessionTitleOf', () => {
  it('first_human_prompt 의 세 가지 상태', () => {
    expect(sessionTitleOf({ first_human_prompt: { text: '결제 모듈 정리', request_id: 'r', timestamp: 1 } })).toEqual({ state: 'text', text: '결제 모듈 정리' });
    expect(sessionTitleOf({ first_human_prompt: null })).toEqual({ state: 'none' });
    expect(sessionTitleOf({})).toEqual({ state: 'unknown' });
    expect(sessionTitleOf({ first_human_prompt: { text: '' } })).toEqual({ state: 'unknown' });
    expect(sessionTitleOf(null)).toEqual({ state: 'unknown' });
  });

  it('단건 응답 파싱에 제목이 실린다', () => {
    expect(parseAnomaliesResponse({ data: { first_human_prompt: { text: '배포 점검' } } }).title).toEqual({ state: 'text', text: '배포 점검' });
    expect(parseAnomaliesResponse({ data: { first_human_prompt: null } }).title).toEqual({ state: 'none' });
    expect(parseAnomaliesResponse({ data: {} }).title).toEqual({ state: 'unknown' });
  });
});
