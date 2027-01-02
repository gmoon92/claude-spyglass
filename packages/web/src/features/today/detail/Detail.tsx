/**
 * features/today/detail/Detail.tsx — 그림의 조각을 누르면 띠 밑에 열리는 것: 머리, 방울, 요청 목록, 모델과 프로젝트의 몫
 *
 * 연 때의 것을 그대로 둔다. 읽는 동안 새 기록이 줄의 차례를 바꾸지 않는다.
 * 큰 요청 200개로 절반을 못 담는 바쁜 날에는 방울과 줄이 대화이고, 누르면 그 대화의 요청으로 갈라진다.
 *
 * 호출 흐름: TodayScreen(주소) → <Detail/> → /api/picture/asks.
 */
import { useCallback, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AskSum, DayAsk, DayAsks } from '@spyglass/types';
import { sharesOf } from '../../../components/frame/shares';
import { useFrameStore } from '../../../components/frame/frame-store';
import { useTopToday } from '../../../components/frame/use-day';
import { dayName, hourName, usedName } from '../../../components/picture/words';
import { modelChipLabel } from '../../../components/render/model-classify';
import { LoadFailed } from '../../../components/LoadFailed';
import { useAwaited, usePhase } from '../../../components/one-piece';
import { useBeforePaint } from '../../../hooks/use-before-paint';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLate } from '../../../lib/use-late';
import { useLiveRead } from '../../../lib/use-live-read';
import { Used } from '../Used';
import { AskList } from './AskList';
import { rowId } from './AskRow';
import { Bubbles, type Bubble } from './Bubbles';
import { asksPath, isInPicture, shareName, spanOf, talkOf, totalOf, type AskPlace } from './spans';
import './detail.css';

const SHARES = 5;
const TIP_MAX = 40;
/** 200개 밖의 것을 모은 방울. */
const REST_ID = ' rest';
const WHOLE_KEYS = { day: 'ui:today.of-day', week: 'ui:today.of-week', month: 'ui:today.of-month' } as const;

/** 목록을 좁힌 것. hour 는 그림에서 누른 시각이다. */
type Only = { by: 'hour' } | { by: 'model' | 'project'; value: string | null };

export interface DetailProps {
  place: AskPlace;
  onShut: () => void;
  /** 그 대화의 그 요청을 편 자리로. */
  onRead: (sessionId: string, turnId: string | null) => void;
}

const sumOf = (rows: DayAsk[]): AskSum => ({ count: rows.length, weight: rows.reduce((n, r) => n + r.weight, 0) });

