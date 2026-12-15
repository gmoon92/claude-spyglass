/**
 * app/browse/ChartActions.tsx — 차트 칸(#chartSection) 머리 오른쪽: 기간 선택 · 언어 · 접기 단추.
 *
 * 책임:
 *  - 홈(「자세히」 머리)과 세션 상세(차트 머리)가 같이 쓴다. 홈과 세션 화면을 나누며(5.2 4a-1) BrowseLayout 에서 그대로 옮겼다.
 *  - 기간 드롭다운 열림·바깥 클릭 닫기·메뉴 위치(fixed — 조상 overflow 클리핑 회피)를 이 안에서 가진다.
 *  - 기간은 store activeRange 하나(persist cs.dateRange). 상세에서는 세션 단위 값이라 기간 선택을 그리지 않는다
 *    (예전에도 CSS #chartSection.chart-mode-detail .date-filter 로 숨겼다).
 *
 * 의존성: components/DateRangeDropdown·LangSwitcher·use-floating-menu-position, stores/app-store.
 * 호출 흐름: HomeLayout / SessionsLayout → <ChartActions collapsed onToggle dateFilter/>
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { DateRangeDropdown } from '../../components/DateRangeDropdown';
import { LangSwitcher } from '../../components/LangSwitcher';
import { useFloatingMenuPosition } from '../../components/use-floating-menu-position';
import { useAppStore, type PresetValue } from '../../stores/app-store';

export interface ChartActionsProps {
  /** 차트 칸이 접혀 있나 — 접기 단추 화살표·aria-expanded. */
  collapsed: boolean;
  onToggle: () => void;
  /** 기간 선택을 그리나(홈만). */
  dateFilter: boolean;
}

export function ChartActions({ collapsed, onToggle, dateFilter }: ChartActionsProps): ReactElement {
  const { t } = useTranslation();
  const activeRange = useAppStore((s) => s.activeRange);
  const setActiveRange = useAppStore((s) => s.setActiveRange);
  // date-filter 드롭다운 열림(트리거 클릭 토글 + 바깥클릭 닫기). 데이터 refilter 는 store activeRange 소비처 책임.
  const [dateOpen, setDateOpen] = useState(false);
  // 메뉴(fixed) 위치 계산 — 트리거 기준 우측 정렬. 조상 overflow:hidden 클리핑 회피용 fixed.
  const dateTriggerRef = useRef<HTMLButtonElement>(null);
  const dateMenuRef = useRef<HTMLDivElement>(null);
  const dateMenuStyle = useFloatingMenuPosition(dateOpen, dateTriggerRef, dateMenuRef);

  // date-filter 바깥 클릭 시 닫기(원본 dropdown outside-close).
  useEffect(() => {
    if (!dateOpen) return;
    const onDocDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('#dateFilter')) setDateOpen(false);
    };
    const doc = (globalThis as { document?: Document }).document;
    doc?.addEventListener('mousedown', onDocDown);
    return () => doc?.removeEventListener('mousedown', onDocDown);
  }, [dateOpen]);

  return (
    <div className="chart-actions">
      {dateFilter ? (
        <div
          className="date-filter"
          id="dateFilter"
          onClick={(e) => {
            // 트리거 클릭 → 열림 토글(원본 dropdown trigger). 메뉴 내부 클릭은 토글하지 않음.
            if ((e.target as HTMLElement).closest('.ds-dropdown-trigger')) setDateOpen((v) => !v);
          }}
        >
          <DateRangeDropdown
            activeRange={activeRange}
            open={dateOpen}
            triggerRef={dateTriggerRef}
            menuRef={dateMenuRef}
            menuStyle={dateMenuStyle}
            onSelectPreset={(v: PresetValue) => {
              setActiveRange({ type: 'preset', value: v });
              setDateOpen(false);
            }}
            onApplyCustom={(from, to) => {
              setActiveRange({ type: 'custom', from, to });
              setDateOpen(false);
            }}
          />
        </div>
      ) : null}
      {/* lang-switcher — react-i18next 단일 진입점(LangSwitcher). */}
      <LangSwitcher />
      <button
        className="btn-toggle"
        id="btnToggleChart"
        type="button"
        data-tip={t('ui:html.chart-section.toggle-title')}
        aria-label={t('ui:html.chart-section.toggle-aria')}
        aria-expanded={!collapsed}
        aria-controls="chartSection"
        onClick={onToggle}
      >
        <svg className="ds-chevron" data-dir={collapsed ? 'up' : 'down'} aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M2 4.5L6 8.5L10 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}
