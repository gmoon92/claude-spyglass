/**
 * lib/privacy-alias.ts maskText — 가리기 별칭 (4.17 E5, 기획 대장 결정).
 *
 * 고정하는 것:
 *  - 꺼져 있으면 원문 그대로(null 은 빈 글).
 *  - 켜져 있으면 세션 제목 '세션 n', 프로젝트 이름 '프로젝트 n'(서버 고정 번호), 입력 '입력 가림', 경로 '경로 가림',
 *    대화·시스템 본문·진단 정보 '내용 가림'. 숫자·도구 이름·세션 ID 는 이 함수로 감싸지 않는다(호출처 규칙).
 *  - 번호가 없으면(옛 서버) 세션은 '입력 가림', 프로젝트는 '내용 가림' — 원문이 새지 않게 번호 없이 가린다.
 */
import { describe, expect, it } from 'vitest';
import { maskText } from '../privacy-alias';

const t = (k: string, v?: Record<string, unknown>) => (v ? `${k}|${JSON.stringify(v)}` : k);

describe('maskText', () => {
  it('꺼져 있으면 원문', () => {
    expect(maskText('session', '결제 모듈 정리', { masked: false, aliasNo: 12, t })).toBe('결제 모듈 정리');
    expect(maskText('path', null, { masked: false, t })).toBe('');
  });

  it('켜져 있으면 종류별 별칭', () => {
    const on = { masked: true, t };
    expect(maskText('session', '결제 모듈 정리', { ...on, aliasNo: 12 })).toBe('ui:privacy.session|{"n":12}');
    expect(maskText('project', 'secret-repo', { ...on, aliasNo: 3 })).toBe('ui:privacy.project|{"n":3}');
    expect(maskText('input', '비밀 입력', on)).toBe('ui:privacy.input');
    expect(maskText('path', '/home/x/repo', on)).toBe('ui:privacy.path');
    expect(maskText('content', '시스템 프롬프트 본문', on)).toBe('ui:privacy.content');
  });

  it('번호가 없으면 번호 없이 가린다', () => {
    expect(maskText('session', '제목', { masked: true, aliasNo: null, t })).toBe('ui:privacy.input');
    expect(maskText('project', '이름', { masked: true, t })).toBe('ui:privacy.content');
  });
});
