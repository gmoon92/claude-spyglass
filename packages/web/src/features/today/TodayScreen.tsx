/**
 * features/today/TodayScreen.tsx — 첫 장면 「오늘」(/, /today/…)
 *
 * 그림이 창 전체에 깔리고 글과 카드는 그 위에 놓인다. 그림의 조각을 누르면 주소가 바뀌고, 그림은 위의 띠가 되고 상세가 밑에 열린다.
 * 그림은 두 모습에서 같은 것이라 떼지 않는다.
 *
 * 호출 흐름: App.AppRoutes → <TodayScreen/>.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import type { NowWaiting } from '@spyglass/types';
import { ROUTE_PATHS } from '../../app/app-mode-route';
import { againPath, sessionPath, SESSIONS_PATH } from '../../app/browse-route';
import { hitPath } from '../../app/hit-path';
import { TODAY_ASKS_PATH, todayPlace } from '../../app/today-route';
import { historyPath } from '../../app/window/pages';
import { useLeave } from '../../app/window/use-return';
import { FRAME_RANGES, pickOne, showRange, useFrameStore, type FrameRange } from '../../components/frame/frame-store';
import { useRewind, useRewindStore } from '../../components/frame/rewind';
import { useFrame, useSlim } from '../../components/frame/use-frame';
import { onPanels, useNarrow, usePanelsStore } from '../../components/panels/panels-store';
import { ComputerBoard } from '../../components/panels/this-computer/ComputerBoard';
import { OnePiece, TODAY } from '../../components/one-piece';
import type { PictureItem } from '../../components/picture/items';
import { Picture } from '../../components/picture/Picture';
import { useNow } from '../../components/picture/surroundings';
import { usedName } from '../../components/picture/words';
import { firstStood } from '../../lib/first-stand';
import { useOpenFromPress } from '../../lib/opening';
import { useReconnect } from '../../lib/reconnect';
import { useScreen, useScreenEffect } from '../../lib/screen-visible';
import { useLate } from '../../lib/use-late';
import { useTheme } from '../../themes/theme-store';
import { useNowStore, type NowBlank } from '../now/now-store';
import { hasAny } from '../now/use-now-feed';
import { useUsageLimits } from '../topbar/QuotaChip';
import { AskRest, CutLead } from './AskLead';
import { bandPick } from './detail/spans';
import { Detail } from './detail/Detail';
import { RestTalks } from './detail/RestTalks';
import { Dock } from './Dock';
import { Lead } from './Lead';
import { nearLimit } from './sums';
import { LimitLine } from './LimitLine';
import { RewindAskLine, RewindLead } from './RewindLead';
import { Used } from './Used';
import { useAway } from './use-away';
import { useGlance } from './use-glance';
import { useRoom } from './use-room';
import { useStand } from './use-stand';
import { useUnderPanels } from './use-under-panels';
import { useTodayLink } from './use-today-link';
import './today.css';

const HOOKS_PATH = `${ROUTE_PATHS.settings}#hooks`;
/** Esc 를 먼저 받을 것들. */
const FLOATING = '[role="dialog"], [role="menu"], .today-used > [aria-expanded="true"]';
/** 값을 받은 그림이 왼쪽 위의 글을 기다리는 시간. 글이 커지면 산이 낮아지므로 함께 선다. 보통은 몇 ms 안에 온다. */
export const WORDS_MS = 200;

