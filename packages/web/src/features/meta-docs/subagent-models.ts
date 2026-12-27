/**
 * features/meta-docs/subagent-models.ts — 서브에이전트가 실제로 돈 모델 (ux-clarity F4)
 *
 * 배경: 메타 문서 카탈로그의 에이전트 행은 호출 횟수만 보여 줘, 그 에이전트가 어떤 모델로 돌았는지
 *   (설정한 모델이 실제로 적용됐는지) 알 수 없었다. 서버는 이미 GET /api/stats/subagents 로
 *   (agent_type, 실제 모델) 별 실행 수를 준다(proxy 실측 우선). 화면 사용처가 없던 그 데이터를 잇는다.
 *
 * 책임:
 *  - fetchSubagentModels: GET /api/stats/subagents?from&to&project → 행 목록. 실패는 [] (화면은 칩을 숨긴다).
 *  - summarizeAgentModels: 행 → 에이전트 이름별 모델 목록(실행 수 내림차순). 카탈로그 행 name 과 agent_type 으로 잇는다.
 *
 * 범위: 서버 원본 보존 기간(30일) 안의 기록만 있다 — 그보다 오래된 실행은 칩에 잡히지 않는다.
 *
 * @module features/meta-docs/subagent-models
 */
import { noteAnswer, noteBusy, type OnNote } from '../../lib/reread-stale';
import { z } from 'zod';
import { ApiListEnvelopeSchema, parseApiEnvelope } from '../../schema/api-schema';

const DEFAULT_TIMEOUT_MS = 8000;

const SubagentUsageRowSchema = z
  .object({ agent_type: z.string(), model: z.string(), runs: z.number() })
  .passthrough();
const SubagentUsageEnvelope = ApiListEnvelopeSchema(SubagentUsageRowSchema);

export type SubagentUsageRow = z.infer<typeof SubagentUsageRowSchema>;

export interface AgentModelUse {
  model: string;
  runs: number;
}

/** 에이전트 이름 → 실제 모델 목록(실행 수 내림차순, 같으면 모델 이름순). */
export type AgentModels = ReadonlyMap<string, ReadonlyArray<AgentModelUse>>;

export interface FetchSubagentModelsParams {
  /** 좌측 선택 프로젝트. null 이면 전체. */
  project: string | null;
  from?: number;
  to?: number;
  signal?: AbortSignal;
  onNote?: OnNote;
}

/** GET /api/stats/subagents — 실패(HTTP·형식·중단)는 []. */
export async function fetchSubagentModels(params: FetchSubagentModelsParams): Promise<SubagentUsageRow[]> {
  const usp = new URLSearchParams();
  if (params.from != null) usp.set('from', String(params.from));
  if (params.to != null) usp.set('to', String(params.to));
  if (params.project) usp.set('project', params.project);
  const qs = usp.toString();
  try {
    const res = await fetch(`/api/stats/subagents${qs ? `?${qs}` : ''}`, {
      signal: params.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) {
      await noteBusy(res, params.onNote);
      return [];
    }
    const json: unknown = await res.json();
    const parsed = parseApiEnvelope<{ data: SubagentUsageRow[] }>(
      SubagentUsageEnvelope as z.ZodType<{ data: SubagentUsageRow[] }>,
      json,
    );
    if (parsed.ok) noteAnswer(json, params.onNote);
    return parsed.ok && parsed.data ? parsed.data.data : [];
  } catch {
    return [];
  }
}

/**
 * (agent_type, model) 행 → 에이전트 이름별 모델 목록.
 *  같은 (에이전트, 모델) 이 판정 출처(proxy·requests)만 달라 두 줄로 와도 실행 수를 합친다.
 *  모델을 모르는 행('unknown')과 실행 0 행은 뺀다.
 */
export function summarizeAgentModels(rows: ReadonlyArray<SubagentUsageRow>): AgentModels {
  const byAgent = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!r.agent_type || r.agent_type === 'unknown' || !r.model || r.model === 'unknown' || !(r.runs > 0)) continue;
    const models = byAgent.get(r.agent_type) ?? new Map<string, number>();
    models.set(r.model, (models.get(r.model) ?? 0) + r.runs);
    byAgent.set(r.agent_type, models);
  }
  const out = new Map<string, AgentModelUse[]>();
  for (const [agent, models] of byAgent) {
    out.set(
      agent,
      [...models.entries()]
        .map(([model, runs]) => ({ model, runs }))
        .sort((a, b) => b.runs - a.runs || a.model.localeCompare(b.model)),
    );
  }
  return out;
}

/** 에이전트 하나가 하위 작업으로 실제로 쓴 토큰(/api/stats/subagents, 모델 합산). */
export interface AgentRunTokens {
  runs: number;
  total: number;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

/** 에이전트 이름 → 실사용 토큰. 카탈로그 '호출 생성 토큰' 과 단위가 달라 따로 보인다(ux-clarity 점검 M-6). */
export type AgentTokens = ReadonlyMap<string, AgentRunTokens>;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** 행(에이전트 × 모델)을 에이전트별로 합친다. unknown 에이전트·실행 0 행은 뺀다. */
export function summarizeAgentTokens(rows: ReadonlyArray<SubagentUsageRow>): AgentTokens {
  const out = new Map<string, AgentRunTokens>();
  for (const r of rows) {
    if (!r.agent_type || r.agent_type === 'unknown' || !(r.runs > 0)) continue;
    const a = out.get(r.agent_type) ?? { runs: 0, total: 0, input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
    a.runs += r.runs;
    a.total += num(r.tokens_total);
    a.input += num(r.tokens_input);
    a.output += num(r.tokens_output);
    a.cacheWrite += num(r.cache_creation_tokens);
    a.cacheRead += num(r.cache_read_tokens);
    out.set(r.agent_type, a);
  }
  return out;
}
