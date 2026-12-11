/**
 * components/DateRangeDropdown.tsx — 날짜 범위 드롭다운 컴포넌트 (P2-08)
 *
 * 원본: assets/js/components/date-range-dropdown.js mountDateRangeDropdown.
 *  - combobox(trigger) + listbox(menu) + option(item) 패턴, WAI-ARIA 1.2 (date-range-dropdown.js:4-9).
 *  - 프리셋 6개: 1h/today/yesterday/7d/30d/all (:24 PRESETS).
 *  - 트리거 라벨/aria-selected 동기화는 활성 range 기준(:84-97 syncFromState).
 *  - custom range footer: from/to input + apply 버튼, listbox 외부(:278-296 renderShell).
 *
 * 원본 대비 변경(신규 계약):
 *  - 명령형 mount(container.innerHTML 주입 + 전역 document 리스너) → controlled React 컴포넌트.
 *    활성 range 의 SSoT 는 호출처(app-store activeRange 슬라이스, api.js setActiveRange/getActiveRange).
 *    컴포넌트는 activeRange prop 으로 라벨/aria-selected 를 그리고, 선택 시 콜백으로 통지만 한다.
 *  - 키보드/포커스/외부클릭/floating 위치 계산 등 명령형 상호작용은 후속 페이즈(hooks)로 분리.
 *    본 컴포넌트는 "DOM 계약 + 스토어 연동" 범위(P2-08)에 한정 — open/close 상태는 hidden 토글 prop.
 *  - i18n 은 react-i18next useTranslation 으로 직접 구독(ui.main.date-filter.* 키). custom 트리거
 *    라벨(formatCustom)은 locale 무관 ISO(YYYY-MM-DD) 포맷이라 모듈 순수 헬퍼로 캡슐화.
 *  - custom from/to 는 controlled state(useState) — 과거 apply 핸들러가 closest('.ds-dropdown-footer')
 *    + querySelector('[data-role=custom-from/to]') 로 DOM 을 역참조해 input 값을 읽던 명령형을 폐기하고,
 *    React state(customFrom/customTo)를 직접 읽는다(DOM 역참조 제거 — 선언형 controlled 입력).
 *  - floating 위치는 menuStyle prop(useFloatingMenuPosition 반환 CSSProperties)을 .ds-dropdown-menu 의
 *    JSX style 로 바인딩 — 훅이 menu.style 을 직접 변형하던 결선 폐기(소비처가 style 주입).
 *
 * 셀렉터 계약 유지(arch §2.2): ds-dropdown(data-component) / ds-dropdown-trigger(role=combobox)
 *   / ds-dropdown-listbox(role=listbox) / ds-dropdown-item(role=option, data-value, aria-selected)
 *   / data-role="custom-from|custom-to|custom-apply|custom-warn".
 *
 * date-range 회귀 0: 원본 .js 무수정·병존. PresetValue/ActiveRange 형태는 app-store 와 동일.
 *
 * @module components/DateRangeDropdown
 */
import { useState, type CSSProperties, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useRetention } from '../lib/retention';
import type { ActiveRange, PresetValue } from '../stores/app-store';

/** 프리셋 순서 SSoT — 원본 date-range-dropdown.js:24 PRESETS 1:1 (custom 은 footer 로 분리). */
export const DATE_RANGE_PRESETS: PresetValue[] = ['1h', 'today', 'yesterday', '7d', '30d', 'all'];

/** 여러 날짜를 덮는 고정 선택지의 길이(일). 하루 안쪽(1h·today·yesterday)과 'all' 은 숨길 대상이 아니다. */
const PRESET_DAYS: Partial<Record<PresetValue, number>> = { '7d': 7, '30d': 30 };

/**
 * 보일 고정 선택지 — 길이가 보관 일수 이상이면 '보관 기간 전체' 와 같은 범위라 숨긴다(5.1 C5, 검증 판정 F12).
 * 보관 30일이면 '최근 30일' 이 빠지고, 365일이면 둘 다 남는다. 보관 일수를 모르면(읽기 전·옛 서버) 숨기지 않는다.
 */
export function visiblePresets(retentionDays: number | null | undefined): PresetValue[] {
  if (retentionDays == null) return DATE_RANGE_PRESETS;
  return DATE_RANGE_PRESETS.filter((v) => { const d = PRESET_DAYS[v]; return d === undefined || d < retentionDays; });
}

