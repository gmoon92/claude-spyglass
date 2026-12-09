/**
 * features/dashboard/UsageInsights.tsx — 대시보드 사용량 한 줄 (ux-clarity F3)
 *
 *   [일별 사용량 ▁▃▅▂▇ 오늘 1.2M · 쓴 날 9일 평균 0.8M] [토큰을 가장 많이 쓴 요청: 1) 3.1M 버그 고쳐줘 …]
 *
 * 책임:
 *  - "요즘 얼마나 쓰나": 최근 14일 날짜별 토큰 막대. 막대마다 날짜·토큰·세션 수 툴팁.
 *  - "어디에 토큰이 많이 들었나": 날짜 필터 기간 안에서 토큰을 가장 많이 쓴 요청 3개. 누르면 그 세션 상세로 간다.
 *  - 요청 한 줄은 사용자 입력·경로 원문이라 .usage-top-text 로 가리기(E4) 대상에 둔다.
 *  - 두 칸 모두 데이터가 없으면 아무것도 그리지 않는다(대시보드 나머지는 그대로).
 *
 * 의존성: lib/usage-insights-api.ts(useUsageInsights — 집계는 서버 두 API), lib/formatters(fmtToken·fmtDate),
 *   react-i18next(ui:usage-insights.*). 모양은 cache-panel.css(.cache-panel 행)와 같은 결.
 *
 * 호출 흐름: BrowseLayout .charts-inner(CachePanel 다음, 기본 화면에서만) → <UsageInsights range onSelectSession/>
 *   → useUsageInsights → <UsageInsightsView/>.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDate, fmtToken } from '../../lib/formatters';
import { useUsageInsights, type DailyPoint, type TopRange, type TopRequest } from '../../lib/usage-insights-api';

const K = 'ui:usage-insights';
/** 화면에 보일 요청 수. */
const TOP_SHOWN = 3;

export interface UsageInsightsViewProps {
  daily: DailyPoint[] | null;
  top: TopRequest[] | null;
  onSelectSession: (sessionId: string) => void;
}

/** 순수 뷰. 보일 것이 없으면 null. */
export function UsageInsightsView({ daily, top, onSelectSession }: UsageInsightsViewProps): ReactElement | null {
  const { t } = useTranslation();
  const days = daily && daily.some((d) => d.tokens > 0) ? daily : null;
  const rows = (top ?? []).filter((r) => r.tokens > 0).slice(0, TOP_SHOWN);
  if (!days && rows.length === 0) return null;

  const max = days ? Math.max(...days.map((d) => d.tokens)) : 0;
  const today = days ? days[days.length - 1] : null;
  // 평균은 쓴 날로만 나눈다 — 쉰 날(0)까지 14로 나누면 하루 사용량의 절반쯤으로 보여, 옆 '토큰 · 최근 24시간' 카드와
  // 규모가 어긋나 보였다(ux-clarity X4). 정의(입력+출력+캐시 쓰기·읽기)는 카드와 같다.
  const usedDays = days ? days.filter((d) => d.tokens > 0) : [];
  const avg = usedDays.length ? usedDays.reduce((s, d) => s + d.tokens, 0) / usedDays.length : 0;

  return (
    <div className="usage-insights" role="group" aria-label={t(`${K}.aria`)}>
      {days ? (
        <div className="usage-section usage-daily">
          <span className="cache-panel-label" data-tip={t(`${K}.daily-tip`)}>
            {t(`${K}.daily-label`)}
          </span>
          <div className="usage-day-bars">
            {days.map((d) => (
              <span
                key={d.date}
                className="usage-day"
                data-tip={t(`${K}.day-tip`, { date: d.date, tokens: fmtToken(d.tokens), sessions: d.sessions })}
              >
                <span className="usage-day-bar" style={{ height: `${max > 0 ? Math.round((d.tokens / max) * 100) : 0}%` }} />
              </span>
            ))}
          </div>
          <span className="usage-daily-sum">
            {t(`${K}.today`, { tokens: fmtToken(today?.tokens) })}
            {' · '}
            {t(`${K}.average`, { days: usedDays.length, tokens: fmtToken(Math.round(avg)) })}
          </span>
        </div>
      ) : null}
      {rows.length > 0 ? (
        <div className="usage-section usage-top">
          <span className="cache-panel-label" data-tip={t(`${K}.top-tip`)}>
            {t(`${K}.top-label`)}
          </span>
          <ol className="usage-top-list">
            {rows.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="usage-top-row"
                  data-tip={t(`${K}.top-row-tip`, { tokens: fmtToken(r.tokens), time: fmtDate(r.timestamp) })}
                  onClick={() => onSelectSession(r.sessionId)}
                >
                  <span className="usage-top-tokens">{fmtToken(r.tokens)}</span>
                  <span className="usage-top-text">{r.text}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

/** 대시보드 사용량 한 줄 — 읽기 전이거나 둘 다 실패하면 아무것도 그리지 않는다. */
export function UsageInsights({
  range,
  onSelectSession,
}: {
  /** 대시보드 날짜 필터 기간 — "토큰을 가장 많이 쓴 요청" 에만 쓴다(일별 추이는 늘 최근 14일). */
  range?: TopRange;
  onSelectSession: (sessionId: string) => void;
}): ReactElement | null {
  const { daily, top } = useUsageInsights(range);
  return <UsageInsightsView daily={daily} top={top} onSelectSession={onSelectSession} />;
}