export function Detail({ place, onShut, onRead }: DetailProps): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const day = useFrameStore((s) => s.day.value);
  const top = useTopToday(true);
  const settled = useFrameStore((s) => s.day.value !== null || s.day.failed);
  const project = useFrameStore((s) => s.project);
  const talk = talkOf(place);
  const { from, to } = place;

  // 그림의 값은 새 기록마다 바뀐다. 기간은 열 때의 것으로 붙들어 둔다.
  const span = useMemo(() => (settled ? spanOf(place, day, Date.now()) : null), [settled, from, to, talk]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = span?.to ?? Date.now();
  const path = span && asksPath(span, { talk, project });
  const all = useLiveRead<DayAsks>(path);
  const inHour = useLiveRead<DayAsks>(talk === null ? null : asksPath({ from, to }, { talk, project: null }));
  const late = useLate(all.waiting || !path ? 'asks' : null);
  // 시각으로 좁힌 모습까지 정해져야 줄이 두 번 바뀌지 않는다.
  useAwaited((!all.value && !all.failed) || (talk !== null && !inHour.value && !inHour.failed), true);

  const [only, setOnly] = useState<Only | null>(talk === null ? null : { by: 'hour' });
  /** 바쁜 날에 고른 대화. */
  const [inside, setInside] = useState<DayAsk | null>(null);
  const insideAsks = useLiveRead<DayAsks>(span && inside ? asksPath(span, { talk: inside.sessionId, project: null }) : null);
  const [opened, setOpened] = useState<string | null>(null);
  const [lit, setLit] = useState<string | null>(null);

  const data = all.value;
  const list = inside ? insideAsks.value : data;
  const hourIds = useMemo(() => new Set(inHour.value?.rows.map(rowId)), [inHour.value]);
  const isHourEmpty = inHour.value !== null && !data?.rows.some((r) => hourIds.has(rowId(r)));
  const narrowed = only?.by === 'hour' && (isHourEmpty || inHour.failed) ? null : only;
  const isKept = useCallback((r: DayAsk): boolean => {
    if (narrowed === null) return true;
    if (narrowed.by === 'hour') return hourIds.has(rowId(r));
    return r[narrowed.by] === narrowed.value;
  }, [narrowed, hourIds]);

  const colors = useMemo(() => new Map((top ?? []).map((id, i) => [id, `var(--t${i + 1})`])), [top?.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const colorOf = useCallback((id: string): string => colors.get(id) ?? 'var(--rest)', [colors]);
  const nameOf = useCallback((r: DayAsk): string => alias.session(r.alias_no, r.name) || t('ui:talks.file.no-ask'), [alias, t]);

  const bubbles = useMemo((): Bubble[] => {
    if (!data) return [];
    const tip = (name: string, weight: number): string => `${name.length > TIP_MAX ? `${name.slice(0, TIP_MAX)}…` : name} · ${usedName(weight)} · ${shareName(weight, data.weight)}`;
    const made = data.rows.map((r): Bubble => ({
      id: rowId(r), value: r.weight, color: colorOf(r.sessionId), hollow: r.worker, share: shareName(r.weight, data.weight), tip: tip(r.ask === null ? nameOf(r) : alias.input(r.ask), r.weight),
    }));
    if (data.rest.weight > 0) {
      const { count, weight } = data.rest;
      const name = count > 0 ? t('ui:today.bubble-rest', { n: count.toLocaleString(), count }) : t('ui:today.unknown');
      made.push({ id: REST_ID, value: weight, color: 'var(--rest)', hollow: true, share: shareName(weight, data.weight), tip: tip(name, weight) });
    }
    return made.sort((a, b) => b.value - a.value);
  }, [data, colorOf, nameOf, alias, t]);

  const kept = useMemo(() => (inside ? new Set([rowId(inside)]) : narrowed === null ? null : new Set(data?.rows.filter(isKept).map(rowId))), [inside, narrowed, data, isKept]);
  const isOff = useCallback((id: string): boolean => kept !== null && !kept.has(id), [kept]);
  const clear = useCallback((): void => { setOnly(null); setInside(null); setOpened(null); }, []);
  const choose = useCallback((id: string): void => {
    const row = data?.rows.find((r) => rowId(r) === id);
    if (!row) return;
    if (row.requestId === null) { setInside(row); setOnly(null); setOpened(null); return; }
    if (!isKept(row)) setOnly(null);
    setOpened(id);
  }, [data, isKept]);

  const talkName = talk === null ? null : alias.session(day?.alias_no[talk] ?? data?.rows[0]?.alias_no, day?.names[talk] ?? data?.rows[0]?.name) || t('ui:talks.file.no-ask');
  const title = talkName ?? (place.kind === 'hour' ? t('ui:today.used-hour', { when: hourName(from) }) : t('ui:today.used-day', { when: dayName(from) }));
  // 메뉴에 있는 대화면 메뉴의 수와 같게 말한다.
  const inMenu = talk !== null && day ? sharesOf(day).find((s) => s.id === talk)?.percent : undefined;
  const share = data && day && isInPicture(place, day) ? t(WHOLE_KEYS[day.range], { percent: inMenu === undefined ? shareName(data.weight, totalOf(day)) : `${inMenu}%` }) : null;
  const head = (
    <header>
      <div>
        <h1>{title}</h1>
        {data?.whole && (
          <p>
            <Used tokens={data.whole.tokens}>{t('ui:today.used')} {usedName(data.weight)}</Used>
            {share && <span>{share}</span>}
            <span>{t('ui:today.ask-count', { n: (data.mine.count + data.workers.count).toLocaleString(), count: data.mine.count + data.workers.count })}</span>
          </p>
        )}
      </div>
      <div>
        {talk !== null && <button type="button" className="detail-plain" onClick={() => onRead(talk, inHour.value?.rows[0]?.turnId ?? data?.rows[0]?.turnId ?? null)}>{t('ui:today.see-talk')}</button>}
        <button type="button" className="detail-text" onClick={onShut}>{t('ui:today.to-picture')}</button>
      </div>
    </header>
  );

  if (!data) {
    return <Piece>{head}{all.failed ? <LoadFailed onRetry={all.again} /> : <p className="detail-none" role="status">{late ? t('ui:panels.reading') : null}</p>}</Piece>;
  }
  if (data.weight === 0) return <Piece>{head}<p className="detail-none">{t('ui:today.nothing')}</p></Piece>;

  const rows = list ? (inside ? list.rows : list.rows.filter(isKept)) : [];
  const own = inside === null && narrowed !== null;
  const tag = inside ? nameOf(inside) : narrowed === null ? null
    : narrowed.by === 'hour' ? hourName(from)
      : narrowed.by === 'model' ? modelName(narrowed.value) ?? t('ui:today.unknown')
        : alias.project(data.whole?.projects.find((p) => p.name === narrowed.value)?.alias_no, narrowed.value) || t('ui:today.unknown');
  return (
    <Piece>
      {head}
      <div className="detail-cols">
        <div className="detail-left">
          <Bubbles bubbles={bubbles} label={t('ui:today.bubbles')} isOff={isOff} lit={lit} onLit={setLit} onPick={choose} />
          <small>{t(data.by === 'talk' ? 'ui:today.bubbles-talks' : 'ui:today.bubbles-asks')}{data.by === 'ask' && data.rows.some((r) => r.worker) ? ` ${t('ui:today.bubbles-workers')}` : ''}</small>
        </div>
        <div className="detail-asks">
          {tag !== null && <button type="button" className="detail-only" onClick={clear}><span>{tag}</span> · {t('ui:today.see-all')}</button>}
          {list ? (
            <AskList
              key={inside?.sessionId ?? 'all'} by={inside ? 'ask' : data.by} rows={rows} whole={data.weight} end={end}
              mine={own ? sumOf(rows.filter((r) => !r.worker)) : list.mine} workers={own ? sumOf(rows.filter((r) => r.worker)) : list.workers}
              isOneTalk={talk !== null || inside !== null} colorOf={colorOf} opened={opened} lit={lit} onLit={setLit} onRead={(r) => onRead(r.sessionId, r.turnId)}
              onOpen={(id) => { if (id !== null && !inside && data.by === 'talk') choose(id); else setOpened(id); }}
            />
          ) : insideAsks.failed ? <LoadFailed onRetry={insideAsks.again} /> : null}
        </div>
        {data.whole && (
          <aside className="detail-shares">
            <Shares
              title={t('ui:today.models')} whole={data.weight} chosen={narrowed?.by === 'model' ? narrowed : null}
              rows={data.whole.models.map((m) => ({ value: m.name, name: modelName(m.name) ?? t('ui:today.unknown'), weight: m.weight }))}
              onChoose={(value) => { clear(); if (value !== undefined) setOnly({ by: 'model', value }); }}
            />
            {talk === null && (
              <Shares
                title={t('ui:today.projects')} whole={data.weight} chosen={narrowed?.by === 'project' ? narrowed : null}
                rows={data.whole.projects.map((p) => ({ value: p.name, name: alias.project(p.alias_no, p.name) || t('ui:today.unknown'), weight: p.weight }))}
                onChoose={(value) => { clear(); if (value !== undefined) setOnly({ by: 'project', value }); }}
              />
            )}
          </aside>
        )}
      </div>
    </Piece>
  );
}

/** 상세의 칸. 앞 상세의 것과 새 상세의 것이 잠깐 함께 있다. */
function Piece({ children }: { children: ReactNode }): ReactElement {
  const phase = usePhase();
  const box = useRef<HTMLElement>(null);
  const came = useRef(phase === 'coming').current;
  // 앞 상세를 굴려 둔 자리에서 시작하지 않는다.
  useBeforePaint(() => { if (came && phase === 'shown' && box.current?.parentElement) box.current.parentElement.scrollTop = 0; }, [came, phase]);
  return <section ref={box} className="detail" data-phase={phase === 'shown' ? undefined : phase} data-came={came || undefined} {...(phase === 'shown' ? {} : { inert: '' })}>{children}</section>;
}

const modelName = (model: string | null): string | null => (model === null ? null : modelChipLabel(model, ''));

interface SharesProps {
  title: string;
  whole: number;
  rows: { value: string | null; name: string; weight: number }[];
  chosen: { value: string | null } | null;
  /** 고른 것을 다시 누르면 undefined. */
  onChoose: (value: string | null | undefined) => void;
}

/** 누르면 그것으로 한 요청만 목록에 남는다. */
function Shares({ title, whole, rows, chosen, onChoose }: SharesProps): ReactElement {
  return (
    <>
      <h2>{title}</h2>
      {rows.slice(0, SHARES).map(({ value, name, weight }) => {
        const isChosen = chosen !== null && chosen.value === value;
        return (
          <button key={value ?? ''} type="button" aria-pressed={isChosen} onClick={() => onChoose(isChosen ? undefined : value)}>
            <span>{name}</span><b>{shareName(weight, whole)}</b><i style={{ width: `calc((100% - 2 * var(--space-2)) * ${weight / whole})` }} />
          </button>
        );
      })}
    </>
  );
}
