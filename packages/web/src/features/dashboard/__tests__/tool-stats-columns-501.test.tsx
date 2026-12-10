/**
 * [도구] 탭 열(5.0.1 DH-4, 시안 docs-health.html?tab=tools): 도구·실패율·실패·호출·보통 실행 시간·P95·토큰, 실패율 높은 순.
 *
 *  - 실패율 = 실패 / (완료 + 실패). 완료 호출 수(call_count)는 실패를 빼고 세므로 시도 수로 나눠 100% 를 넘지 않게 한다.
 *  - P95 는 실행 시간 칸 아래 작은 글자가 아니라 자기 열. Skill·Agent 는 재지 않아 —.
 *  - 기본 정렬은 실패율 내림차순, 같으면 호출 많은 순.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToolStatsMatrix } from '../ToolStatsMatrix';
import { applySort, DEFAULT_SORT, failRate, type ToolStatRow } from '../tool-stats-sort';

const ROWS: ToolStatRow[] = [
  { tool_name: 'Read', call_count: 300, error_count: 0, total_tokens: 10, p50_duration_ms: 10, p95_duration_ms: 40 },
  { tool_name: 'Bash', call_count: 96, error_count: 4, total_tokens: 100, p50_duration_ms: 2730, p95_duration_ms: 11400 },
  { tool_name: 'Edit', call_count: 50, error_count: 0, total_tokens: 5, p50_duration_ms: 16, p95_duration_ms: 52 },
  { tool_name: 'Skill(commit)', call_count: 9, error_count: 1, total_tokens: 1, p50_duration_ms: 2, p95_duration_ms: 4 },
];

describe('실패율', () => {
  it('실패 / (완료 + 실패) — 시도가 없으면 0', () => {
    expect(failRate({ call_count: 96, error_count: 4 })).toBe(0.04);
    expect(failRate({ call_count: 0, error_count: 0 })).toBe(0);
  });
});

describe('기본 정렬 — 실패율 높은 순, 같으면 호출 많은 순', () => {
  it('DEFAULT_SORT 는 fail_rate desc', () => {
    expect(DEFAULT_SORT).toEqual({ key: 'fail_rate', dir: 'desc' });
    expect(applySort(ROWS, 'fail_rate', 'desc').map((r) => r.tool_name)).toEqual(['Skill(commit)', 'Bash', 'Read', 'Edit']);
  });
});

describe('ToolStatsMatrix — 시안 열', () => {
  const html = renderToStaticMarkup(<ToolStatsMatrix stats={ROWS} />);
  it('열 순서: 도구·실패율·실패·호출·보통 실행 시간·P95·토큰', () => {
    const heads = [...html.matchAll(/data-ts-sort="([^"]+)"/g)].map((m) => m[1]);
    expect(heads).toEqual(['tool', 'fail_rate', 'errors', 'calls', 'avg', 'p95', 'tokens']);
  });
  it('실패율 칸은 퍼센트, P95 는 자기 열(실행 시간 칸 아래 작은 글자 없음)', () => {
    expect(html).toContain('>4.0%<');
    expect(html).not.toContain('ui:tool-stats.p95-sub');
    expect(html).toContain('>11.4s<');
  });
  it('기본 정렬이 실패율 열에 걸려 있다(aria-sort)', () => {
    expect(html).toMatch(/data-ts-sort="fail_rate"[^>]*aria-sort="descending"/);
  });
});