export function TodayScreen(): ReactElement {
  const { t, i18n } = useTranslation();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const leave = useLeave();
  useTodayLink();
  const { visible } = useScreen();
  const { name: theme, attributes } = useTheme();
  const round = theme === 'clock';
  /** 하늘에 해와 달이 뜨는 그림인가. */
  const land = theme === 'landscape';
  const slim = useSlim();
  const place = todayPlace(pathname, search);
  const opened = place.kind !== 'picture';
  const { range: chosen, pick, day, inset: frame } = useFrame('today', !opened);
  // 고른 기간의 값이 올 때까지 그림은 앞 기간의 것이다. 손잡이, 누른 자리, 읽어 줄 문장도 그 그림의 것이어야 한다.
  const range = day.value?.range ?? chosen;
  const blank = useNowStore((s) => s.blank);
  const stopped = useNowStore((s) => s.stopped);
  const { asking, ask: reconnect } = useReconnect();
  const drawn = hasAny(null, day.value);
  useEffect(() => { if (drawn) useNowStore.setState({ seen: true }); }, [drawn]);
  const { away, end } = useAway();
  const glance = useGlance(away);
  const limits = useUsageLimits();
  const now = useNow(visible);

  const band = useMemo(() => bandPick(place, day.value), [pathname, search, day.value]); // eslint-disable-line react-hooks/exhaustive-deps
  useAwayRange(away?.since ?? null, end);
  const whole = useRef<HTMLDivElement>(null);
  useOpenFromPress(whole, '.detail:not([data-phase=coming]), .mac-board', opened ? pathname + search : null, '.today-pic');

  const lead = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLDivElement>(null);
  const limitLine = useRef<HTMLButtonElement>(null);
  const plain: NowBlank | 'unread' | null = blank ?? (glance.failed && !glance.sum ? 'unread' : null);
  const bare = plain === 'first' || plain === 'ready' || plain === 'down' || plain === 'unread';
  // 기록이 없을 뿐이면 풍경은 산이 없는 하늘과 물을 깐다. 다른 테마의 빈 그림은 가운데의 글과 겹치고, 못 읽은 것은 없는 것이 아니라 그리지 않는다.
  const sky = land && (plain === 'first' || plain === 'ready');
  const asked = glance.asks.length > 0;
  const filled = !!day.value && !!glance.sum;
  const reading = !plain && stopped === null && !(filled && blank !== undefined);
  useEffect(() => { if (!reading) firstStood(); }, [reading]);
  const shown = [theme, opened, plain, stopped, reading, filled, asked, !!glance.again, glance.cards.length, slim, i18n.language].join();
  const docked = glance.sized ? [opened, !!glance.again, glance.cards.length, slim].join() : null;
  const held = useHeld(day.value !== null, reading && !opened);
  const measured = useRoom({ lead, dock, blank: middle, limits: land ? limitLine : undefined }, frame, { shown, round, asked, docked, drawn: day.value !== null && !held });

  const up = useStand(opened || bare || stopped !== null || glance.sized);
  const late = useLate(up || reading ? null : 'dock');
  const beside = usePanelsStore((s) => onPanels(s, 'today').map((p) => p.id).join());
  useUnderPanels(dock, [shown, beside, useNarrow(), opened].join());

  const rewind = useRewind(day.value?.range === 'day' && !opened && plain === null && stopped === null);
  const { until, shown: then, sum: thenSum, ask: thenAsk } = useRewindStore();
  /** 왼쪽 위에 「읽는 중」이 서나. 값은 왔는데 기록이 끊겼는지만 모르면 그 밑에 제 글이 보이지 않게 자리를 잡는다. */
  const filling = (reading || !filled) && stopped === null && plain !== 'cut' && !(until !== null && thenSum);
  const fresh = useFirst(opened || until !== null);
  // 글의 높이가 달라져도 끄는 동안 그림은 제자리에 있다.
  const before = useRef(measured);
  if (!then) before.current = measured;
  const room = then ? { ...before.current, left: measured.left, right: measured.right } : measured;

  // Esc 나 그림의 빈 곳을 누르면 한 겹 돌아간다: 상세는 그림으로, 고른 대화는 모두로.
  const picked = useFrameStore((s) => s.pick);
  const shut = (): void => navigate(ROUTE_PATHS.browse);
  useScreenEffect(() => {
    if ((!picked && !opened) || until !== null) return undefined;
    const key = (e: KeyboardEvent): void => {
      // 한글을 치는 중의 Esc 는 글자를 마치는 키이고, 떠 있는 것이 있으면 그것이 먼저 닫힌다.
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || document.querySelector(FLOATING)) return;
      e.stopPropagation();
      if (opened) shut(); else pickOne(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [picked, opened, until !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const onAsk = (w: NowWaiting): void => leave(historyPath(w.sessionId, w.turnId));
  const onMore = (): void => navigate(TODAY_ASKS_PATH);

  const hit = useRef(false);
  const open = (item: PictureItem): void => {
    hit.current = true;
    navigate(hitPath(item, { picture: 'day', range }));
  };
  const release = (): void => {
    if (!hit.current) { if (opened) shut(); else pickOne(null); }
    hit.current = false;
  };

  return (
    <div className="today" ref={whole} data-opened={opened || undefined} data-first={fresh || undefined} data-past={until !== null || undefined} data-stopped={(stopped !== null && !bare) || undefined} aria-busy={reading || undefined} {...attributes}>
      <div className="today-pic" onClick={release}>
        <Picture kind="day" data={held || (bare && !sky) ? null : then ?? day.value} rewind={rewind} pick={opened ? band : pick} inset={opened ? undefined : room} onOpen={open} label={t(range === 'day' ? 'ui:today.picture' : 'ui:today.picture-days')} />
      </div>
      {place.kind === 'computer' && <ComputerBoard />}
      {(place.kind === 'day' || place.kind === 'hour') && (
        <OnePiece of={pathname + search} by={TODAY}>
          <Detail place={place} onShut={shut} onRead={(id, turn) => leave(historyPath(id, turn))} />
        </OnePiece>
      )}
      {place.kind === 'asks' && <AskRest asks={glance.asks} stopped={stopped} onShut={shut} onGone={() => navigate(ROUTE_PATHS.browse, { replace: true })} onRead={onAsk} />}
      {place.kind === 'rest' && <RestTalks onShut={shut} onTalk={(id) => leave(sessionPath(id))} onAll={() => leave(SESSIONS_PATH)} />}
      {!opened && (bare ? <Blank place={middle} kind={plain} retry={glance.retry} /> : (
        <>
          {stopped !== null || plain === 'cut' ? (
            <CutLead place={lead} asks={glance.asks} stopped={stopped} onFix={() => (stopped === null ? navigate(HOOKS_PATH) : reconnect())} asking={asking} onRead={onAsk} onMore={onMore} />
          ) : until !== null && thenSum ? (
            <RewindLead place={lead} until={until} sum={thenSum} round={round} />
          ) : day.value && glance.sum && (
            <Lead
              place={lead} hold={reading} day={day.value} sum={glance.sum} asks={glance.asks} away={away} came={glance.came} round={round} limit={nearLimit(limits, now)}
              onRead={onAsk} onMore={onMore}
            />
          )}
          {filling && (
            <div className="today-lead today-reading" data-ask={asked || undefined} ref={filled ? undefined : lead} role="status"><p>{t('ui:talks.filling')}</p></div>
          )}
          {round && plain === null && until === null && !reading && !!glance.sum?.used && (
            <div className="today-round" style={{ top: room.top, right: room.right, bottom: room.bottom, left: room.left }}>
              <Used tokens={glance.sum.tokens} label={`${t('ui:today.used')} ${usedName(glance.sum.used)}`} />
            </div>
          )}
          <LimitLine place={limitLine} limits={limits} now={now} />
          {late && <p className="today-wait" role="status">{t('ui:panels.reading')}</p>}
          <Dock
            place={dock} waiting={!up} unsure={glance.unsure} again={glance.again} cards={glance.cards} minis={glance.minis} names={slim} away={away !== null}
            then={then && <RewindAskLine ask={thenAsk} day={then} onOpen={(a) => leave(historyPath(a.talkId, a.turnId))} />}
            onAgain={(row) => leave(againPath(row.id))} onCard={(c) => leave(historyPath(c.sessionId, c.kind === 'finished' ? c.turnId : null))}
          />
        </>
      ))}
    </div>
  );
}

/** 처음 서는 그림을 아직 붙들고 있나. 한 번 서면 다시 붙들지 않는다. */
function useHeld(came: boolean, reading: boolean): boolean {
  const [tired, setTired] = useState(false);
  const stood = useRef(false);
  if (came && (!reading || tired)) stood.current = true;
  const held = came && !stood.current;
  useEffect(() => {
    if (!held) return undefined;
    const id = setTimeout(() => setTired(true), WORDS_MS);
    return () => clearTimeout(id);
  }, [held]);
  return held;
}

/** 창을 켜고 처음 그리는 동안인가. 이때만 값이 옅은 데서 나타난다. 기간이나 프로젝트를 바꾸거나, 상세를 열거나, 되감으면 끝난다. */
function useFirst(touched: boolean): boolean {
  const key = useFrameStore((s) => `${s.range} ${s.project ?? ''}`);
  const first = useRef<string | null>(key);
  if (touched || first.current !== key) first.current = null;
  return first.current !== null;
}

/** 비웠다 온 날에는 마지막으로 본 때가 드는 기간을 고른다. 골라 둔 기간에 이미 들면 그대로 둔다. 사람이 기간을 바꾸면 그날의 모습은 끝난다. */
function useAwayRange(since: number | null, end: () => void): void {
  const range = useFrameStore((s) => s.range);
  const chosen = useRef<FrameRange | null>(null);
  useEffect(() => {
    if (since === null) return;
    const need: FrameRange = Date.now() - since > 7 * 86_400_000 ? 'month' : 'week';
    chosen.current = FRAME_RANGES.indexOf(range) >= FRAME_RANGES.indexOf(need) ? range : need;
    showRange(chosen.current);
  }, [since]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (since !== null && range !== chosen.current) end(); }, [range]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** 볼 기록이 없을 때: 아직 잇지 않음, 첫 요청을 기다림, 못 읽음. */
function Blank({ place, kind, retry }: { place: RefObject<HTMLDivElement>; kind: NowBlank | 'unread' | null; retry: () => void }): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  if (kind === 'ready') return <div className="today-blank" ref={place}><h1>{t('ui:first.ask.head')}</h1><p>{t('ui:first.ask.sub')}</p></div>;
  if (kind === 'first') {
    return (
      <div className="today-blank" ref={place}>
        <h1>{t('ui:now.first.head')}</h1><p>{t('ui:first.link.sub')}</p>
        <button type="button" className="today-main" onClick={() => navigate(HOOKS_PATH)}>{t('ui:now.first.button')}</button>
      </div>
    );
  }
  return <div className="today-blank" ref={place}><h1>{t('ui:unread.head')}</h1><button type="button" className="today-main" onClick={retry}>{t('ui:now.down.button')}</button></div>;
}
