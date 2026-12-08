/**
 * features/dashboard/detail-chart-data.ts — detail 모드 차트 데이터 파생 (순수)
 *
 * 차트 섹션이 detail 모드(세션 선택)일 때 노출하는 두 차트의 입력을 만든다.
 *  1) ContextChart(#contextGrowthChart) — 턴별 누적 토큰 라인. turns 의 prompt 필드를 ContextTurn 으로 통과.
 *  2) 컨텍스트 도넛 — 세션의 *현재* 컨텍스트 사용률 2-슬라이스('context-used' / 'context-free').
 *       - 입력은 서버 /api/sessions/:id 의 anomalies.context_saturation(latest_context_tokens·latest_pct).
 *         최고점(pct)이 아니라 가장 최근 요청 기준이라 /compact 뒤에는 따라 내려간다.
 *       - 한도 = latest_context_tokens / latest_pct(그 요청 모델의 한도). free = 한도 - used.
 *       - _cacheCreation 메타 = used → Chart.tsx 의 cache 모드 가운데 % (분자/슬라이스 합)가 그대로 사용률이 된다.
 *
 *       - awaiting_post_compact(압축 시작 뒤 아직 새 요청이 없음)면 latest_* 는 압축 전 값이다 → 빈 배열.
 *         호출처는 isAwaitingPostCompact 로 '압축 후 측정 대기' 문구를 대신 보인다. 다음 요청이 오면
 *         useSessionLoad(compactSignals·new_proxy_request 다시 받기)가 압축 후 값으로 바꾼다.
 *
 *     ※ 예전 도넛은 '(cache_read + cache_creation) ÷ 입력' 이었다. Claude Code 에서는 늘 99% 근처라 정보가 없고,
 *       가운데 % 가 컨텍스트 사용률로 오해됐다. turns API 가 tool_calls·responses 의 캐시 필드를 빼먹어
 *       첫 턴만 있는 세션은 0% 로도 보였다(ux-clarity A5 — 사용자 결정으로 컨텍스트 % 로 교체).
 *
 * 호출처: app/BrowseLayout.tsx(donutCache useMemo). context_saturation 은 SessionDetailContainer 가
 *   onDetailData 로 함께 올려 준다.
 *
 * @module features/dashboard/detail-chart-data
 */
import type { DonutDatum } from '../../components/chart-data';
import type { ContextTurn } from './context-chart-data';

/** turns 응답 단일 턴(필요 필드만 — 나머지 passthrough). */
export interface SessionTurnLike {
  turn_index?: number;
  prompt?: Record<string, unknown> | null;
  tool_calls?: Array<Record<string, unknown>> | null;
  responses?: Array<Record<string, unknown>> | null;
}

/** 컨텍스트 도넛 슬라이스 라벨(i18n 해석값 — 호출처 주입). */
export interface ContextDonutLabels {
  used: string;
  free: string;
}

/**
 * turns → ContextChart 입력(ContextTurn[]). prompt 필드를 그대로 통과 — computeContextChartModel 이
 * prompt.context_tokens/tokens_input/window_max/model 만 읽으므로 추가 변환 불필요.
 */
export function toContextTurns(turns: ReadonlyArray<SessionTurnLike> | null | undefined): ContextTurn[] {
  return (turns || []).map((t) => ({
    turn_index: t.turn_index,
    prompt: (t.prompt ?? null) as ContextTurn['prompt'],
  }));
}

/** context_saturation 에서 쓰는 필드(서버 metrics anomaly.ts ContextSaturationResult 의 일부). */
interface ContextSaturationLike {
  latest_context_tokens?: number | null;
  latest_pct?: number | null;
  awaiting_post_compact?: boolean | null;
}

/** 압축이 시작됐고 그 뒤 요청이 아직 없어 현재 컨텍스트를 모르는 상태인가(서버 awaiting_post_compact). */
export function isAwaitingPostCompact(ctxSat: unknown): boolean {
  return (ctxSat as ContextSaturationLike | null)?.awaiting_post_compact === true;
}

/**
 * 서버 context_saturation → 현재 컨텍스트 도넛(2-슬라이스). 값이 없으면 빈 배열(no-data).
 *  - used = latest_context_tokens, 한도 = used / latest_pct, free = max(0, 한도 - used).
 *  - tokens<=0 슬라이스 제거. 압축 후 측정 대기면 빈 배열.
 */
export function buildContextDonut(ctxSat: unknown, labels: ContextDonutLabels): DonutDatum[] {
  const c = (ctxSat ?? null) as ContextSaturationLike | null;
  if (isAwaitingPostCompact(c)) return []; // latest_* 는 압축 전 값 — 그리지 않는다.
  const used = Number(c?.latest_context_tokens ?? 0);
  const pct = Number(c?.latest_pct ?? 0);
  if (!(used > 0) || !(pct > 0)) return [];
  const limit = Math.round(used / pct);
  return [
    { id: 'context-used', label: labels.used, tokens: used, _cacheCreation: used },
    { id: 'context-free', label: labels.free, tokens: Math.max(0, limit - used) },
  ].filter((d) => (d.tokens ?? 0) > 0);
}
