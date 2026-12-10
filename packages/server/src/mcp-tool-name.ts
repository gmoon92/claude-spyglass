/**
 * MCP tool_name 파서
 *
 * @description `mcp__<server>__<tool>` 풀네임을 server / tool 두 부분으로 분해한다.
 *  - server 자체에 `_` 가 들어갈 수는 있으나 `__` 는 분리자 전용으로 약속돼 있으므로
 *    parts[1] 만 server 로 잡고 parts.slice(2).join('__') 를 tool 로 복원한다.
 *  - 'mcp__' prefix 가 없거나 분리자가 부족하면 null 을 반환해 호출 측이 단일 단위로 처리하도록 한다.
 *
 * 호출자(현재):
 *  - routes/meta-docs.ts buildEgoFlowGraph — ego-graph mcp 컬럼 그룹핑 시 server 추출.
 *
 * 향후 통합 후보(out-of-scope, 본 PR에서는 손대지 않음):
 *  - packages/tui/src/lib/format.ts compressToolName
 *  - packages/web/assets/js/tool-colors.js
 *  - packages/web/assets/js/session-detail/turn-rows.js
 */

export type ParsedMcpToolName = {
  /** mcp 서버 식별자 (e.g. 'redmine'). */
  server: string;
  /** 서버 내부 도구 이름 (e.g. 'getIssue'). 분리자(`__`)가 더 있어도 join 으로 보존한다. */
  tool: string;
};

const PREFIX = 'mcp__';

/**
 * `mcp__<server>__<tool>` 풀네임을 분해한다.
 *
 * @example
 *   parseMcpToolName('mcp__redmine__getIssue')  // { server: 'redmine', tool: 'getIssue' }
 *   parseMcpToolName('mcp__redmine__sub__op')   // { server: 'redmine', tool: 'sub__op' }
 *   parseMcpToolName('Read')                    // null
 *   parseMcpToolName('mcp__redmine')            // null (분리자 부족)
 */
export function parseMcpToolName(name: string): ParsedMcpToolName | null {
  if (!name.startsWith(PREFIX)) return null;
  const parts = name.split('__');
  // ['mcp', '<server>', '<tool>', ...] 최소 길이 3.
  if (parts.length < 3) return null;
  const server = parts[1];
  if (!server) return null;
  const tool = parts.slice(2).join('__');
  if (!tool) return null;
  return { server, tool };
}

/** 도구 통계 행의 출처 묶음(ADR-006) — 기본 도구·MCP 서버·플러그인. */
export type ToolSource = { kind: 'builtin' | 'mcp' | 'plugin'; name: string | null };

/** Claude Code 가 플러그인 MCP 서버 이름에 붙이는 접두(`mcp__plugin_<플러그인>_<서버>__<도구>`). */
const PLUGIN_MCP_PREFIX = 'plugin_';

/**
 * 도구 통계 라벨 → 출처. 웹은 이 값만 읽는다(CON-023 — 이름 해석은 서버 한 곳).
 *   - `mcp__<server>__<tool>`                → mcp, server
 *   - `mcp__plugin_<rest>__<tool>`           → plugin, rest (플러그인·서버 이름 모두 `_` 를 쓸 수 있어 둘로 나누지 않는다)
 *   - `Skill(<plugin>:<skill>)`·`Agent(<plugin>:<agent>)` → plugin, plugin (getProjectToolStats 라벨, aggregate-tool.ts)
 *   - 그 밖(분리자가 모자란 mcp 이름 포함)    → builtin
 */
export function toolSource(label: string): ToolSource {
  const mcp = parseMcpToolName(label);
  if (mcp) {
    return mcp.server.startsWith(PLUGIN_MCP_PREFIX) && mcp.server.length > PLUGIN_MCP_PREFIX.length
      ? { kind: 'plugin', name: mcp.server.slice(PLUGIN_MCP_PREFIX.length) }
      : { kind: 'mcp', name: mcp.server };
  }
  const inner = /^(?:Skill|Agent)\((.+)\)$/.exec(label)?.[1];
  const colon = inner ? inner.indexOf(':') : -1;
  if (inner && colon > 0) return { kind: 'plugin', name: inner.slice(0, colon) };
  return { kind: 'builtin', name: null };
}
