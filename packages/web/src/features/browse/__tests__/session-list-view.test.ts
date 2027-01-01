/**
 * session-list-view.test.ts — 세션 목록 행 고르기(순수, 5.2 4c-1)
 *  - 프로젝트·검색으로 좁힌 뒤 전체 수와 앞 limit 행.
 *  - 컨텍스트 정렬은 서버 값만(D5), 값 없는 세션은 뒤에 최근 순.
 *  - 가리기가 켜지면 검색이 원문(첫 입력·프로젝트)을 보지 않는다(E5).
 *  - 컨텍스트를 받아 올 id 는 진행 중 먼저, 다음에 보이는 행, 상한까지.
 */
import { describe, it, expect } from 'vitest';
import { contextFetchIds, sessionCount, sessionListView } from '../session-list-view';
import type { SessionLike } from '../Sidebar';

const s = (id: string, at: number, extra: Partial<SessionLike> = {}): SessionLike => ({
  id,
  project_name: 'alpha',
  started_at: at,
  last_activity_at: at,
  ended_at: 1,
  first_human_prompt: { text: `title-${id}` },
  ...extra,
});

const base = { project: null, search: '', sort: 'recent' as const, limit: 50, masked: false };
const none = (): null => null;

describe('sessionCount — 목록은 500건까지만 받는다', () => {
  it('꽉 찼으면 서버가 센 수, 덜 찼으면 받은 수', () => {
    expect(sessionCount(500, false, 1525)).toBe(1525);
    expect(sessionCount(120, false, 121)).toBe(120);
  });
  it('검색 결과이거나 서버가 센 수를 모르면 받은 수', () => {
    expect(sessionCount(500, true, 1525)).toBe(500);
    expect([null, undefined, 500].map((n) => sessionCount(500, false, n))).toEqual([500, 500, 500]);
  });
});

describe('sessionListView', () => {
  const list = [s('a', 10), s('b', 30, { project_name: 'beta' }), s('c', 20)];

  it('최근 순(마지막 활동 큰 것 위)', () => {
    expect(sessionListView(list, base, none).rows.map((x) => x.id)).toEqual(['b', 'c', 'a']);
  });

  it('프로젝트로 좁히면 전체 수도 좁힌 수', () => {
    const v = sessionListView(list, { ...base, project: 'alpha' }, none);
    expect(v.total).toBe(2);
    expect(v.rows.map((x) => x.id)).toEqual(['c', 'a']);
  });

  it('검색은 첫 입력·프로젝트·ID 를 본다', () => {
    expect(sessionListView(list, { ...base, search: 'title-a' }, none).rows.map((x) => x.id)).toEqual(['a']);
    expect(sessionListView(list, { ...base, search: 'beta' }, none).rows.map((x) => x.id)).toEqual(['b']);
    expect(sessionListView(list, { ...base, search: 'c' }, none).rows.map((x) => x.id)).toContain('c');
  });

  it('가리기가 켜지면 검색이 첫 입력·프로젝트를 보지 않는다 — ID 만', () => {
    expect(sessionListView(list, { ...base, search: 'title-a', masked: true }, none).total).toBe(0);
    expect(sessionListView(list, { ...base, search: 'beta', masked: true }, none).total).toBe(0);
    expect(sessionListView(list, { ...base, search: 'b', masked: true }, none).rows.map((x) => x.id)).toEqual(['b']);
  });

  it('컨텍스트 정렬 — 서버 값 큰 순, 값 없는 세션은 뒤에 최근 순', () => {
    const pct: Record<string, number> = { a: 0.9, c: 0.4 };
    const v = sessionListView(list, { ...base, sort: 'context' }, (id) => pct[id] ?? null);
    expect(v.rows.map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });

  it('limit 만큼만 자르고 전체 수는 그대로(「1–50 / n」)', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => s(`id${i}`, i));
    const t0 = performance.now();
    const v = sessionListView(many, base, none);
    const ms = performance.now() - t0;
    expect(v.total).toBe(10_000);
    expect(v.rows).toHaveLength(50);
    expect(v.rows[0].id).toBe('id9999');
    // 1만 행에서도 한 번 고르기가 한 프레임 안쪽이어야 한다(목록 갱신마다 부른다).
    expect(ms).toBeLessThan(200);
  });
});

describe('contextFetchIds', () => {
  it('진행 중 세션 먼저, 다음에 보이는 행, 중복 없이 상한까지', () => {
    const all = [s('e1', 1), s('l1', 2, { ended_at: null, live_state: 'live' }), s('l2', 3, { ended_at: null })];
    expect(contextFetchIds(all, [s('e1', 1), s('l1', 2)], 10)).toEqual(['l1', 'l2', 'e1']);
    expect(contextFetchIds(all, [s('e1', 1)], 2)).toEqual(['l1', 'l2']);
  });
});
