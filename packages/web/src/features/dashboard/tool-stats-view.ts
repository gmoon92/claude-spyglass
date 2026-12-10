/**
 * features/dashboard/tool-stats-view.ts — 도구 통계 매트릭스 행 뷰모델 (P3-09)
 *
 * 원본: assets/js/tool-stats.js renderMatrix 의 행 산술(callPct/durPct/durUnavailable/
 *  confidence mark/error badge/token %)을 순수 추출. JSX(ToolStatsMatrix.tsx)가 소비.
 *  data-honesty-ui(ADR-002/003): duration 0 제외 max, confidence 비-high → '*' mark.
 *
 * @module features/dashboard/tool-stats-view
 */
import { displayDurationMs, failRate, isDurationMeasured, type ToolStatRow } from './tool-stats-sort';

/** 매트릭스 행 1건 뷰모델. */
export interface MatrixRowView {
  toolName: string;
  callCount: number;
  callPct: number;
  /** 실행 시간 중앙값(없으면 평균, 0/누락이면 durUnavailable). */
  durMs: number;
  /** 실행 시간 P95(ms). 0 이면 표시하지 않는다. */
  p95Ms: number;
  durBarPct: number;
  durUnavailable: boolean;
  /** Skill·Agent — 실행 시간을 재지 않아 '—'(durUnavailable 과 이유가 다르다). */
  durNotMeasured: boolean;
  tokPct: number;
  /** Math.min(tokPct,100) — token 기여 막대 width. */
  tokBarPct: number;
  /** confidence 비-high → '*' mark 노출 여부 + 툴팁 키. */
  hasLowConf: boolean;
  confTipKey: string;
  /** error_count(>0 이면 badge). */
  errorCount: number;
  /** 실패율(0~1) = 실패 / (완료 + 실패) — tool-stats-sort failRate. */
  failRate: number;
}

/** 매트릭스 전체 뷰모델(빈/정상). max 산정은 duration 0 제외. */
export interface MatrixView {
  maxCalls: number;
  maxDur: number;
  rows: MatrixRowView[];
}

/**
 * 행 배열 → 매트릭스 뷰모델. (원본 renderMatrix 산술 SSoT)
 *  - maxCalls = max(call_count, 1).
 *  - maxDur = max(중앙값>0 인 값, 1) — 0 행·Skill/Agent 는 왜곡 방지로 제외(ADR-003, M-7).
 *  - confidence: error>0 → token-confidence-error, 그 외 low>0 → token-confidence-low.
 */
export function computeMatrixView(stats: ReadonlyArray<ToolStatRow>): MatrixView {
  const maxCalls = Math.max(...stats.map((s) => s.call_count || 0), 1);
  const maxDur = Math.max(...stats.map(displayDurationMs).filter((v) => v > 0), 1);

  const rows: MatrixRowView[] = stats.map((s) => {
    const callPct = Math.round(((s.call_count || 0) / maxCalls) * 100);
    // 중앙값(M-7) — 평균은 21분짜리 한 번에 끌려가 대부분의 실행과 동떨어졌다.
    const durNotMeasured = !isDurationMeasured(s.tool_name);
    const durMs = displayDurationMs(s);
    const durPct = Math.round((durMs / maxDur) * 100);
    const tokPct = s.pct_of_total_tokens || 0;
    const durUnavailable = !durNotMeasured && !durMs;

    const errCount = s.confidence_error_count || 0;
    const lowCount = s.confidence_low_count || 0;
    const hasLowConf = !!s.has_low_confidence || errCount + lowCount > 0;
    const confTipKey = errCount > 0 ? 'common:token-confidence-error' : 'common:token-confidence-low';

    return {
      toolName: s.tool_name ?? '',
      callCount: s.call_count || 0,
      callPct,
      durMs,
      p95Ms: durNotMeasured ? 0 : s.p95_duration_ms || 0,
      durBarPct: durUnavailable || durNotMeasured ? 0 : durPct,
      durUnavailable,
      durNotMeasured,
      tokPct,
      tokBarPct: Math.min(tokPct, 100),
      hasLowConf,
      confTipKey,
      errorCount: s.error_count || 0,
      failRate: failRate(s),
    };
  });

  return { maxCalls, maxDur, rows };
}
