/**
 * features/session-detail/ContextSummary.tsx — 컨텍스트 차트 머리 「컨텍스트 창 77% · 770K / 1M」 (5.2 4c-2 · S15)
 *
 * 서버 /api/sessions/:id 의 anomalies.context_saturation 을 그대로 읽는다(D5 — 웹에서 다시 계산하지 않는다).
 *  - % = latest_pct, 쓴 양 = latest_context_tokens, 한도 = latest_window_max. window_max 는 최고점의 것이라 지금과 다를 수 있다.
 *  - 색은 서버 단계(stage warn·critical)로, 진행 중 세션만 칠한다(D5). 끝난 세션은 숫자만.
 *  - 압축 직후 다음 요청 전이면 숫자 대신 「압축 후 측정 대기」(배지와 같은 문구).
 *  - 값이 없으면 아무것도 그리지 않는다(가짜 0 금지).
 * 세션 화면에서 이 %는 여기 한 곳이다(예전 상세 도넛은 숨긴다 — D3).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtToken } from '../../lib/formatters';

type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export interface ContextSummaryValue {
  pct: number;
  used: number | null;
  max: number | null;
  stage: 'warn' | 'critical' | null;
  awaiting: boolean;
}

export function contextSummaryOf(raw: unknown): ContextSummaryValue | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Obj;
  const pct = num(c.latest_pct) ?? num(c.pct);
  if (pct == null) return null;
  const used = num(c.latest_context_tokens) ?? num(c.context_tokens);
  const max = num(c.latest_window_max) ?? num(c.window_max) ?? (used != null && pct > 0 ? Math.round(used / pct) : null);
  const stage = c.stage === 'warn' || c.stage === 'critical' ? c.stage : null;
  return { pct, used, max, stage, awaiting: c.awaiting_post_compact === true };
}

export function ContextSummary({ saturation, live }: { saturation: unknown; live: boolean }): ReactElement {
  const { t } = useTranslation();
  const v = contextSummaryOf(saturation);
  // 값이 없어도 자리는 둔다 — 머리 줄이 양끝 정렬이라 이 칸이 없으면 오른쪽 단추가 왼쪽에 붙었다가 값이 올 때 옮겨 간다.
  if (!v) return <div className="context-summary" />;
  const tone = live && v.stage === 'critical' ? 'error' : live && v.stage === 'warn' ? 'warn' : 'muted';
  return (
    <div className="context-summary" data-tone={tone}>
      <span className="context-summary-label" data-tip={t('ui:session-head.context-tip')}>{t('ui:session-head.context-label')}</span>
      {v.awaiting ? (
        <span className="context-summary-wait" data-tip={t('ui:anomaly.context-saturation.awaiting.tooltip')}>
          {t('ui:anomaly.context-saturation.awaiting.label')}
        </span>
      ) : (
        <>
          <strong className="context-summary-pct num">{`${Math.round(v.pct * 100)}%`}</strong>
          {v.used != null && v.max != null ? (
            <span className="context-summary-used num">{`${fmtToken(v.used)} / ${fmtToken(v.max)}`}</span>
          ) : null}
        </>
      )}
    </div>
  );
}
