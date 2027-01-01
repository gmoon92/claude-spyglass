/** components/panels/this-computer/HourGraph.tsx — 지난 한 시간. 아래의 색이 Claude, 그 위의 옅은 것이 다른 앱이다. */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ThisComputer } from '@spyglass/types';
import { blankBefore, HOUR_MS, hourShape, isDrawn } from './computer-rows';

/** 빈 자리가 이만큼은 돼야 글이 들어간다. */
const ROOM = 50;

export function HourGraph({ value, tall }: { value: ThisComputer; tall?: boolean }): ReactElement {
  const { t } = useTranslation();
  const { top, runs } = hourShape(value, tall ? 75 : 60);
  const drawn = isDrawn(value);
  const blank = blankBefore(value);
  return (
    <div className="mac-hour" data-tall={tall || undefined}>
      {drawn ? <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={t('ui:mac.hour')}>
        {runs.map(({ claude, edge, all }) => (
          <g key={all}>
            <path className="other" d={all} />
            {claude && edge ? <><path className="claude" d={claude} /><path className="edge" d={edge} /></> : null}
          </g>
        ))}
      </svg> : null}
      {!tall && blank >= ROOM ? <span className="yet" style={{ width: `${blank}%` }}>{t('ui:mac.hour-since')}</span> : null}
      {tall ? <span className="half" style={{ top: `${100 - 5000 / top}%` }}>50%</span> : null}
      {tall && drawn ? value.hour.map((m) => {
        const right = Math.max(0, ((value.asOf - m.at - 60_000) / HOUR_MS) * 100);
        const others = m.claude === null ? '' : ` · Claude ${Math.round(m.claude)}% · ${t('ui:mac.others')} ${Math.round(Math.max(0, m.all - m.claude))}%`;
        return <i key={m.at} style={{ right: `${right}%` }} data-tip={`${t('ui:mac.whole', { pct: Math.round(m.all) })}${others}`} />;
      }) : null}
    </div>
  );
}
