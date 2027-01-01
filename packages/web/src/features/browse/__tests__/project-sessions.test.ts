/**
 * project-sessions.test.ts — 오래된 프로젝트의 세션 목록이 비어 보이는 문제 (ops #26)
 *
 * 재현한 문제:
 *  - 세션 목록은 전체 최근 500건만 받아 화면에서 프로젝트별로 걸렀다. 최근에 안 쓴 프로젝트는
 *    500건 밖이라 세션이 없거나 일부만 보였다(프로젝트별 조회 함수는 있었지만 쓰지 않았다).
 *
 * 검증 핵심:
 *  - fetchSessionsByProject 는 날짜 필터 기간(from/to)과 limit 를 서버에 넘긴다.
 *  - mergeSessionLists: 전체 목록에 프로젝트 조회분을 더하되, 같은 id 는 전체 목록(SSE 로 갱신되는 쪽)을 쓴다.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { fetchSessionsByProject } from '../../../api/fetchers';
import { mergeSessionLists } from '../project-sessions';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

describe('fetchSessionsByProject — 기간 전달', () => {
  it('from/to/limit 를 붙인다', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (u: unknown) => {
      urls.push(String(u));
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await fetchSessionsByProject('old proj', 500, undefined, { from: 10, to: 20 });
    expect(urls[0]).toContain('/api/projects/old%20proj/sessions?');
    expect(urls[0]).toContain('limit=500');
    expect(urls[0]).toContain('from=10');
    expect(urls[0]).toContain('to=20');
  });
});

describe('mergeSessionLists', () => {
  it('프로젝트 조회분을 더하고, 같은 id 는 전체 목록 값을 쓴다', () => {
    const all = [{ id: 'a', project_name: 'p', total_tokens: 99 }, { id: 'x', project_name: 'q' }];
    const extra = [{ id: 'a', project_name: 'p', total_tokens: 1 }, { id: 'b', project_name: 'p' }];
    const out = mergeSessionLists(all, extra, 'p');
    expect(out.map((s) => s.id)).toEqual(['a', 'x', 'b']);
    expect(out[0].total_tokens).toBe(99);
  });
  it('옛 이름으로 남은 세션도 고른 프로젝트의 것으로 맞춘다 — 전체 목록에 이미 있던 것까지', () => {
    const all = [{ id: 'a', project_name: 'old' }, { id: 'x', project_name: 'q' }];
    const extra = [{ id: 'a', project_name: 'old' }, { id: 'b', project_name: 'old' }];
    expect(mergeSessionLists(all, extra, 'p').map((s) => `${s.id}:${s.project_name}`)).toEqual(['a:p', 'x:q', 'b:p']);
  });
  it('더할 것이 없으면 같은 배열을 그대로 돌려준다(불필요한 재렌더 방지)', () => {
    const all = [{ id: 'a', project_name: 'p' }];
    expect(mergeSessionLists(all, [], 'p')).toBe(all);
    expect(mergeSessionLists(all, [{ id: 'a', project_name: 'p' }], 'p')).toBe(all);
  });
});