/**
 * 숨긴 선택지를 전에 골라 둔 경우(cs.dateRange 에 '30d' 저장) — 범위가 '보관 기간 전체' 와 같으니 표시·선택을 'all' 로 본다.
 * 요청 값은 바꾸지 않는다(같은 범위라 결과도 같다).
 */
function shownPreset(preset: string | null, retentionDays: number | null | undefined): string | null {
  return preset !== null && preset !== 'all' && !visiblePresets(retentionDays).includes(preset as PresetValue) ? 'all' : preset;
}

export interface DateRangeDropdownProps {
  /** 활성 range(controlled). 호출처가 app-store.activeRange 를 주입. null 은 'all' 로 폴백 표시. */
  activeRange: ActiveRange;
  /** 메뉴 열림 여부(명령형 상호작용은 후속 hooks; 본 컴포넌트는 표현만). 기본 닫힘(hidden). */
  open?: boolean;
  /** 트리거 id(aria-controls 연결). 기본 'cs-date-range-trigger'. */
  triggerId?: string;
  /** 메뉴 id. 기본 'cs-date-range-menu'. */
  menuId?: string;
  /** 프리셋 선택 통지. 호출처가 setActiveRange({type:'preset',value}) 로 스토어 갱신. */
  onSelectPreset?: (value: PresetValue) => void;
  /** custom range 적용 통지. 호출처가 setActiveRange({type:'custom',from,to}) 로 스토어 갱신. */
  onApplyCustom?: (from: number, to: number) => void;
  /** 트리거 ref — 호출처가 useFloatingMenuPosition 으로 메뉴 위치를 계산하기 위해 주입(선택). */
  triggerRef?: RefObject<HTMLButtonElement>;
  /** 메뉴(fixed) ref — 위치 계산 대상(크기 실측). 미주입 시 메뉴는 dropdown.css 기본 top/left(0,0). */
  menuRef?: RefObject<HTMLDivElement>;
  /** 메뉴(fixed) 인라인 style — 호출처가 useFloatingMenuPosition 반환값을 주입. 미주입 시 css 기본값. */
  menuStyle?: CSSProperties;
}

/**
 * input[type=date] 의 ISO(YYYY-MM-DD) → 로컬 자정 ms. 레거시 isoDateToLocalMs 1:1.
 *   Date.parse(ISO) 는 UTC 자정으로 해석되어 TZ 만큼 어긋나므로 쓰지 않는다(원본 동일 회피).
 *   endOfDay=true 면 23:59:59.999 로 — 종료일을 그날 전체 포함(레거시 to 계약).
 */
function isoDateToLocalMs(iso: string, endOfDay = false): number {
  if (!iso) return NaN;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return NaN;
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (endOfDay) dt.setHours(23, 59, 59, 999);
  return dt.getTime();
}

/** 활성 range 에서 현재 선택 프리셋 값(custom 이면 매칭 없음 → null). */
function selectedPreset(ar: ActiveRange): string | null {
  if (ar && ar.type === 'preset') return ar.value;
  if (ar == null) return 'all'; // null → 호출자 default('all') 폴백 의미 1:1 (api.js)
  return null; // custom
}

/**
 * custom range 트리거 라벨 — from/to ms → 'YYYY-MM-DD ~ YYYY-MM-DD'(ISO slice, locale 무관).
 * 원본 BrowseLayout dateLabeler.formatCustom 1:1 (i18n 비의존이라 순수 모듈 헬퍼로 캡슐화).
 */
function formatCustomRange(from: number, to: number): string {
  const fmt = (ms: number): string => {
    const d = new Date(ms);
    return Number.isFinite(ms) ? d.toISOString().slice(0, 10) : '';
  };
  return `${fmt(from)} ~ ${fmt(to)}`;
}

/** '전체' 라벨 — 보관 일수를 알면 "보관 기간 전체(30일)", 모르면 일수 없이(F12). 일수는 서버 값(lib/retention). */
function allLabel(t: (key: string, vars?: Record<string, unknown>) => string, retentionDays?: number | null): string {
  return retentionDays != null ? t('ui:main.date-filter.all.label-days', { days: retentionDays }) : t('ui:main.date-filter.all.label');
}

/**
 * 활성 기간의 표시 라벨 — 드롭다운 트리거와 같은 문자열. 대시보드의 기간 표시(품질·누적 묶음, 도넛)가 공유한다
 * (ux-clarity D2: 예전엔 '전체 기간' 고정 문구라 기간 필터와 어긋났다).
 */
