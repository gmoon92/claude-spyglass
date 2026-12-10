/**
 * 도구 탭 시안 대조 차이 (5.0.1, 디자이너 4 A 대조 msg_0727e423a723, chrome-501a d-tools·p-tools)
 *
 *  - T1: 기본 도구 묶음에 Agent(…)·Skill(…) 호출까지 들어가 '도구 40' 이 됐다. 시안은 내장 도구만이다.
 *    Agent 실패율(예: Agent(blog-editor) 7.1%)을 볼 곳이 문서 탭에는 없으므로 빼지 않고 '문서 호출' 묶음으로 따로 둔다.
 *  - T2: 한 묶음이 펼쳐진 채 40줄이라 MCP 묶음이 2,000px 아래로 밀렸다. 묶음마다 10줄 + 더 보기.
 *  - T3: 시안은 한 줄 행이다. 실패 수는 빨간 알약이 아니라 그냥 숫자, 색은 실패율에만. 행마다 있던 색 점(아이콘)은 뺀다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { groupToolStats } from '../tool-stats-group';
import { ToolStatsMatrix } from '../ToolStatsMatrix';
import type { ToolStatRow } from '../tool-stats-sort';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (tool_name: string, call_count: number, error_count = 0): ToolStatRow =>
  ({ tool_name, call_count, error_count, total_tokens: call_count * 10, pct_of_total_tokens: 1, median_duration_ms: 20, p95_duration_ms: 50 }) as ToolStatRow;

const MIXED: ToolStatRow[] = [
  row('Bash', 100, 4), row('Read', 30), row('Agent(blog-editor)', 13, 1), row('Skill(commit)', 45),
  row('mcp__claude-in-chrome__computer', 50, 2),
];

describe('T1 — Agent·Skill 은 따로 묶는다', () => {
  it('기본 도구에는 내장 도구만, Agent·Skill 은 맨 끝 문서 호출 묶음', () => {
    const g = groupToolStats(MIXED)!;
    expect(g.map((x) => [x.key, x.rows.map((r) => r.tool_name)])).toEqual([
      ['builtin', ['Bash', 'Read']],
      ['mcp:claude-in-chrome', ['mcp__claude-in-chrome__computer']],
      ['doc-calls', ['Agent(blog-editor)', 'Skill(commit)']],
    ]);
    expect(g[2].errors).toBe(1);
  });
  it('MCP 가 없어도 Agent·Skill 이 있으면 묶는다', () => {
    const g = groupToolStats([row('Bash', 5), row('Skill(commit)', 3)])!;
    expect(g.map((x) => x.key)).toEqual(['builtin', 'doc-calls']);
  });
  it('내장 도구만 있으면 묶지 않는다(평평한 표)', () => {
    expect(groupToolStats([row('Bash', 5), row('Read', 3)])).toBeNull();
  });
  it('문서 호출 묶음 이름은 언어리소스', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={MIXED} />);
    expect(h).toMatch(/data-ts-group="doc-calls"[^>]*>[\s\S]*?ui:tool-stats\.group\.doc-calls/);
  });
});

describe('T2 — 묶음마다 10줄 + 더 보기', () => {
  const MANY = Array.from({ length: 14 }, (_, i) => row(`Tool${String(i).padStart(2, '0')}`, 100 - i));
  let root: Root;
  let el: HTMLDivElement;
  beforeEach(() => { el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); });
  afterEach(() => { act(() => root.unmount()); el.remove(); });

  it('10줄만 보이고 [n개 더 보기] → 다 보이고 [접기]', () => {
    act(() => root.render(<ToolStatsMatrix stats={[...MANY, row('Skill(commit)', 1)]} sort={{ key: 'calls', dir: 'desc' }} />));
    const rows = () => el.querySelectorAll('[data-ts-group="builtin"] ~ .ts-mx-row, .ts-mx-group:first-child .ts-mx-row').length;
    expect(rows()).toBe(10);
    const more = () => el.querySelector<HTMLButtonElement>('.ts-mx-group:first-child [data-ts-more]')!;
    expect(more().textContent).toContain('ui:tool-stats.group.more');
    act(() => more().click());
    expect(rows()).toBe(14);
    expect(more().textContent).toContain('ui:tool-stats.group.less');
  });
  it('평평한 표(묶음 없음)도 10줄 + 더 보기', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={MANY} />);
    expect(h.match(/class="ts-mx-row"/g)).toHaveLength(10);
    expect(h).toContain('data-ts-more');
  });
  it('10줄 이하면 더 보기가 없다', () => {
    const h = renderToStaticMarkup(<ToolStatsMatrix stats={MANY.slice(0, 10)} />);
    expect(h).not.toContain('data-ts-more');
  });
});

describe('T3 — 한 줄 행', () => {
  const h = renderToStaticMarkup(<ToolStatsMatrix stats={[row('Bash', 100, 4), row('Read', 30)]} renderIcon={() => <i className="dot-icon" />} />);
  it('막대·토큰 % 아래 줄·빨간 알약이 없다', () => {
    expect(h).not.toContain('ts-mx-bar');
    expect(h).not.toContain('ts-mx-sub');
    expect(h).not.toContain('mini-badge');
  });
  it('실패 수는 그냥 숫자(0 포함), 색은 실패율 칸에만', () => {
    const errCells = [...h.matchAll(/<div class="ts-mx-cell ts-mx-err[^"]*"><span class="ts-mx-val">(\d+)<\/span>/g)].map((m) => m[1]);
    expect(errCells).toEqual(['4', '0']);
    expect(h).toMatch(/ts-mx-fail[^"]*"><span class="ts-mx-val">3\.8%/);
  });
  it('행마다 색 점(도구 아이콘)을 그리지 않는다', () => {
    expect(h).not.toContain('dot-icon');
  });
});
