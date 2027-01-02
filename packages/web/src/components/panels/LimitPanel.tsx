/**
 * components/panels/LimitPanel.tsx — 한도가 차 온 길(T17)
 *
 * 위는 이번 창이 차 온 길, 아래는 7일과 5시간 한도의 지금 값과 다시 0 이 되는 때. 날을 누르면 그날이 열린다.
 * 같은 계정의 바로 앞 창이 차 온 길을 뒤에 옅게 깐다(T25). 앞 창의 기록이 없으면 아무 말도 하지 않는다.
 * 지금 값은 /api/usage/limits(상태 줄이 준 값도 든다), 지나온 길은 /api/usage/limits/week 다.
 */
import { useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { LimitWeek, WeekLimitSource } from '@spyglass/types';
import { weekLimitOf } from '../../../../types/src/picture';
import { dayPath } from '../../app/today-route';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { FIVE_HOURS_MS, gonePercent } from '../../lib/limit-time';
import { useLate } from '../../lib/use-late';
import { useLiveRead } from '../../lib/use-live-read';
import { clockName, dayName, weekdayShort } from '../picture/words';
import { useNow } from '../picture/surroundings';
import { LoadFailed } from '../LoadFailed';
import { lastSeat } from './last-seat';
import { lastTime, limitDays, startOf, thisTime, type LastTime, type ThisTime } from './limit-days';
import { limitFoot, weekReset } from './limit-words';
import { Meter } from './Meter';
import { useSized, WAITED } from './stand-store';

interface Limits extends WeekLimitSource {
  state: 'ok' | 'none' | 'unknown';
  five_hour: { used_percentage: number; resets_at: number } | null;
}

export function LimitPanel(): ReactElement {
  const { t } = useTranslation();
  const now = useNow(true);
  const go = useNavigate();
  const limits = useLiveRead<Limits>('/api/usage/limits', true);
  const path = useLiveRead<LimitWeek>('/api/usage/limits/week', true);
  const late = useLate(limits.waiting ? 'limits' : null);
  // 지나온 길이 오면 지난번과 견주는 한 줄이 더 선다.
  useSized(WAITED.limit, !limits.waiting && !path.waiting);
  if (limits.waiting) return <p className="panel-say" role="status">{late ? t('ui:panels.reading') : null}</p>;
  if (!limits.value) return <div className="panel-say"><LoadFailed onRetry={limits.again} /></div>;

  const { state, five_hour, observed_at: seen, stale } = limits.value;
  const five = five_hour && five_hour.resets_at > now ? five_hour : null;
  const week = weekLimitOf(limits.value, now);
  if (!week && !five) return <p className="panel-say">{t(state === 'none' ? 'ui:panels.limit-no-plan' : 'ui:panels.limit-none')}</p>;
  const days = week ? limitDays(path.value, week, now) : [];
  const from = week && startOf(week);
  const last = from === null ? null : lastTime(path.value, days, from, now);
  const road = week && from !== null ? thisTime(path.value, days, from, week.used_percentage ?? 0, now) : null;
  const foot = (used: number, reset: string): string => limitFoot(t, { used, reset, seen: stale ? seen : null }, now);

  return (
    <>
      {last && last.then !== null && week && week.used_percentage !== null ? (
        <p className="limit-last-say" data-tip={t('ui:pace.about')}>
          {t('ui:pace.compare', { last: `|${round(last.then)}`, now: `|${round(week.used_percentage)}` }).split(/\|(\d+%)/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}
        </p>
      ) : null}
      {days.length > 0 ? (
        <div className="limit-days" style={{ '--days': days.length } as CSSProperties}>
          <span className="limit-full">{t('ui:panels.limit-seven')} · {t('ui:panels.limit-full')}</span>
          {days.map(({ at, used, today }) => {
            const name = `${dayName(at)}${used === null ? '' : ` ${round(used)}%`}`;
            return (
              <button key={at} type="button" disabled={at > now} aria-label={name} data-tip={name} aria-current={today ? 'date' : undefined} onClick={() => go(dayPath(at))}>
                <i />
                <small>{weekdayShort(at)}</small>
              </button>
            );
          })}
          {road ? <Roads road={road} last={last} onOpen={(at) => go(dayPath(at))} /> : null}
        </div>
      ) : null}
      {week && week.used_percentage !== null && week.resets_at !== null ? (
        <Line name={t('ui:panels.limit-seven')} used={week.used_percentage} mark={week.elapsed_percentage ?? undefined} gone foot={foot(week.used_percentage, weekReset(week.resets_at))} />
      ) : null}
      {week?.used_percentage === null && week.refilled_at !== null ? (
        <p className="limit-again">{t('ui:panels.limit-seven')}: {t('ui:panels.limit-again', { when: weekReset(week.refilled_at) })}</p>
      ) : null}
      {five ? <Line name={t('ui:panels.limit-five')} used={five.used_percentage} mark={gonePercent(five.resets_at, FIVE_HOURS_MS, now)} foot={foot(five.used_percentage, clockName(five.resets_at))} /> : null}
    </>
  );
}

const round = (percent: number): number => Math.round(percent);

/** @param mark 지난 만큼의 눈금(%). gone 이면 글로도 적는다. */
function Line({ name, used, mark, gone, foot }: { name: string; used: number; mark?: number; gone?: boolean; foot: string }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="limit-line">
      <div className="panel-pair">
        <span>{name}{gone && mark !== undefined ? <small>{t('ui:panels.limit-gone', { percent: round(mark) })}</small> : null}</span>
        <b>{round(used)}%</b>
      </div>
      <Meter used={used} mark={mark} />
      <small>{foot}</small>
    </div>
  );
}

/** 지난번의 면을 뒤에, 이번의 면을 앞에. 이번 면에 가린 지난번의 길은 가는 선으로 비친다. 지난번의 길을 누르면 그때의 그날이 열린다. */
function Roads({ road: { road, here }, last, onOpen }: { road: ThisTime; last: LastTime | null; onOpen: (at: number) => void }): ReactElement {
  const { t } = useTranslation();
  const inside = useId();
  const word = useRef<HTMLSpanElement>(null);
  const [seat, setSeat] = useState<{ left: number; top: number } | null>(null);
  const name = t('ui:pace.last');
  useBeforePaint(() => {
    const el = word.current;
    const plot = el?.parentElement?.querySelector('svg');
    if (!last || !el || !plot) return undefined;
    const measure = (): void => {
      const { width, height } = plot.getBoundingClientRect();
      if (width === 0) return;
      const full = plot.closest('.limit-days')?.querySelector<HTMLElement>('.limit-full');
      const caption = full ? { right: full.offsetLeft + full.offsetWidth, bottom: full.offsetTop + full.offsetHeight } : { right: 0, bottom: 0 };
      const next = lastSeat(last.points, road?.points ?? [here], { width, height, word: el.offsetWidth, tall: el.offsetHeight, caption });
      setSeat((was) => (was?.left === next.left && was.top === next.top ? was : next));
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(plot);
    return () => sizes.disconnect();
  }, [last?.path, road?.path, here.x, here.used, name]);
  const open = (e: MouseEvent<SVGPathElement>): void => {
    const box = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    onOpen(last!.at(((e.clientX - box.left) / box.width) * 100));
  };
  return (
    <div className="limit-roads">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {last && <><path className="was" d={last.area} /><path className="was-edge" d={last.path} /></>}
        {road && <path className="now" d={road.area} />}
        {last && road && <><clipPath id={inside}><path d={road.area} /></clipPath><path className="was-in" clipPath={`url(#${inside})`} d={last.path} /></>}
        <path className="here" d={`M${here.x} ${100 - here.used}h0`} />
        {last && <path className="hit" d={last.path} onClick={open} />}
      </svg>
      {last && <span ref={word} style={seat ? { ...seat, right: 'auto' } : undefined} data-tip={t('ui:pace.last-end', { end: round(last.end.used) })}>{name}</span>}
    </div>
  );
}
