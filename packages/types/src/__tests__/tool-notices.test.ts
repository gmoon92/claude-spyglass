/**
 * tool-notices — 사람 글에 붙은 도구 알림 걷기(5.1 기획 1절 1번 조건 1). 출처 분류·매칭·판정 발췌가 같이 쓰는 단일 규칙.
 */
import { describe, expect, it } from 'bun:test';
import { stripToolNotices } from '../tool-notices';

describe('stripToolNotices', () => {
  it('사람 글 앞뒤에 붙은 Orca 알림 문장을 걷어 낸다 — 사람 글은 그대로', () => {
    expect(stripToolNotices('다 되면 개발해 You have 1 orchestration message. Run `orca orchestration check --terminal t`.')).toBe('다 되면 개발해');
    expect(stripToolNotices('You have 2 orchestration messages. Run `orca orchestration check --terminal t`. 문서는?')).toBe('문서는?');
    expect(stripToolNotices('왜 orchestration 스킬이 안 불려?')).toBe('왜 orchestration 스킬이 안 불려?');
  });
  it('알림만 있으면 빈 문자열, 여러 번 붙어도 모두 걷는다', () => {
    const n = 'You have 1 orchestration message. Run `orca orchestration check --terminal a`.';
    expect(stripToolNotices(`${n} ${n}`)).toBe('');
    expect(stripToolNotices(`가 ${n} 나 ${n}`)).toBe('가 나');
  });
});
