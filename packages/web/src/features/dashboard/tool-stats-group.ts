/**
 * features/dashboard/tool-stats-group.ts — 도구 표 MCP 서버 묶음(F10, 기획 DV-7, 시안 docs-health.html?tab=tools)
 *
 * 왜: 도구 표에 `mcp__claude-in-chrome__computer` 같은 원문이 한 줄씩 흩어져 "어느 MCP 서버가 느리고 자주 실패하나"를
 *   서버 단위로 볼 수 없었다. 기본 도구 한 묶음 + MCP 서버마다 한 묶음으로 나누고 묶음 행에 합계를 둔다.
 *
 * 규칙:
 *   - 내장 도구만 있으면 null — 예전처럼 평평한 표.
 *   - Agent(…)·Skill(…) 호출은 '문서 호출' 묶음으로 따로 둔다(5.0.1 T1 — 기본 도구에 섞여 '도구 40' 이 됐다. 시안은 내장 도구만.
 *     문서 탭에는 실패율이 없어 빼면 Agent 실패율을 볼 곳이 없어지므로 빼지 않고 묶는다).
 *   - 순서: 기본 도구 먼저, MCP 서버는 호출 합 많은 순(같으면 이름순), 문서 호출은 맨 끝. 묶음 안 행 순서는 들어온 순서(호출처 정렬)를 지킨다.
 *   - 합계: 도구 수·호출 합·실패 합(error_count)·토큰 합.
 *
 * 호출 흐름: ToolStatsMatrix → groupToolStats(정렬된 행)
 */
import { splitMcpName } from '../../components/render/ToolNameLabel';
import type { ToolStatRow } from './tool-stats-sort';

export interface ToolGroup {
  /** 'builtin' 또는 'mcp:<서버>'. 펼침 상태 키. */
  key: string;
  /** MCP 서버 이름. 기본 도구 묶음은 null. */
  server: string | null;
  rows: ToolStatRow[];
  calls: number;
  errors: number;
  tokens: number;
}

export const BUILTIN_GROUP_KEY = 'builtin';
export const DOC_CALLS_GROUP_KEY = 'doc-calls';

/** Agent(<type>)·Skill(<name>) 라벨(서버 PROJECT_TOOL_LABEL_EXPR) 또는 맨 Agent·Skill. */
function isDocCall(name: string): boolean {
  return name === 'Agent' || name === 'Skill' || name.startsWith('Agent(') || name.startsWith('Skill(');
}

export function groupToolStats(stats: ReadonlyArray<ToolStatRow>): ToolGroup[] | null {
  const byKey = new Map<string, ToolGroup>();
  for (const s of stats) {
    const mcp = splitMcpName(s.tool_name);
    const key = mcp ? `mcp:${mcp.server}` : isDocCall(String(s.tool_name ?? '')) ? DOC_CALLS_GROUP_KEY : BUILTIN_GROUP_KEY;
    let g = byKey.get(key);
    if (!g) { g = { key, server: mcp?.server ?? null, rows: [], calls: 0, errors: 0, tokens: 0 }; byKey.set(key, g); }
    g.rows.push(s);
    g.calls += s.call_count || 0;
    g.errors += s.error_count || 0;
    g.tokens += s.total_tokens || 0;
  }
  if (byKey.size === 0 || (byKey.size === 1 && byKey.has(BUILTIN_GROUP_KEY))) return null;
  const builtin = byKey.get(BUILTIN_GROUP_KEY);
  const docCalls = byKey.get(DOC_CALLS_GROUP_KEY);
  const servers = [...byKey.values()]
    .filter((g) => g.server !== null)
    .sort((a, b) => b.calls - a.calls || (a.server ?? '').localeCompare(b.server ?? ''));
  return [...(builtin ? [builtin] : []), ...servers, ...(docCalls ? [docCalls] : [])];
}
