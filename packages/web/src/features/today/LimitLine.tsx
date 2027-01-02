/** features/today/LimitLine.tsx — 한도 패널을 꺼 두었을 때 그림 오른쪽 위에 남는 한 줄. 올리면 다시 차는 때와 언제 본 값인지가 나오고, 누르면 패널이 켜진다 */
import { useRef, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { TODAY_PANELS, todayPanelPath } from '../../app/today-route';
import { limitFoot, weekReset } from '../../components/panels/limit-words';
import { onPanels, useNarrow, usePanelsStore } from '../../components/panels/panels-store';
import { clockName } from '../../components/picture/words';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { STALE_MS, type QuotaInput } from '../topbar/quota-view';

const WEEK_MS = 7 * 86_400_000;

/** 줄의 너비를 그림의 칸(.today)에 적는다. 왼쪽 위의 긴 이름이 그만큼 앞에서 줄어든다(today.css). 너비는 언어와 값마다 다르다. */
function useWidthBeside(line: RefObject<HTMLElement>, drawn: boolean): void {
  useBeforePaint(() => {
    const el = line.current;
    const today = el?.parentElement;
    if (!el || !today) return undefined;
    const write = (): void => today.style.setProperty('--limits-w', `${el.offsetWidth}px`);
    write();
    const sizes = new ResizeObserver(write);
    sizes.observe(el);
    return () => { sizes.disconnect(); today.style.removeProperty('--limits-w'); };
  }, [line, drawn]);
}

export function LimitLine({ limits, now }: { limits: QuotaInput | null; now: number }): ReactElement | null {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const open = usePanelsStore((s) => onPanels(s, 'today').some((p) => p.id === TODAY_PANELS.limit));
  const narrow = useNarrow();
  const beside = open && !narrow; // 좁은 창에서는 켜 둔 패널도 접혀 있다
  // 다시 찬 뒤에는 지난 값을 보이지 않는다.
  const week = limits?.week && limits.week.resetsAt > now ? limits.week : null;
  const five = limits?.five && limits.five.resetsAt > now ? limits.five : null;
  const line = useRef<HTMLButtonElement>(null);
  const drawn = !beside && !!(week || five);
  useWidthBeside(line, drawn);
  if (!drawn || !limits) return null;
  const old = limits.observedAt !== null && now - limits.observedAt > STALE_MS;
  const percent = (pct: number): string => (old ? t('ui:quota.at-least', { pct: Math.round(pct) }) : `${Math.round(pct)}%`);
  const seen = old ? limits.observedAt : null;
  const tip = [
    week && `${t('ui:menubar.week')}: ${limitFoot(t, { used: week.pct, reset: weekReset(week.resetsAt), seen }, now)}`,
    five && `${t('ui:menubar.five')}: ${limitFoot(t, { used: five.pct, reset: clockName(five.resetsAt), seen }, now)}`,
  ].filter(Boolean).join('\n');
  return (
    <button ref={line} type="button" className="today-limits" data-tip={tip} onClick={() => navigate(todayPanelPath(TODAY_PANELS.limit))}>
      {week && <span>{t('ui:menubar.week')} <b>{percent(week.pct)}</b></span>}
      {week && <span data-gone>{t('ui:today.gone', { n: Math.round(Math.min(1, Math.max(0, 1 - (week.resetsAt - now) / WEEK_MS)) * 100) })}</span>}
      {five && <span>{t('ui:menubar.five')} <b>{percent(five.pct)}</b></span>}
    </button>
  );
}
