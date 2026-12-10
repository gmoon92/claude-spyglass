/** 빌트인·플러그인 정의 판정 — 카탈로그와 문서 건강 개요가 같이 쓰는 규칙(단일 출처). */
import { describe, expect, it } from 'bun:test';
import { isExternalDocName } from '../external-docs';

describe('isExternalDocName', () => {
  it('플러그인(이름에 :)·빌트인 에이전트·빌트인 스킬은 외부 정의', () => {
    expect(isExternalDocName('skill', 'git:commit')).toBe(true);
    expect(isExternalDocName('agent', 'Explore')).toBe(true);
    expect(isExternalDocName('skill', 'claude-in-chrome')).toBe(true);
  });
  it('목록에 없는 이름·종류가 다른 빌트인 이름·빈 이름은 아니다', () => {
    expect(isExternalDocName('skill', 'old-name')).toBe(false);
    expect(isExternalDocName('skill', 'Explore')).toBe(false);
    expect(isExternalDocName('agent', '')).toBe(false);
    expect(isExternalDocName('command', 'init')).toBe(false);
  });
});
