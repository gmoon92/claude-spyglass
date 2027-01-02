/**
 * 에이전트 문서 하나가 실행된 횟수와 쓴 양, 실제로 쓴 모델. 응답의 모양은 @spyglass/types picture.ts DocRuns.
 *
 * 실행마다의 모델과 쓴 양은 stats/subagent-usage.ts 가 정한다. 모델마다의 값을 더하면 전체와 같다.
 * 호출자: server routes/docs-health-cases.ts
 */
import type { Database } from 'bun:sqlite';
import type { DocRuns } from '@spyglass/types';
import { usageWeight } from '../domain/usage-weight';
import { round } from './request/token-usage';
import { getSubagentUsage, type SubagentUsageOptions } from './stats/subagent-usage';

export function getDocRuns(db: Database, agent: string, range: Pick<SubagentUsageOptions, 'from' | 'to' | 'project'>): DocRuns {
  const models = new Map<string, { model: string | null; runs: number; weight: number }>();
  const all = { runs: 0, guessed: 0, weight: 0 };
  for (const r of getSubagentUsage(db, range)) {
    if (r.agent_type !== agent) continue;
    const weight = usageWeight({ input: r.tokens_input, output: r.tokens_output, cacheCreation: r.cache_creation_tokens, cacheRead: r.cache_read_tokens });
    const one = models.get(r.model) ?? { model: r.model === 'unknown' ? null : r.model, runs: 0, weight: 0 };
    models.set(r.model, one);
    one.runs += r.runs;
    one.weight += weight;
    all.runs += r.runs;
    all.weight += weight;
    if (r.model_source !== 'proxy') all.guessed += r.runs;
  }
  return { ...all, weight: round(all.weight, 2), models: [...models.values()].map((m) => ({ ...m, weight: round(m.weight, 2) })).sort((a, b) => b.weight - a.weight || b.runs - a.runs) };
}
