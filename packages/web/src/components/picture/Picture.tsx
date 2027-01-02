/**
 * components/picture/Picture.tsx — 테마의 그림 하나를 올리는 칸.
 *
 * 크기, 화면 배율, 밝기, 안 보일 때 멈춤, 움직임 줄이기, 값이 뜨는 표, 키보드로 옮기기를 여기서 한다. 테마는 그리기만 한다.
 * 테마가 오류를 내면 그림만 비우고 나머지 화면은 그대로 둔다.
 * 테마의 update, set, hit, destroy 를 부르는 곳은 이 파일 하나다.
 * 크기는 부모가 정한다. 창 전체에 깔고 그 위에 메뉴와 패널을 얹으면 덮인 너비를 inset 으로 준다. 메뉴 막대의 작은 창도 이 칸 하나만 놓으면 된다(테마와 색을 스스로 읽는다).
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNowStore } from '../../features/now/now-store';
import { useUsageLimits } from '../../features/topbar/QuotaChip';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useReconnect } from '../../lib/reconnect';
import { chooseNextTheme, themeNames, useTheme } from '../../themes/theme-store';
import type { Hit, Inset, Picked, PictureHandle, PictureKind, PictureOptions, PictureText, ThemePictures, ThemeValues } from '../../themes/types';
import { sharesOf } from '../frame/shares';
import { LoadFailed } from '../LoadFailed';
import { aliveText, doneOf, madeOf, paceText } from './alive';
import { followPointer, Grip, LINE_PX, type Rewind } from './Grip';
import { basisOf, contextTexts } from './context-words';
import { choiceOf, itemAt, itemsOf, keyOf, usedOn, type Choice, type PictureItem } from './items';
import { paceNow, watchPace, type Pace } from './pace';
import { seatLabels } from './seats';
import { useNow, useSize, type Size } from './surroundings';
import { dragging } from './stretch';
import { themeValues, type PictureData } from './values';
import { hourName, pictureText, usedName } from './words';
import './picture.css';

export interface PictureProps<K extends PictureKind> {
  kind: K;
  /** 아직 못 읽었으면 null. 빈 칸으로 둔다. */
  data: PictureData[K] | null;
  /** 그림을 못 보는 사람에게 읽어 줄 한 문장. */
  label: string;
  /** 누르거나 Enter. 마우스와 키보드가 같은 기록을 준다. 대화는 누른 시각(at)과 그 시각의 값이 함께 온다. */
  onOpen?: (item: PictureItem) => void;
  /** 밖(목록, 찾기)에서 고른 것. 바뀔 때마다 따른다. */
  pick?: Picked | null;
  /** 거르고 남은 요청의 칸(첫 차례의 id). 나머지는 바탕에 가깝게 옅어진다. null 이면 거르지 않았다. 대화의 그림에만 준다. */
  lit?: readonly string[] | null;
  /** 바닥에서 솟지 않고 선 채로 시작한다. 그 뒤의 움직임은 같다. */
  upright?: boolean;
  /** 위에 얹힌 것이 덮는 너비. 바뀌면 있던 그림에 알리기만 한다. 안 주면 칸 안에 그린다. */
  inset?: Partial<Inset>;
  /** 되감기. 하루 그림에만 준다. data 도 그 시각까지로 잘라 준다. */
  rewind?: Rewind;
  /** 표에 적을 것. 없으면 이름과 값을 적는다. */
  note?: (item: PictureItem) => ReactNode;
}

/** 지금 서 있는 그림과 마지막으로 준 것. */
interface Live<K extends PictureKind> {
  handle: PictureHandle<ThemeValues[K]>;
  pictures: ThemePictures;
  kind: K;
  values: ThemeValues[K];
  size: Size;
  inset: Inset | undefined;
  dark: boolean;
  pick: Picked | null;
  lit: readonly string[] | null;
  text: PictureText;
  /** 눈금의 글. 이것이 바뀌면(언어) 새로 그린다 — 값이 같으면 테마는 글만 바뀐 것을 모른다. */
  word: object;
}

interface Spot { choice: Choice; x: number; y: number }

const NO_INSET: Inset = { top: 0, right: 0, bottom: 0, left: 0 };
const spotOf = (hit: Hit): Spot => ({ choice: choiceOf(hit), x: hit.x, y: hit.y });

