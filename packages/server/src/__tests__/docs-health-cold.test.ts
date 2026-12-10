/**
 * hit-rate/service — 콜드 계산 줄이기 (R1 재검증 실패 후속, ADR-009 5)
 *
 * 압축 이벤트는 '지침 적용 중'(앞서 부른 규칙 스킬 뒤 압축이 없었나) 판정에만 쓴다. 그래서 규칙 스킬을
 * 부른 적 있는 세션만 읽으면 된다 — 기간 전체 세션의 압축 이벤트를 다 읽던 것을 좁힌다.
 */

import { describe, it, expect } from 'bun:test';
import { compactionSessionIds } from '../hit-rate/service';
import type { HitRule } from '../hit-rate/rules';

const rule = (doc: string): HitRule => ({ doc, kind: 'skill', signatures: ['x y'], source_file: '/r/CLAUDE.md', sentence: '', repo_root: '/r' });

describe('compactionSessionIds — 압축을 읽을 세션', () => {
  it('규칙 문서 스킬을 부른 세션만, 중복 없이', () => {
    const skills = [
      { session_id: 's1', turn_id: 'T1', name: 'commit', timestamp: 1 },
      { session_id: 's1', turn_id: 'T2', name: 'commit', timestamp: 2 },
      { session_id: 's2', turn_id: 'U1', name: 'other', timestamp: 3 },
      { session_id: 's3', turn_id: 'V1', name: 'push', timestamp: 4 },
    ];
    expect(compactionSessionIds(skills, [rule('commit'), rule('push')])).toEqual(['s1', 's3']);
  });

  it('규칙이 없거나 규칙 스킬 호출이 없으면 빈 목록(압축을 읽지 않는다)', () => {
    expect(compactionSessionIds([{ session_id: 's1', turn_id: 'T1', name: 'commit', timestamp: 1 }], [])).toEqual([]);
    expect(compactionSessionIds([], [rule('commit')])).toEqual([]);
  });
});
