/**
 * hub-measure/service.ts — 허브 실측용 집계의 계산 상태(결과 캐시·계산 중·실패).
 *
 * 계산은 payload 를 모두 풀어 7일에 수 초가 걸린다. bun:sqlite 는 동기라 메인 스레드에서 돌리면 그동안 모든 Claude 세션의
 * 요청이 멈추므로, 문서 건강과 같은 Worker 에만 맡긴다. Worker 를 쓸 수 없으면 계산하지 않고 unavailable 을 돌려준다.
 *
 * 외부 노출: getMeasureState, clearMeasureCache
 * 호출자: routes/hub-measure.ts
 */
import type { HookBlockStats, InstructionLoadStats, MeasureQuery, ToolResultStats } from '@spyglass/storage';
import { activeDocsHealthRunner, FAILURE_NOTICE_MS } from '../hit-rate/service';
import type { HumanPromptStats } from './human-prompts';

/** 집계 종류 → 결과. docs-health/compute-worker.ts 의 op 이름과 같다. */
export interface MeasureResults {
  'tool-results': ToolResultStats;
  'instruction-loads': InstructionLoadStats;
  'human-prompts': HumanPromptStats;
  'hook-blocks': HookBlockStats;
}
export type MeasureOp = keyof MeasureResults;

export type MeasureState<T> =
  | { status: 'ready'; value: T; computedMs: number }
  | { status: 'computing' }
  | { status: 'failed'; error: string }
  | { status: 'unavailable' };

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 16;

type Entry =
  | { status: 'computing' }
  | { status: 'failed'; at: number; error: string }
  | { status: 'ready'; at: number; computedMs: number; value: MeasureResults[MeasureOp] };
const entries = new Map<string, Entry>();

/** 테스트용 캐시 비우기. */
export function clearMeasureCache(): void {
  entries.clear();
}

/**
 * 집계 상태. 신선한 값(5분)이 있으면 ready, 없으면 Worker 에 계산을 한 번만 맡기고 computing.
 * 실패는 한 번 돌려준 뒤 지워, 다음 요청이 다시 계산한다. 오래된 실패는 돌려주지 않고 바로 다시 계산한다.
 */
export function getMeasureState<O extends MeasureOp>(op: O, cacheKey: string, query: MeasureQuery, now = Date.now()): MeasureState<MeasureResults[O]> {
  const key = `${op}|${cacheKey}`;
  const hit = entries.get(key);
  if (hit?.status === 'computing') return { status: 'computing' };
  if (hit?.status === 'failed') {
    entries.delete(key);
    if (now - hit.at < FAILURE_NOTICE_MS) return { status: 'failed', error: hit.error };
  }
  if (hit?.status === 'ready' && now - hit.at < CACHE_TTL_MS) return { status: 'ready', value: hit.value as MeasureResults[O], computedMs: hit.computedMs };

  const runner = activeDocsHealthRunner();
  if (!runner?.measure) return { status: 'unavailable' };
  entries.delete(key);
  for (const [k, e] of entries) {
    if (entries.size < CACHE_MAX) break;
    if (e.status !== 'computing') entries.delete(k);
  }
  const computing: Entry = { status: 'computing' };
  entries.set(key, computing);
  const settle = (e: Entry): void => {
    if (entries.get(key) === computing) entries.set(key, e);
  };
  runner.measure(op, query).then(
    (value) => settle({ status: 'ready', at: now, computedMs: Date.now() - now, value }),
    (err: unknown) => settle({ status: 'failed', at: Date.now(), error: err instanceof Error ? err.message : String(err) }),
  );
  return { status: 'computing' };
}