/** 키보드로 고른 것이 그림의 어디에 있나. 테마는 자리로만 답하므로 훑어서 찾는다. 대화는 고른 시각의 자리를 먼저 찾는다. 없으면 위쪽 가운데. */
function placeOf(handle: PictureHandle<never>, { kind, id, at }: PictureItem, { width, height }: Size, { top, right, bottom, left }: Inset): Spot {
  const choice: Choice = { kind, id, ...(kind === 'talk' && { at }) };
  let near: Spot | null = null;
  for (let x = left + 2; x < width - right; x += 4) {
    for (let y = top + 4; y < height - bottom; y += 8) {
      const hit = handle.hit(x, y);
      if (!hit || keyOf(choiceOf(hit)) !== keyOf(choice)) continue;
      const found = { ...spotOf(hit), choice };
      if (kind !== 'talk' || hit.at === undefined || hit.at === at) return found;
      near ??= found;
    }
  }
  return near ?? { choice, x: (left + width - right) / 2, y: top };
}

/** 화면이 바뀌는 동안 잠깐 재어지는 작은 크기. 테마의 하루 그림은 여기서 던질 수 있고, 한 번 던지면 비어 남는다. */
const DAY_LEAST = 64;

export function Picture<K extends PictureKind>({ kind, data, label, onOpen, pick, lit = null, upright = false, inset: given, rewind, note }: PictureProps<K>) {
  const { t } = useTranslation();
  const { name: theme, pictures, unread, dark, attributes } = useTheme();
  const { asking, ask } = useReconnect();
  const alias = usePrivacyAlias();
  const stage = useRef<HTMLDivElement>(null);
  const size = useSize(stage, theme === 'clock' && kind === 'day' ? 'round' : 'wide', kind === 'day' ? DAY_LEAST : undefined);
  const { top = 0, right = 0, bottom = 0, left = 0, text: textEnd, say: sayEnd, over, corner } = given ?? NO_INSET;
  const laid = given !== undefined;
  const inset = useMemo(() => ({ top, right, bottom, left, text: textEnd, say: sayEnd, over, corner }), [top, right, bottom, left, textEnd, sayEnd, over, corner]);
  const insetGiven = laid ? inset : undefined;
  const isToday = kind === 'day' && (data as PictureData['day'] | null)?.range === 'day';
  // 서버가 멈추면 「오늘」의 그림은 값을 읽은 때에 선다.
  const stopped = useNowStore((s) => (kind === 'day' ? s.stopped : null));
  const ticking = useNow(kind === 'path' || isToday);
  const now = stopped ?? ticking;
  const quota = useUsageLimits(isToday);
  const cut = useNowStore((s) => s.blank === 'cut' || s.blank === 'down') || stopped !== null;
  const noName = t('ui:talks.file.no-ask');
  // 시각은 day 만 그린다. 다른 그림은 분이 바뀌어도 다시 그리지 않는다.
  const drawnNow = kind === 'day' ? now : 0;

  const word = useMemo(() => ({ hour: t('ui:picture.in-hour'), day: t('ui:picture.in-day'), turn: t('ui:picture.in-turn'), turns: t('ui:picture.in-turns') }), [t]);
  const until = rewind?.until ?? null;
  const usedThen = rewind?.used ?? null;
  const then = useMemo(() => (until !== null && usedThen !== null ? { until, used: usedThen } : null), [until, usedThen]);
  const values = useMemo(() => data && themeValues(kind, data, { now: drawnNow, alias, noName, word, quota, cut, rewind: then, t }), [kind, data, drawnNow, alias, noName, word, quota, cut, then, t]);
  const day = kind === 'day' ? (values as ThemeValues['day'] | null) : null;
  const days = day && 'days' in day ? day.days.length : null;
  // 한 대화에서도 기준이 바뀐다. 줄은 하나라 마지막 칸의 것을 적는다.
  const { window_max: max, window_why: why } = (kind === 'talk' ? (data as PictureData['talk'] | null)?.cells.findLast((c) => c.peak !== null && c.window_max !== null) : null) ?? { window_max: null, window_why: null };
  const text = useMemo(() => ({ ...pictureText(t, days), ...(max && contextTexts(t, basisOf(max, why))) }), [t, days, max, why]);
  const shares = useMemo(() => new Map(kind === 'day' && data ? sharesOf(data as PictureData['day']).map((s) => [s.id, s.percent]) : []), [kind, data]);
  const items = useMemo(() => {
    const named = kind === 'day' ? (data as PictureData['day'] | null) : null;
    const nameOf = (id: string): string | undefined => (named && id in named.names ? alias.session(named.alias_no[id], named.names[id]) || noName : undefined);
    return values ? itemsOf(kind, values, { now, allName: (when) => t('ui:picture.all', { when }), clearName: t('ui:living.clear'), shareOf: (id) => shares.get(id) ?? 0, nameOf }) : [];
  }, [kind, data, values, now, t, shares, alias, noName]);
  const find = (choice: Choice | null): PictureItem | null => itemAt(items, values, choice);

  const [chosen, setChosen] = useState<Choice | null>(pick ?? null);
  const askedKey = pick && keyOf(pick);
  useEffect(() => { if (askedKey !== undefined) setChosen(pick ?? null); }, [askedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = find(chosen);
  // 대화는 이 기간에 안 썼거나 다섯 밖이어도 그림에 알린다. 다른 것은 그림에 있을 때만 알린다.
  const pickKey = chosen && (picked || chosen.kind === 'talk') ? keyOf(chosen) : null;
  const shownPick = useMemo<Picked | null>(() => (pickKey && chosen ? { kind: chosen.kind, id: chosen.id } : null), [pickKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const [spot, setSpot] = useState<Spot | null>(null);
  const noted = find(spot?.choice ?? null);

  const live = useRef<Live<K> | null>(null);
  const pace = useRef<Pace | null>(null);
  const clear = (): void => {
    live.current?.handle.destroy();
    live.current = null;
    stage.current?.replaceChildren();
  };
  const grip = useRef<HTMLButtonElement>(null);
  const [held, setHeld] = useState(false);
  /** 끌고 난 뒤의 click 은 누른 것이 아니다. */
  const pulled = useRef(false);
  const handleAt = () => { const at = live.current?.handle; return (at?.timeAt && at.handle?.()) || null; };
  /** 그린 뒤에 손잡이를 테마가 말한 자리로 옮긴다. */
  const seat = (): void => {
    const el = grip.current;
    if (!el) return;
    const at = handleAt();
    el.hidden = at === null;
    rewind?.can(at !== null);
    if (!at) return;
    const { width, height } = live.current!.size;
    const ring = at.label === false;
    // 창을 끄는 동안 그림이 늘어나면 함께 옮겨 가게 비율로 적는다. 둥근 그림은 가운데에서 잰다.
    el.style.left = ring ? `calc(50% + ${at.x - width / 2}px * var(--k, 1))` : `${(at.x / width) * 100}%`;
    el.style.top = ring ? `calc(50% + ${at.y - height / 2}px * var(--k, 1))` : `${(at.y / height) * 100}%`;
    el.toggleAttribute('data-ring', ring);
  };
  /** 그리지 못한 테마. 다른 것으로 바꾸기 전에는 다시 부르지 않는다. */
  const [failed, setFailed] = useState<ThemePictures | null>(null);
  const attempt = (by: ThemePictures, run: () => void): void => {
    try { run(); } catch (error) {
      console.error('그림을 그리지 못했다', error);
      try { clear(); } catch { live.current = null; stage.current?.replaceChildren(); } // 망가진 그림은 치우는 것도 던질 수 있다
      setSpot(null);
      setFailed(by);
    }
  };
  useBeforePaint(() => {
    const was = live.current;
    if (was && (was.pictures !== pictures || was.kind !== kind || was.word !== word || !values)) { clear(); setSpot(null); }
    if (failed && failed !== pictures) setFailed(null);
    if (!pictures || failed === pictures || !size || !values) return;
    if (!live.current) {
      const at = (pace.current ??= paceNow());
      attempt(pictures, () => {
        const handle = pictures[kind](stage.current!, values, { ...size, inset: insetGiven, dark, pick: shownPick, lit, pace: at, motion: at !== 'still' && !upright, seat: seatLabels, text });
        if (upright && at !== 'still') handle.set({ motion: true });
        live.current = { handle, pictures, kind, values, size, inset: insetGiven, dark, pick: shownPick, lit, text, word };
      });
      return;
    }
    const at = live.current;
    // 창을 끄는 동안에는 글과 카드의 높이가 바뀌어도 그림을 다시 그리지 않는다. 손이 멈추면 크기와 함께 온다.
    const laidOut = dragging() && at.size === size ? at.inset : insetGiven;
    const changed: Partial<PictureOptions> = {
      ...(at.size !== size && size),
      ...(at.inset !== laidOut && { inset: laidOut }),
      ...(at.dark !== dark && { dark }),
      ...(at.pick !== shownPick && { pick: shownPick }),
      ...(at.lit !== lit && { lit }),
      ...(at.text !== text && { text }),
    };
    attempt(pictures, () => {
      if (Object.keys(changed).length) at.handle.set(changed);
      if (at.values !== values) at.handle.update(values);
    });
    Object.assign(at, { values, size, inset: laidOut, dark, pick: shownPick, lit, text });
  });
  useBeforePaint(seat);
  // 처음에는 솟아오르며 자리를 잡는다. 다 선 뒤에 한 번 더 맞춘다.
  const gripOn = rewind !== undefined;
  useEffect(() => {
    if (!gripOn || !values) return undefined;
    const timer = setTimeout(seat, 1_300);
    return () => clearTimeout(timer);
  }, [gripOn, pictures, values, size, inset]); // eslint-disable-line react-hooks/exhaustive-deps
  const onPointerDown = (e: PointerEvent): void => {
    const at = rewind && e.button === 0 ? handleAt() : null;
    if (!rewind || !at) return;
    const box = stage.current!.getBoundingClientRect();
    const onGrip = grip.current!.contains(e.target as Node);
    if (!onGrip && (at.label === false || Math.abs(e.clientY - box.top - at.y) >= LINE_PX)) return;
    e.preventDefault();
    grip.current!.focus({ preventScroll: true });
    setSpot(null);
    setHeld(true);
    const timeAt = (p: { clientX: number; clientY: number }) => live.current?.handle.timeAt?.(p.clientX - box.left, p.clientY - box.top);
    followPointer({
      from: until ?? now, timeAt, to: rewind.to, moved: () => { pulled.current = true; },
      end: () => { setHeld(false); setTimeout(() => { pulled.current = false; }); },
    });
    const line = onGrip ? null : timeAt(e);
    if (line) { pulled.current = true; rewind.to(line); }
  };
  // 화면을 숨길 때 React 는 layout effect 를 정리한다. 여기 것은 남아서 숨은 그림을 멈추고, 다시 보일 때 새로 그리지 않는다.
  useEffect(() => {
    const unwatch = watchPace(stage.current!, (next) => {
      if (pace.current === next) return;
      pace.current = next;
      const at = live.current;
      if (at) attempt(at.pictures, () => at.handle.set({ pace: next, motion: next !== 'still' }));
    });
    return () => { unwatch(); clear(); };
  }, []);

  const spotAt = (e: PointerEvent | React.MouseEvent): Spot | null => {
    const box = stage.current!.getBoundingClientRect();
    const hit = live.current?.handle.hit(e.clientX - box.left, e.clientY - box.top);
    return hit && find(choiceOf(hit)) ? spotOf(hit) : null;
  };
  const point = (next: Spot | null): void => setSpot((was) => (was && next && keyOf(was.choice) === keyOf(next.choice) && was.choice.at === next.choice.at && was.x === next.x && was.y === next.y ? was : next));
  const choose = (next: Spot | null): void => { setSpot(next); setChosen(next?.choice ?? null); };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey || !live.current) return;
    const at = picked ? items.findIndex((item) => keyOf(item) === keyOf(picked)) : -1;
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at < 0 ? items.length - 1 : at - 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to !== undefined) {
      const item = items[Math.max(0, Math.min(items.length - 1, to))];
      choose(placeOf(live.current.handle as PictureHandle<never>, item, live.current.size, inset));
    } else if ((e.key === 'Enter' || e.key === ' ') && picked && onOpen) onOpen(picked);
    else if (e.key === 'Escape' && picked) choose(null); // 고른 것이 없으면 화면이 받아 한 겹 돌아간다
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const timesOf = (talkId: string | undefined): number | null => (data as PictureData['day'] & { range: 'day' }).alive?.live.find((l) => l.talkId === talkId)?.times ?? null;
  const spoken = day && 'hours' in day && day.sky ? [label, aliveText(t, day.sky, quota, now)].filter(Boolean).join('. ') : label;
  const sayOf = (item: PictureItem): string => {
    if (typeof item.value !== 'number') {
      const pace = isToday && item.kind === 'mark' && item.id === `${item.talkId}running` ? paceText(t, timesOf(item.talkId)) : null;
      return [item.value, pace].filter(Boolean).join(' · ');
    }
    const used = usedName(item.value);
    if (!day) return used;
    if (item.kind === 'talk') {
      const hour = 'hours' in day ? day.hours.find((h) => h.hour_ts === item.at) : undefined;
      const done = doneOf(hour, String(item.id));
      const made = madeOf(hour, String(item.id));
      const said = t('ui:picture.at', { when: hourName(item.at), used, percent: item.share });
      return [said, done > 0 && t(done === 1 ? 'ui:living.done-one' : 'ui:living.done', { n: done }), made > 0 && t('ui:living.made', { n: made })].filter(Boolean).join(' · ');
    }
    if (item.others) return `${used} · ${t('ui:picture.others', { used: usedName(item.others) })}`;
    if (item.kind !== 'day') return used;
    if (chosen?.kind === 'talk') {
      const mine = usedOn(day, item.at, String(chosen.id));
      return `${used} · ${mine > 0 ? t('ui:picture.mine', { used: usedName(mine) }) : t('ui:picture.mine-none')}`;
    }
    return day.typical ? `${used} · ${t('ui:picture.ratio', { times: (item.value / day.typical).toFixed(1) })}` : used;
  };

  if (unread && kind !== 'talkMini') {
    return (
      <div className="picture" role="group" aria-label={label} {...attributes}>
        <div className="picture-stage" ref={stage} />
        <div className="picture-failed" style={{ top, right, bottom, left }}><LoadFailed onRetry={ask} asking={asking} /></div>
      </div>
    );
  }
  if (failed && failed === pictures && kind !== 'talkMini') {
    return (
      <div className="picture" role="group" aria-label={label} {...attributes}>
        <div className="picture-stage" ref={stage} />
        <div className="picture-failed" style={{ top, right, bottom, left }}>
          {t('ui:picture.failed')}
          {themeNames().length > 1 && <button type="button" onClick={chooseNextTheme}>{t('ui:picture.other-theme')}</button>}
        </div>
      </div>
    );
  }
  // 작은 그림은 단추인 줄 안에 있어 단추도 글도 넣지 않고 비워 둔다.
  if (!items.length && !rewind) {
    return <div className="picture" role="img" aria-label={label} {...attributes}><div className="picture-stage" ref={stage} /></div>;
  }
  return (
    <div
      className="picture" role="group" aria-label={spoken} tabIndex={0} {...attributes}
      style={onOpen && noted ? { cursor: 'pointer' } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={(e) => point(held || grip.current?.contains(e.target as Node) ? null : spotAt(e))}
      onPointerLeave={() => setSpot(null)}
      onBlur={() => setSpot(null)}
      onClick={(e) => { if (pulled.current) { e.stopPropagation(); return; } const next = spotAt(e); choose(next); const item = find(next?.choice ?? null); if (item) onOpen?.(item); }}
      onKeyDown={onKeyDown}
    >
      <div className="picture-stage" ref={stage} />
      {rewind && <Grip ref={grip} rewind={rewind} now={now} held={held} />}
      <Note spot={spot} size={size} inset={inset}>{noted && (note ? note(noted) : <><b>{noted.name}</b>{sayOf(noted)}</>)}</Note>
    </div>
  );
}

/** 값이 뜨는 표. 그림 밖이나 얹힌 것 아래로 나가지 않는다. */
function Note({ spot, size, inset, children }: { spot: Spot | null; size: Size | null; inset: Inset; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useBeforePaint(() => {
    const el = ref.current!;
    if (!spot || !size) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    el.style.left = `${Math.max(inset.left, Math.min(size.width - inset.right - w, spot.x - w / 2))}px`;
    el.style.top = `${spot.y - h - 12 < inset.top ? spot.y + 16 : spot.y - h - 12}px`;
  });
  return <div className="picture-note" role="status" hidden={!children} ref={ref}>{children}</div>;
}
