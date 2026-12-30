/**
 * features/weekly/WeeklyBand.tsx — 그 주에 처음 열 때 한 번 뜨는 「지난주 요약」 띠
 *
 *  - 화면 아래에 겹쳐 뜬다(shell.css). 늦게 떠도 화면을 밀지 않는다.
 *  - 띄운 순간 본 것으로 적는다. 요약을 먼저 열어도 본 것이다. 지난주 기록이 없으면 띄우지 않는다.
 *  - 다른 띠가 떠 있는 동안에는 기다린다(wait).
 *
 * 호출 흐름: AppShell → <WeeklyBand/> → 누르면 /weekly
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { WEEKLY_PATH } from '../../app/app-mode-route';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { readDocsHealth } from '../../lib/docs-health-api';
import { afterVisible } from '../../lib/reread-stale';
import { fetchWeekUsage, markWeekSeen, useLastWeek, weekSeen } from './weekly-data';
import { weekLabel } from './weekly-text';

/** 첫 화면의 조회가 먼저 나가게 기다린다. */
export const WEEKLY_BAND_DELAY_MS = 3_000;

export function WeeklyBand({ wait }: { wait: boolean }): ReactElement | null {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const week = useLastWeek();
  const [shown, setShown] = useState<number | null>(null);
  const opened = pathname === WEEKLY_PATH;

  useEffect(() => {
    if (opened) setShown(null);
    if (opened || wait || weekSeen(week)) return undefined;
    const ctrl = new AbortController();
    const stop = afterVisible(WEEKLY_BAND_DELAY_MS, () => {
      void fetchWeekUsage(ctrl.signal).then((usage) => {
        // 답을 기다리는 사이 다른 창에서 봤을 수 있다.
        if (ctrl.signal.aborted || !usage || usage.weight <= 0 || weekSeen(week)) return;
        markWeekSeen(week);
        setShown(week.from);
        // 문서 값은 처음 세는 데 몇 초 걸린다 — 눌렀을 때 바로 보이게 서버가 미리 세어 두게 한다.
        void readDocsHealth({ from: week.from, to: week.to });
      });
    });
    return () => { stop(); ctrl.abort(); };
  }, [opened, wait, week]);

  if (shown !== week.from || opened || wait) return null;
  return (
    <div className="notice" role="status" data-band="weekly">
      <ShellIcon name="info" />
      <b>{t('ui:weekly.band')}</b>
      <small>{weekLabel(week, i18n.language || undefined)}</small>
      <Link className="notice-link" to={WEEKLY_PATH}>{t('ui:weekly.open')}</Link>
      <button type="button" className="notice-close" aria-label={t('ui:update.dialog.close')} onClick={() => setShown(null)}>
        <ShellIcon name="close" />
      </button>
    </div>
  );
}
