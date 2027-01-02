/**
 * render/session-context.ts — 세션 목록 행의 컨텍스트 칩 판정(순수, ux-clarity F1).
 *
 * 책임: 서버 /api/sessions/context 한 세션 값 + 세션 상태 → 칩 라벨·톤·툴팁.
 *   - 라벨: 현재 컨텍스트 %(반올림). 압축 후 측정 대기면 압축 전 값 대신 '▦'(배지와 같은 표시).
 *   - 톤: 진행 중(live·stale) 세션만 서버 stage 로 경고(warn) / 압축 임박(critical → error).
 *     끝난 세션은 더 압축될 일이 없어 숫자만 차분히(muted).
 * 의존성: picture/context-words(i18n t 는 호출처 주입). 단계 임계(70/85%)는 서버 metrics detectContextSaturation 이 정한다.
 * 호출 흐름: Sidebar SessionList → useSessionsContext → SessionRow(ctx) → sessionContextChip.
 *
 * @module render/session-context
 */
import type { ContextBasis } from '@spyglass/types';
import { autoLine, contextText } from '../picture/context-words';

/** /api/sessions/context 의 세션 한 건(server routes/sessions-context.ts SessionContextItem). */
export interface SessionContextLike {
  latest_pct: number;
  latest_context_tokens?: number;
  latest_at?: number | null;
  basis?: ContextBasis | null;
  stage: 'warn' | 'critical' | null;
  awaiting_post_compact: boolean;
}

export interface SessionContextChip {
  label: string;
  tone: 'muted' | 'warn' | 'error';
  tip: string;
}

type TFn = (key: string, vars?: Record<string, unknown>) => string;

export function sessionContextChip(
  item: SessionContextLike | null | undefined,
  liveState: string,
  t: TFn,
): SessionContextChip | null {
  if (!item) return null;
  if (item.awaiting_post_compact) {
    return { label: '▦', tone: 'muted', tip: t('ui:anomaly.context-saturation.awaiting.tooltip') };
  }
  const pct = Math.round((Number(item.latest_pct) || 0) * 100);
  const live = liveState !== 'ended';
  const byModel = item.basis && autoLine(t, item.basis) === null;
  if (live && item.stage === 'critical') {
    return { label: `${pct}%`, tone: 'error', tip: t('session:rows.context.critical', { pct }) };
  }
  if (live && item.stage === 'warn') {
    return { label: `${pct}%`, tone: 'warn', tip: t('session:rows.context.warn', { pct }) };
  }
  return { label: `${pct}%`, tone: 'muted', tip: byModel ? contextText(t, pct, item.basis) : t('session:rows.context.tip', { pct }) };
}
