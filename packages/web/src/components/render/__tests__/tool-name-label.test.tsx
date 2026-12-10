/**
 * nondev #23 — MCP 도구 이름이 원문(mcp__서버__도구) 그대로 보이던 문제.
 * 기대: 서버 칩 + 도구 이름, 원문 전체는 툴팁. MCP 가 아니면 그대로.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToolNameLabel, splitMcpName } from '../ToolNameLabel';
import { ToolStatsMatrix } from '../../../features/dashboard/ToolStatsMatrix';

describe('splitMcpName', () => {
  it('서버와 도구를 나눈다(도구 이름의 __ 는 도구 쪽)', () => {
    expect(splitMcpName('mcp__claude-in-chrome__javascript_tool')).toEqual({ server: 'claude-in-chrome', tool: 'javascript_tool' });
    expect(splitMcpName('mcp__srv__a__b')).toEqual({ server: 'srv', tool: 'a__b' });
  });
  it('MCP 형식이 아니면 null', () => {
    for (const n of ['Bash', 'mcp__', 'mcp__srv', 'mcp__srv__', 'mcp____x', null, undefined]) {
      expect(splitMcpName(n)).toBeNull();
    }
  });
});

describe('ToolNameLabel', () => {
  it('MCP 는 서버 칩 + 도구 이름, 원문은 툴팁', () => {
    const html = renderToStaticMarkup(<ToolNameLabel name="mcp__claude-in-chrome__javascript_tool" />);
    expect(html).toContain('data-tone="mcp"');
    expect(html).toContain('>claude-in-chrome</span>');
    expect(html).toContain('>javascript_tool</span>');
    expect(html).toContain('data-tip="mcp__claude-in-chrome__javascript_tool"');
    expect(html).not.toContain('>mcp__');
  });
  it('MCP 가 아니면 이름 그대로', () => {
    expect(renderToStaticMarkup(<ToolNameLabel name="Bash" />)).toBe('Bash');
  });
  it('도구 표 이름 칸에도 적용된다', () => {
    const html = renderToStaticMarkup(
      <ToolStatsMatrix stats={[{ tool_name: 'mcp__claude-in-chrome__computer', call_count: 3, avg_duration_ms: 100, total_tokens: 10 } as never]} />,
    );
    expect(html).toContain('mcp-server-chip');
    expect(html).toContain('>computer</span>');
  });
});
