/**
 * components/frame/TopTalks.tsx — 「많이 쓴 대화」 다섯과 「그 밖」. 한 줄로 서는 좁은 창에서는 셋까지와 「그 밖」(few.ts)
 *
 * 올리면 그림에서 그것만 밝고, 떠나면 돌아온다. 누르면 그대로 남으면서 그 대화로 가는 단추가 밑에 서고, 다시 누르면 풀린다.
 * 단추는 그 기간에 그 대화에서 가장 많이 쓴 요청을 연다. 누를 때 한 번만 읽는다. 미리 읽으면 이전 시각으로 끄는 동안 걸음마다 읽는다.
 * 「그 밖」을 누르면 그 목록이 열린다.
 * 색은 서버가 준 대화의 차례(talks)로 정해 그림과 같다.
 * 앞 글이 같은 대화에는 시작한 때를 붙인다(lib/same-names.ts). 메뉴에서는 이름 밑에, 한 줄로 서는 좁은 창에서는 이름 뒤에 선다.
 */
import { Fragment, useEffect, useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { DayAsks, DayPicture } from '@spyglass/types';
import { talkPath } from '../../app/hit-path';
import { useLeave } from '../../app/window/use-return';
import { getLocale } from '../../lib/i18n-utils';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { apart } from '../../lib/same-names';
import type { Picked } from '../../themes/types';
import { useFewNames } from './few';
import { overOne, pickOne, REST, REST_PATH, useFrameStore } from './frame-store';
import { useRewindStore, useShownDay, useShownShares } from './rewind';
import { fewOf } from './shares';

/** 누른 뒤 이만큼 기다려도 답이 없으면 대화의 첫 화면을 연다. */
const WAIT_MS = 800;

/** 그 기간에 그 대화에서 가장 많이 쓴 요청. 모르거나 늦으면 null. */
async function biggestTurn(day: DayPicture, talk: string, signal: AbortSignal): Promise<string | null> {
  const { until } = useRewindStore.getState();
  const from = day.range === 'day' ? day.from : day.days[0]?.day_start ?? 0;
  const query = new URLSearchParams({ from: String(from), ...(until !== null && { to: String(until) }), talk });
  try {
    const res = await fetch(`/api/picture/asks?${query}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(WAIT_MS)]) });
    const { data } = (await res.json()) as { data?: DayAsks };
    return data?.rows[0]?.turnId ?? null;
  } catch { return null; }
}

export function TopTalks({ few = false }: { few?: boolean }): ReactElement | null {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const leave = useLeave();
  const alias = usePrivacyAlias();
  const day = useShownDay();
  const pick = useFrameStore((s) => s.pick);
  const all = useShownShares();
  const picked = pick?.kind === 'talk' ? pick.id : null;
  const nameOf = (id: string): string => alias.session(day?.alias_no[id], day?.names[id]) || t('ui:talks.file.no-ask');
  const named = all.flatMap(({ id }) => (id === null ? [] : [{
    id, name: nameOf(id), project: alias.project(day?.project_alias_no[id], day?.projects[id]) || null, startedAt: day?.started?.[id] ?? null,
  }]));
  const began = apart(named, Date.now(), getLocale(), (when) => t('ui:frame.started', { when }));
  const row = useRef<HTMLElement>(null);
  const count = useFewNames(row, few && all.length > 0 ? [i18n.language, ...named.map(({ id, name }) => `${name} ${began.get(id) ?? ''}`)].join('\n') : '', picked !== null);
  const shares = few ? fewOf(all, count) : all;
  const opening = useRef<AbortController | null>(null);
  // 답을 기다리는 사이에 다른 것을 고르거나 다른 화면으로 갔으면 열지 않는다.
  useEffect(() => () => opening.current?.abort(), [picked, leave]);
  const open = async (shown: DayPicture, id: string): Promise<void> => {
    opening.current?.abort();
    const { signal } = opening.current = new AbortController();
    const turn = await biggestTurn(shown, id, signal);
    if (!signal.aborted) leave(talkPath(id, turn));
  };
  // 올려 둔 채로 줄이 사라지면 떠났다는 신호가 오지 않는다.
  useEffect(() => () => overOne(null), []);
  if (!day || shares.length === 0) return null;
  // 한 주와 30일의 그림은 대화로 색을 가르지 않는다. 기다리는 동안 남은 앞 기간의 값도 제 모습으로 선다.
  const hued = day.range === 'day';
  return (
    <section ref={row} className="top-talks" aria-label={t('ui:frame.top')} data-picked={picked !== null || undefined}>
      <h3>{t('ui:frame.top')}</h3>
      {shares.map(({ id, percent }) => {
        const name = id === null ? t('ui:frame.rest') : nameOf(id);
        const when = id === null ? undefined : began.get(id);
        const one: Picked = id === null ? REST : { kind: 'talk', id };
        const over = { onPointerEnter: () => overOne(one), onPointerLeave: () => overOne(null), onFocus: () => overOne(one), onBlur: () => overOne(null) };
        return (
          <Fragment key={id ?? 'rest'}>
            <button
              type="button" className="top-talk" data-tip={id === null ? undefined : [name, when].filter(Boolean).join(' · ')} data-tip-cut aria-pressed={id === null ? undefined : id === picked} {...over}
              onClick={() => { if (id === null) navigate(REST_PATH); else pickOne(id === picked ? null : one); }}
            >
              {hued && <i style={{ background: id === null ? 'var(--rest)' : `var(--t${day.talks.indexOf(id) + 1})` }} />}
              <span>{name}</span>
              {when && <small>{when}</small>}
              <b>{percent}%</b>
            </button>
            {id !== null && id === picked && <button type="button" className="top-open" onClick={() => void open(day, id)}>{t('ui:frame.open-talk')}<GoIcon /></button>}
          </Fragment>
        );
      })}
    </section>
  );
}

const GoIcon = (): ReactElement => <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h9" /><path className="fill" d="M11 5.2l6 4.8-6 4.8z" /></svg>;