export function rangeLabel(
  ar: ActiveRange,
  t: (key: string, vars?: Record<string, unknown>) => string,
  retentionDays?: number | null,
): string {
  if (ar && ar.type === 'custom') return formatCustomRange(ar.from, ar.to);
  const preset = shownPreset(selectedPreset(ar), retentionDays) ?? 'all';
  return preset === 'all' ? allLabel(t, retentionDays) : t(`ui:main.date-filter.${preset}.label`);
}

export function DateRangeDropdown({
  activeRange,
  open = false,
  triggerId = 'cs-date-range-trigger',
  menuId = 'cs-date-range-menu',
  onSelectPreset,
  onApplyCustom,
  triggerRef,
  menuRef,
  menuStyle,
}: DateRangeDropdownProps) {
  const { t } = useTranslation();
  const listboxId = `${menuId}-listbox`;
  const isCustom = !!activeRange && activeRange.type === 'custom';
  // 트리거 라벨 — preset 이면 ui.main.date-filter.<v>.label, custom 이면 ISO range 포맷(rangeLabel 단일 출처).
  const retention = useRetention();
  const selected = shownPreset(selectedPreset(activeRange), retention?.days);
  const triggerLabel = rangeLabel(activeRange, t, retention?.days);
  // custom from/to 입력값 controlled state — DOM 역참조(closest/querySelector) 제거. ISO(YYYY-MM-DD) 문자열.
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  return (
    <div className="ds-dropdown" data-component="date-range-dropdown">
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        className="ds-dropdown-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={listboxId}
        aria-label={t('ui:main.date-filter.trigger-aria')}
        {...(isCustom ? {} : { title: t(`ui:main.date-filter.${selected ?? 'all'}.title`) })}
      >
        <span className="ds-dropdown-trigger-label">{triggerLabel}</span>
      </button>
      <div ref={menuRef} id={menuId} className="ds-dropdown-menu" hidden={!open} style={menuStyle}>
        <ul id={listboxId} role="listbox" className="ds-dropdown-listbox" aria-labelledby={triggerId}>
          {visiblePresets(retention?.days).map((value, i) => (
            <li
              key={value}
              id={`${triggerId}-opt-${i}`}
              role="option"
              className="ds-dropdown-item"
              data-value={value}
              aria-selected={selected === value ? 'true' : 'false'}
              data-tip={t(`ui:main.date-filter.${value}.title`)}
              onClick={() => onSelectPreset?.(value)}
            >
              {value === 'all' ? allLabel(t, retention?.days) : t(`ui:main.date-filter.${value}.label`)}
            </li>
          ))}
        </ul>
        <div className="ds-dropdown-footer" role="group" aria-label={t('ui:main.date-filter.custom.label')}>
          <label className="ds-dropdown-footer-field">
            <span className="ds-dropdown-footer-label-text">{t('ui:main.date-filter.custom.from')}</span>
            <input
              type="date"
              data-role="custom-from"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.currentTarget.value)}
            />
          </label>
          <label className="ds-dropdown-footer-field">
            <span className="ds-dropdown-footer-label-text">{t('ui:main.date-filter.custom.to')}</span>
            <input
              type="date"
              data-role="custom-to"
              value={customTo}
              onChange={(e) => setCustomTo(e.currentTarget.value)}
            />
          </label>
          <div className="ds-dropdown-footer-warn" data-role="custom-warn" hidden />
          <button
            type="button"
            className="ds-dropdown-footer-apply"
            data-role="custom-apply"
            onClick={() => {
              // controlled state(customFrom/customTo)를 읽어 로컬 자정(from)/종일(to) ms 로 변환 후 통지
              //   (레거시 applyCustomRange 1:1, DOM 역참조 없이 React state 직접 사용).
              //   from <= to 순서 가드(레거시 동치) — 역순/무효는 무시(no-op). 90일 경고는 후속 hooks.
              const from = isoDateToLocalMs(customFrom, false);
              const to = isoDateToLocalMs(customTo, true);
              if (Number.isFinite(from) && Number.isFinite(to) && from <= to) onApplyCustom?.(from, to);
            }}
          >
            {t('ui:main.date-filter.custom.apply')}
          </button>
        </div>
      </div>
    </div>
  );
}
