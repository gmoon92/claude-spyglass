/**
 * ToolNameLabel — 도구 이름 표시. MCP 도구(`mcp__<서버>__<도구>`)는 서버 칩 + 도구 이름으로 보인다(nondev #23).
 *
 * 책임: 원문 `mcp__claude-in-chrome__javascript_tool` 을 [claude-in-chrome] javascript_tool 로 나눠 보인다.
 *   MCP 가 아니면 이름 그대로. 원문 전체는 호출자가 data-tip 등으로 따로 보인다(검색·복사용).
 * 의존성: 디자인 시스템 칩(.ds-chip[data-tone="mcp"], assets/css/design-system/chips/chip.css).
 * 호출 흐름: ToolStatsMatrix(도구 표 이름 칸)·cells.tsx(최근 요청 표 대상 칸) → splitMcpName → 렌더.
 */
import type { ReactElement } from 'react';

const MCP_PREFIX = 'mcp__';

/** `mcp__<서버>__<도구>` → { server, tool }. 형식이 아니면 null. 도구 이름에 `__` 가 있어도 서버 뒤 전부를 도구로 본다. */
export function splitMcpName(name: string | null | undefined): { server: string; tool: string } | null {
  if (!name || !name.startsWith(MCP_PREFIX)) return null;
  const rest = name.slice(MCP_PREFIX.length);
  const sep = rest.indexOf('__');
  if (sep <= 0 || sep + 2 >= rest.length) return null;
  return { server: rest.slice(0, sep), tool: rest.slice(sep + 2) };
}

export function ToolNameLabel({ name }: { name: string }): ReactElement {
  const mcp = splitMcpName(name);
  if (!mcp) return <>{name}</>;
  return (
    <span className="mcp-tool-label" data-tip={name}>
      <span className="ds-chip mcp-server-chip" data-tone="mcp">{mcp.server}</span>
      <span className="mcp-tool-name">{mcp.tool}</span>
    </span>
  );
}
