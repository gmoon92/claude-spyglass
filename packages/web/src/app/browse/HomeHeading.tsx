/**
 * app/browse/HomeHeading.tsx — 홈 화면 머리: 화면 이름 「홈」 · 지금 날짜와 시각 · 기간 단추 (5.2 4b-3, 시안 heading·periodButtons)
 *
 * 책임:
 *  - 화면 이름은 레일과 같은 「홈」(B3).
 *  - 기간 단추 오늘 · 7일 · 30일 · 전체 · 직접 지정(H12). 모델별 사용량·비싼 세션·토큰 많이 쓴 요청 세 카드만 따른다(B1).
 *    기간은 store activeRange 하나(브라우저에 기억 — persist cs.dateRange, 새 설정 키 없음 D2).
 *  - 「전체」 — 모델별 사용량·비싼 세션은 정리 뒤 남은 합계까지, 토큰 많이 쓴 요청은 원본이 남은 기간만 센다(범위는 카드 머리가 적는다).
 *    보관 일수보다 긴 고정 기간만 숨긴다(presetExceedsRetention). 같은 것(보관 30일의 「30일」)은 「전체」 와 값이 달라 둔다.
 *  - 「직접 지정」 은 날짜 두 칸만 있는 드롭다운(DateRangeDropdown showPresets=false). 메뉴는 fixed 로 트리거 아래·창 안
 *    (useFloatingMenuPosition — 조상 overflow 에 잘리지 않게). 바깥을 누르면 닫는다. 예전 「자세히」 머리의 기간 선택을 옮겼다.
 *  - 「주간 요약」 은 지난주를 보는 화면(/weekly)으로 간다. 띠(WeeklyBand)를 닫은 뒤 다시 보는 길이다. 언어 단추는 머리 오른쪽 끝(예전 「자세히」 머리에서 옮김).
 *
 * 의존성: components/DateRangeDropdown·LangSwitcher·use-floating-menu-position, lib/retention, stores/app-store.
 * 호출 흐름: HomeLayout → <HomeHeading/>
 */
import { useRef, useState, type ReactElement } from 'react';
import { useScreenEffect, useWhenHidden } from '../../lib/screen-visible';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { WEEKLY_PATH } from '../app-mode-route';
import { DateRangeDropdown, rangeLabel } from '../../components/DateRangeDropdown';
import { LangSwitcher } from '../../components/LangSwitcher';
import { useFloatingMenuPosition } from '../../components/use-floating-menu-position';
import { presetExceedsRetention, useRetentionState } from '../../lib/retention';
import { useAppStore, type PresetValue } from '../../stores/app-store';
import { QuotaChip } from '../../features/topbar/QuotaChip';
import type { StatusItem } from '../../lib/status-api';

/** 머리 기간 단추 — 시안 periodButtons 순서. 직접 지정은 따로. */
export const HOME_PERIODS: PresetValue[] = ['today', '7d', '30d', 'all'];

/** 지금 날짜·시각 — 1분마다 바꾼다. */
function useNowMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useScreenEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** late — 누른 기간의 값을 오래 기다리는 중. 누른 단추에 점을 보인다(단추 여백 안이라 폭은 그대로). */
export function HomeHeading({ late = false, limits, limitsPending = false }: {
  late?: boolean;
  /** 서버 한도 판정. 없으면 한도 칸이 따로 읽는다. */
  limits?: StatusItem<'limits'>;
  limitsPending?: boolean;
}): ReactElement {
  const { t, i18n } = useTranslation();
  const activeRange = useAppStore((s) => s.activeRange);
  const setActiveRange = useAppStore((s) => s.setActiveRange);
  const { info: retention, pending: retentionPending } = useRetentionState();
  const now = useNowMinute();
  const [customOpen, setCustomOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuStyle = useFloatingMenuPosition(customOpen, triggerRef, menuRef);

  useWhenHidden(() => setCustomOpen(false));
  useScreenEffect(() => {
    if (!customOpen) return;
    const onDocDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('#dateFilter')) setCustomOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [customOpen]);

  const isCustom = activeRange?.type === 'custom';
  // 저장된 기간이 머리 단추에 없는 옛 값(1시간·어제)이면 어느 단추도 눌려 있지 않다 — 카드 머리의 기간 이름이 그 값을 말한다.
  const selected = activeRange == null ? 'all' : activeRange.type === 'preset' ? activeRange.value : null;
  const lang = i18n.language || undefined;
  const dateText = new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric', weekday: 'short' }).format(now);
  const timeText = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(now);

  return (
    <header className="home-heading" data-home-heading>
      <div className="home-heading-title">
        {/* screen-title — 세션 화면 머리(4c)와 같은 클래스로 모양을 맞춘다. */}
        <h1 className="screen-title">{t('ui:window.usage')}</h1>
        <span className="home-heading-sub data-num">{`${dateText} ${timeText}`}</span>
      </div>
      <div className="home-heading-tools">
        <QuotaChip limits={limits} pending={limitsPending} />
        <Link className="home-tool-btn" data-home-weekly to={WEEKLY_PATH}>{t('ui:weekly.title')}</Link>
        {/* 이 브라우저에서 처음 열 때만 — 어떤 단추가 있을지 알 때까지 자리만 두고 보이지 않는다(보였다가 사라지면 줄이 움직인다). */}
        <div className="home-period" {...(retentionPending ? { 'data-pending': '' } : {})} {...(late ? { 'data-late': '' } : {})} role="group" aria-label={t('ui:home-period.aria')} data-tip={t('ui:home-period.tip')}>
          {HOME_PERIODS.filter((v) => !presetExceedsRetention(v, retention?.days)).map((v) => (
            <button
              key={v}
              type="button"
              className="home-period-btn"
              data-period={v}
              aria-pressed={selected === v}
              onClick={() => {
                setActiveRange({ type: 'preset', value: v });
                setCustomOpen(false);
              }}
            >
              {t(`ui:home-period.${v}`)}
            </button>
          ))}
          <div
            className={isCustom ? 'date-filter home-period-custom is-active' : 'date-filter home-period-custom'}
            id="dateFilter"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('.ds-dropdown-trigger')) setCustomOpen((v) => !v);
            }}
          >
            <DateRangeDropdown
              triggerId="home-date-range-trigger"
              menuId="home-date-range-menu"
              activeRange={activeRange}
              open={customOpen}
              triggerRef={triggerRef}
              menuRef={menuRef}
              menuStyle={menuStyle}
              showPresets={false}
              triggerText={isCustom ? rangeLabel(activeRange, t, retention?.days) : t('ui:home-period.custom')}
              onApplyCustom={(from, to) => {
                setActiveRange({ type: 'custom', from, to });
                setCustomOpen(false);
              }}
            />
          </div>
        </div>
        <LangSwitcher />
      </div>
    </header>
  );
}
