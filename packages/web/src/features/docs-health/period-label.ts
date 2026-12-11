/**
 * features/docs-health/period-label.ts — 문서 건강 요약 줄·상세의 기간 이름 (순수 + 훅)
 *
 * 위 기간 메뉴(app-store activeRange)에서 고른 프리셋은 메뉴 이름(main.date-filter.<값>.label)을 그대로 쓴다.
 * 예전엔 범위 길이를 일수로 반올림해 '최근 1시간'·'오늘'도 '최근 1일'로 나왔다(5.0.1 디자이너 3 대조 #6).
 * 프리셋 이름은 메뉴와 같은 함수(components/DateRangeDropdown rangeLabel)로 만든다 — '전체' 는 보관 일수를 알면
 * "보관 기간 전체(30일)" 로 메뉴 글과 같아진다(셸 C5 대조).
 * 사용자 지정 구간과 전체(null)는 이름이 없어 일수로 적는다(fallbackKey, count·days 둘 다 넘김).
 */
import { useTranslation } from 'react-i18next';
import { useAppStore, type ActiveRange } from '../../stores/app-store';
import { rangeLabel } from '../../components/DateRangeDropdown';
import { useRetention } from '../../lib/retention';

type TFunc = (key: string, vars?: Record<string, unknown>) => string;

export function docsHealthPeriodLabel(range: ActiveRange, days: number, t: TFunc, fallbackKey: string, retentionDays?: number | null): string {
  if (range?.type === 'preset') return rangeLabel(range, t, retentionDays);
  return t(fallbackKey, { count: days, days });
}

/** 컴포넌트용 — 지금 고른 기간으로 이름을 만든다. */
export function useDocsHealthPeriodLabel(days: number, fallbackKey: string): string {
  const { t } = useTranslation();
  const range = useAppStore((s) => s.activeRange);
  const retention = useRetention();
  return docsHealthPeriodLabel(range, days, t as TFunc, fallbackKey, retention?.days);
}
