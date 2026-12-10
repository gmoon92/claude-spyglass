/**
 * tool-stats-fetcher.test.ts — fetchProjectToolStats colocated fetcher (vanilla→React 배선)
 *
 * 원본: tool-stats.js loadProjectToolStats(:66). fetch → 파싱 → raw rows(사이드이펙트 0).
 *   - 정상 envelope({success,data}) → rows 반환.
 *   - project null(전체) → 전체 도구 통계 /api/tool-stats 를 부른다(P3 — 예전엔 요청을 건너뛰어 빈 표였다).
 *   - HTTP 실패/abort/스키마 실패 → [] 안전 폴백.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { fetchProjectToolStats } from '../tool-stats-fetcher';

// fetch 목 패턴(fetchers.test.ts / hooks-api.test.ts 1:1): bun test 에 vi.stubGlobal 이 없으므로
//   globalThis.fetch 를 직접 교체하고 afterEach 에서 원복한다(러너 양립).
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

function mockFetchOnce(body: unknown, ok = true): void {
  globalThis.fetch = vi.fn(async () => ({ ok, json: async () => body }) as unknown as Response) as unknown as typeof fetch;
}

describe('fetchProjectToolStats — 프로젝트 도구 통계 colocated fetcher', () => {
  it('정상 envelope → data rows 반환', async () => {
    mockFetchOnce({ success: true, data: [{ tool_name: 'Bash', call_count: 10 }] });
    const rows = await fetchProjectToolStats({ project: 'claude-spyglass' });
    expect(rows).toHaveLength(1);
    expect(rows?.[0]?.tool_name).toBe('Bash');
  });

  it('P3: project null(전체)·전체 sentinel → /api/tool-stats(프로젝트 없이) — 빈 표가 아니다', async () => {
    for (const project of [null, '', '__global__']) {
      const spy = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ success: true, data: [{ tool_name: 'Bash' }] }) }) as unknown as Response);
      globalThis.fetch = spy as unknown as typeof fetch;
      const rows = await fetchProjectToolStats({ project, from: 5 });
      expect(rows?.map((r) => r.tool_name)).toEqual(['Bash']);
      const url = String(spy.mock.calls[0]?.[0]);
      expect(url).toMatch(/^\/api\/tool-stats\?/);
      expect(url).not.toContain('project=');
      expect(url).toContain('from=5');
    }
  });

  // 읽지 못함은 null — 결과 0건([])과 구분한다(CON-019, 기획 결정 msg_1b7ebdf0b7b7: 도구 탭 빈 상태는 0건과 읽지 못함을 나눈다).
  it('HTTP 실패 → null(읽지 못함)', async () => {
    mockFetchOnce({ success: false }, false);
    const rows = await fetchProjectToolStats({ project: 'p' });
    expect(rows).toBeNull();
  });

  it('스키마 미부합(data 누락) → null(읽지 못함)', async () => {
    mockFetchOnce({ success: true });
    const rows = await fetchProjectToolStats({ project: 'p' });
    expect(rows).toBeNull();
  });

  it('성공한 빈 결과 → [](0건)', async () => {
    mockFetchOnce({ success: true, data: [] });
    const rows = await fetchProjectToolStats({ project: 'p' });
    expect(rows).toEqual([]);
  });

  it('from/to range → URL 쿼리 부착', async () => {
    const spy = vi.fn(async (_url: string) => ({ ok: true, json: async () => ({ success: true, data: [] }) }) as unknown as Response);
    globalThis.fetch = spy as unknown as typeof fetch;
    await fetchProjectToolStats({ project: 'my proj', from: 100, to: 200 });
    const url = String(spy.mock.calls[0]?.[0]);
    expect(url).toContain('/api/tool-stats?');
    expect(url).toContain('project=my+proj');
    expect(url).toContain('from=100');
    expect(url).toContain('to=200');
  });
});
