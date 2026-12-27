/**
 * components/AsOf.tsx — 화면에 보이는 값이 언제 것인지 (5.3.2)
 *
 * 다시 연 화면은 새 값이 오기 전까지 지난 값을 보이고, 서버도 다시 세는 동안 지난 값을 준다. 센 지 10초가 넘은 값에는
 * 그 시각을 적어 지금 값으로 읽히지 않게 한다. 10초 안이거나 값이 없으면 아무것도 그리지 않는다.
 *
 * 의존성: stores/view-store(값을 센 시각), lib/formatters(fmtClock — 다른 날이면 날짜를 붙인다).
 * 호출 흐름: 카드 머리 → <AsOf view={그 값의 열쇠}/>.
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtClock } from '../lib/formatters';
import { useViewStore } from '../stores/view-store';

export const OLD_AFTER_MS = 10_000;

export function AsOf({ view }: { view: string }): ReactElement | null {
  const { t } = useTranslation();
  const at = useViewStore((s) => s.views.get(view)?.at);
  const [, redraw] = useState(0);
  const old = at !== undefined && Date.now() - at >= OLD_AFTER_MS;
  useEffect(() => {
    if (at === undefined || old) return undefined;
    const timer = setTimeout(() => redraw((n) => n + 1), at + OLD_AFTER_MS - Date.now());
    return () => clearTimeout(timer);
  }, [at, old]);
  return old ? <span className="as-of num">{t('ui:as-of', { time: fmtClock(at) })}</span> : null;
}
