/**
 * features/docs-health/interrupt-count.tsx — 문서 '중단' 칸(5.1 K12). 문서 표와 상세 패널이 같은 규칙을 쓴다.
 *
 * 책임:
 *  - useInterruptsHeadTip: 머리 툴팁 "중단은 {날짜}부터 셉니다." 날짜는 서버 interrupts_since 를 그대로 적는다(화면은 계산하지 않음).
 *    고른 기간이 전부 출처 이전이면 "고른 기간은 그보다 앞서 비어 있습니다." 를 붙인다. 시작 시각이 없으면 툴팁 없음.
 *  - InterruptValue: 문서 표 칸 — 셀 수 없음(null) "—" + 칸 툴팁, 실제 0 은 흐린 0, 그 밖은 수.
 *  - InterruptCount: 상세 판정 수 한 칸(dt·dd) — 같은 규칙.
 *  기호 "—" 는 다른 빈 칸과 같은 기호이고, 뜻은 툴팁으로 가른다(시안 docs-health·docs-health-detail state=stop-before).
 *
 * 의존성: react-i18next, lib/formatters(fmt), lib/i18n-utils(getLocale).
 * 호출 흐름: features/meta-docs/MetaDocsCatalog(중단 열), features/docs-health/DocsHealthDetail(Verdict 판정 수).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmt } from '../../lib/formatters';
import { getLocale } from '../../lib/i18n-utils';

/** 출처 시작 날짜 — 월·일(예: ko '12월 2일', en 'December 2'). */
function sinceDate(ts: number): string {
  return new Intl.DateTimeFormat(getLocale(), { month: 'long', day: 'numeric' }).format(new Date(ts));
}

/** 머리 툴팁. since 가 없으면 undefined(툴팁을 달지 않는다). allBefore = 고른 기간이 전부 출처 이전. */
export function useInterruptsHeadTip(since: number | null, allBefore: boolean): string | undefined {
  const { t } = useTranslation();
  if (since == null) return undefined;
  const date = sinceDate(since);
  return allBefore
    ? t('ui:docs-health.interrupts.since-before-tip', { date })
    : t('ui:docs-health.interrupts.since-tip', { date });
}

/** 문서 표 칸 내용. faintClass 는 그 표의 흐린 글자 클래스. */
export function InterruptValue({ value, faintClass }: { value: number | null; faintClass: string }): ReactElement {
  const { t } = useTranslation();
  if (value === null) return <span className={faintClass} data-tip={t('ui:docs-health.interrupts.before-tip')}>—</span>;
  if (value === 0) return <span className={faintClass}>0</span>;
  return <>{fmt(value)}</>;
}

/** 상세 판정 수 한 칸. */
export function InterruptCount({ value, since }: { value: number | null; since: number | null }): ReactElement {
  const { t } = useTranslation();
  const headTip = useInterruptsHeadTip(since, value === null);
  return (
    <div>
      <dt data-tip={headTip}>{t('ui:docs-health.detail.count.interrupts')}</dt>
      {value === null
        ? <dd className="data-num dhd-faint" data-tip={t('ui:docs-health.interrupts.before-tip')}>—</dd>
        : <dd className={`data-num${value ? '' : ' dhd-faint'}`}>{fmt(value)}</dd>}
    </div>
  );
}
