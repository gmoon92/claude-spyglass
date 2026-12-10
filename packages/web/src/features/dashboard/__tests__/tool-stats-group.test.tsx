/**
 * 도구 표 MCP 서버 묶음(F10, 5.0.1 — 시안 docs-health.html?tab=tools, 기획 DV-7).
 *
 *  - MCP 도구가 있으면 "기본 도구" 묶음 + MCP 서버마다 한 묶음. 묶음 행에 도구 수·호출 합·실패 합.
 *  - 첫 묶음(보통 기본 도구)만 펼친 채, 나머지 MCP 서버 묶음은 접힌 채 시작한다(시안 groupOpen {0:true}). 눌러서 펼친다.
 *  - MCP 도구가 없으면 예전처럼 묶음 없는 평평한 표.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { groupToolStats } from '../tool-stats-group';
import { ToolStatsMatrix } from '../ToolStatsMatrix';
import type { ToolStatRow } from '../tool-stats-sort';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STATS: ToolStatRow[] = [
  { tool_name: 'Bash', call_count: 100, error_count: 4, total_tokens: 1000, pct_of_total_tokens: 50 },
  { tool_name: 'Read', call_count: 30, error_count: 0, total_tokens: 100, pct_of_total_tokens: 5 },
  { tool_name: 'mcp__claude-in-chrome__javascript_tool', call_count: 235, error_count: 15, total_tokens: 400, pct_of_total_tokens: 20 },
  { tool_name: 'mcp__claude-in-chrome__computer', call_count: 366, error_count: 1, total_tokens: 300, pct_of_total_tokens: 15 },
  { tool_name: 'mcp__docs__search', call_count: 12, error_count: 0, total_tokens: 10, pct_of_total_tokens: 1 },
];

describe('groupToolStats', () => {
  it('기본 도구 먼저, MCP 서버는 호출 많은 순, 합계를 낸다', () => {
    const g = groupToolStats(STATS)!;
    expect(g.map((x) => [x.key, x.server, x.rows.length, x.calls, x.errors])).toEqual([
      ['builtin', null, 2, 130, 4],
      ['mcp:claude-in-chrome', 'claude-in-chrome', 2, 601, 16],
      ['mcp:docs', 'docs', 1, 12, 0],
    ]);
  });
  it('MCP 도구가 없으면 null(묶지 않는다)', () => {
    expect(groupToolStats(STATS.slice(0, 2))).toBeNull();
  });
});

describe('ToolStatsMatrix — MCP 서버 묶음', () => {
  it('묶음 행에 이름·MCP 서버 표지·도구 수·호출·실패, 기본 도구는 펼침·MCP 는 접힘', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={STATS} />);
    expect(h.match(/data-ts-group="/g)).toHaveLength(3);
    expect(h).toContain('ui:tool-stats.group.builtin');
    expect(h).toContain('ui:tool-stats.group.mcp-tag');
    expect(h).toContain('ui:tool-stats.group.calls');
    expect(h).toContain('ui:tool-stats.group.errors');
    // 기본 도구 2행만 보인다(MCP 묶음은 접힘).
    expect(h.match(/class="ts-mx-row"/g)).toHaveLength(2);
    expect(h).toMatch(/data-ts-group="builtin"[^>]*aria-expanded="true"/);
    expect(h).toMatch(/data-ts-group="mcp:claude-in-chrome"[^>]*aria-expanded="false"/);
  });

  it('MCP 도구가 없으면 묶음 행이 없다(예전 표)', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={STATS.slice(0, 2)} />);
    expect(h).not.toContain('data-ts-group');
    expect(h.match(/class="ts-mx-row"/g)).toHaveLength(2);
  });

  describe('펼치기', () => {
    let root: Root;
    let el: HTMLDivElement;
    beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); });
    afterEach(() => { act(() => root.unmount()); el.remove(); });

    it('MCP 묶음을 누르면 그 서버 도구 행이 보인다', () => {
      act(() => root.render(<ToolStatsMatrix stats={STATS} />));
      expect(el.querySelectorAll('.ts-mx-row')).toHaveLength(2);
      act(() => { (el.querySelector('[data-ts-group="mcp:claude-in-chrome"]') as HTMLButtonElement).click(); });
      expect(el.querySelectorAll('.ts-mx-row')).toHaveLength(4);
      expect(el.querySelector('[data-ts-group="mcp:claude-in-chrome"]')?.getAttribute('aria-expanded')).toBe('true');
    });
  });

  it('MCP 도구만 있으면 첫 서버 묶음이 펼쳐진 채 시작한다', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={STATS.slice(2)} />);
    expect(h).toMatch(/data-ts-group="mcp:claude-in-chrome"[^>]*aria-expanded="true"/);
    expect(h).toMatch(/data-ts-group="mcp:docs"[^>]*aria-expanded="false"/);
    expect(h.match(/class="ts-mx-row"/g)).toHaveLength(2);
  });
});
