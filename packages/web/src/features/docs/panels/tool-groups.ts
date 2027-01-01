/** features/docs/panels/tool-groups.ts — 도구 통계를 기본 도구, 문서, 연결한 서비스로 묶고 차례를 정한다. 호출: ToolsGroup */
import type { ToolStatRow } from '../../dashboard/tool-stats-sort';

export const TOOL_ORDERS = ['fails', 'time', 'tokens'] as const;
export type ToolOrder = (typeof TOOL_ORDERS)[number];
/** /api/tool-stats 의 행. source 는 서버가 이름을 풀어 준 것이다. */
export type SourcedTool = ToolStatRow & { tool_name: string; source?: { kind: 'builtin' | 'mcp' | 'plugin'; name: string | null } };
export interface ToolGroup { key: string; /** 연결한 서비스의 이름. 기본 도구와 문서면 null. */ name: string | null; tools: SourcedTool[]; calls: number; failures: number }

const DOC = /^(Skill|Agent)\((.+)\)$/;
/** 이보다 적게 쓴 도구는 한 번만 실패해도 비율이 크다. 실패율로 세울 때 뒤로 보낸다. */
const ENOUGH = 10;

export const failRate = (r: ToolStatRow): number => (r.call_count ? (r.error_count ?? 0) / r.call_count : 0);

const COMPARE: Record<ToolOrder, (a: SourcedTool, b: SourcedTool) => number> = {
  fails: (a, b) => Number((b.call_count ?? 0) >= ENOUGH) - Number((a.call_count ?? 0) >= ENOUGH) || failRate(b) - failRate(a),
  time: (a, b) => (b.p50_duration_ms ?? 0) - (a.p50_duration_ms ?? 0),
  tokens: (a, b) => (b.total_tokens ?? 0) - (a.total_tokens ?? 0),
};

/** 묶음의 머리를 뗀 도구의 이름. */
export const shortTool = (name: string): string => DOC.exec(name)?.[2] ?? (name.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name);

/** 기본 도구, 문서, 서비스는 많이 쓴 것부터. */
export function groupTools(rows: readonly ToolStatRow[], order: ToolOrder): ToolGroup[] {
  const groups = new Map<string, ToolGroup>([['builtin', { key: 'builtin', name: null, tools: [], calls: 0, failures: 0 }], ['docs', { key: 'docs', name: null, tools: [], calls: 0, failures: 0 }]]);
  for (const r of rows as readonly SourcedTool[]) {
    if (!r.tool_name || !r.call_count) continue;
    const name = r.source?.name ?? null;
    const key = DOC.test(r.tool_name) ? 'docs' : name === null ? 'builtin' : `service:${name}`;
    const group = groups.get(key) ?? { key, name, tools: [], calls: 0, failures: 0 };
    groups.set(key, group);
    group.tools.push(r);
    group.calls += r.call_count;
    group.failures += r.error_count ?? 0;
  }
  const [builtin, docs, ...services] = [...groups.values()];
  return [builtin!, docs!, ...services.sort((a, b) => b.calls - a.calls)].filter((g) => g.tools.length > 0)
    .map((g) => ({ ...g, tools: g.tools.sort((a, b) => COMPARE[order](a, b) || (b.call_count ?? 0) - (a.call_count ?? 0)) }));
}
