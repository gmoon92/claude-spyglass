/**
 * app/browse/ChartActions.tsx — 세션 상세 차트 칸(#chartSection) 머리 오른쪽: 언어 · 접기 단추.
 *
 * 책임:
 *  - 세션 상세(차트 머리)가 쓴다. 홈의 기간 선택은 화면 머리 기간 단추(HomeHeading)로 옮겼다(5.2 4b-3).
 *    상세는 세션 단위 값이라 기간 선택이 없다.
 *
 * 의존성: components/LangSwitcher.
 * 호출 흐름: SessionsLayout → <ChartActions collapsed onToggle/>
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LangSwitcher } from '../../components/LangSwitcher';

export interface ChartActionsProps {
  /** 차트 칸이 접혀 있나 — 접기 단추 화살표·aria-expanded. */
  collapsed: boolean;
  onToggle: () => void;
}

export function ChartActions({ collapsed, onToggle }: ChartActionsProps): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="chart-actions">
      {/* lang-switcher — react-i18next 단일 진입점(LangSwitcher). */}
      <LangSwitcher />
      <button
        className="btn-toggle"
        id="btnToggleChart"
        type="button"
        data-tip={t('ui:html.chart-section.toggle-title')}
        aria-label={t('ui:html.chart-section.toggle-aria')}
        aria-expanded={!collapsed}
        aria-controls="sessionChartBody"
        onClick={onToggle}
      >
        <svg className="ds-chevron" data-dir={collapsed ? 'up' : 'down'} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M2 4.5L6 8.5L10 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}
