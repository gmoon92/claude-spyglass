/**
 * menubar/MenuBar.tsx — 메뉴 막대의 작은 창(너비 320). 창을 열지 않고 지금 가 봐야 하는지가 나온다.
 *
 * 위에서부터: 기록이 멈춤 → 나를 기다리는 물음 → 오늘의 작은 그림과 평소의 몇 배 → 한도 둘 → 볼 대화(오류가 이어진 것, 컨텍스트가 거의 찬 것, 도는 것) → 열기 · 설정 · 종료.
 * 앞의 둘은 있을 때만 있다. 여기서 답하거나 허락하지 않는다. 서버가 답하지 않을 때의 모습은 앱이 그린다(desktop menubar-page.js).
 *
 * 호출 흐름: 데스크톱 menubar-window.js → /menubar.html → main.tsx → <MenuBar/> → electronAPI.menuBar(높이, 할 일)
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { NowWaiting } from '@spyglass/types';
import { Picture, type PictureProps } from '../components/picture/Picture';
import { contextText } from '../components/picture/context-words';
import { clockName, dayName, usedName, weekdayName, weekdayShort } from '../components/picture/words';
import { blankOf, hasAny } from '../features/now/use-now-feed';
import { useBeforePaint } from '../hooks/use-before-paint';
import { useDesktopUpdate } from '../lib/desktop-update';
import { lastedText } from '../lib/duration';
import { getLocale } from '../lib/i18n-utils';
import { usePrivacyAlias } from '../lib/privacy-alias';
import { apart } from '../lib/same-names';
import { findStatusItem } from '../lib/status-api';
import { useTalkApp } from '../lib/talk-app';
import { toolWords } from '../lib/wall-words';
import { useTheme } from '../themes/theme-store';
import { sessionPath, sessionTurnPath } from '../app/browse-route';
import { limitsOf, useMenuBarData, type Limit } from './menubar-data';
import './menubar.css';

type Act = 'open' | 'close' | 'quit' | 'update';
interface MenuBarBridge { resize: (height: number) => void; act: (name: Act, route?: string) => void }
const bridge = (): MenuBarBridge | undefined => (window as unknown as { electronAPI?: { menuBar?: MenuBarBridge } }).electronAPI?.menuBar;
const act = (name: Act, route?: string): void => bridge()?.act(name, route);

/** 첫 답을 기다리는 시간. 넘으면 받은 것만으로 먼저 뜬다. */
const FIRST_WAIT_MS = 500;
const TALKS_MAX = 3;
/** 한도가 가깝다고 보는 사용률(%). 메뉴 막대 아이콘(desktop tray-state.js)과 같다. */
const NEAR_LIMIT = 85;

const number = (options: Intl.NumberFormatOptions) => (n: number): string => new Intl.NumberFormat(getLocale(), options).format(n);
const times = number({ maximumSignificantDigits: 2 });

/** 오늘이면 「11:20」, 아니면 앞에 요일이나 날짜를 붙인다. */
const clock = (at: number, now: number, other: (at: number) => string): string =>
  new Date(at).toDateString() === new Date(now).toDateString() ? clockName(at) : `${other(at)} ${clockName(at)}`;

const ICONS = {
  app: <><path d="M3.5 5.5 8 10l-4.5 4.5" /><rect x="10.5" y="12.5" width="7" height="3.2" rx="1" /></>,
  waiting: <><path d="M2 14h7" /><path className="fill" d="M10.5 3.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-3.2L10 14.7V4.5a1 1 0 0 1 .5-1z" /></>,
  running: <><path d="M2 10h8" /><circle cx="14" cy="10" r="3.6" /></>,
  stuck: <><path d="M2 10h6" /><rect x="9.5" y="3" width="4" height="14" rx="1.4" /></>,
  full: <><path d="M4 3v11.5a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V3" /><rect x="6.5" y="4" width="7" height="10" rx=".8" /></>,
};
const Icon = ({ name }: { name: keyof typeof ICONS }): ReactElement => <svg className={name} viewBox="0 0 20 20" aria-hidden="true">{ICONS[name]}</svg>;

/** 글이 설 자리를 비우고 남는 그림의 안쪽. 풍경은 글 뒤까지 그리고, 오른쪽 끝에 서는 해와 달과 지금의 산이 잘리지 않을 만큼만 비운다. 둥근 시계는 글의 오른쪽에, 돌과 나무는 물음이 서서 낮아졌을 때만 오른쪽에 선다. */
const BELOW = { left: 4, right: 4, top: 60, bottom: 20 }, BESIDE = { left: 148, right: 4, top: 12, bottom: 20 }, EDGE = { left: 0, right: 48, top: 0, bottom: 0 };
const INSETS: Record<string, Record<'tall' | 'low', PictureProps<'day'>['inset']>> = {
  clock: { tall: { left: 156, right: 12, top: 8, bottom: 8 }, low: { left: 212, right: 12, top: 8, bottom: 8 } },
  landscape: { tall: EDGE, low: EDGE },
  stone: { tall: BELOW, low: BESIDE },
  tree: { tall: BELOW, low: BESIDE },
};
const insetOf = (theme: string | null, small: boolean): PictureProps<'day'>['inset'] => INSETS[theme ?? '']?.[small ? 'low' : 'tall'];

export function MenuBar(): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const { name: theme, attributes } = useTheme();
  const { now, day, today, status, full, started, waiting } = useMenuBarData();
  const update = useDesktopUpdate().state as { state?: string } | null;
  const root = useRef<HTMLDivElement>(null);
  const [late, setLate] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setLate(true), FIRST_WAIT_MS);
    const onKey = (e: KeyboardEvent): void => {
      const name = e.key === 'Escape' ? 'close' : e.metaKey && e.key === 'o' ? 'open' : e.metaKey && e.key === 'q' ? 'quit' : null;
      if (!name) return;
      e.preventDefault();
      act(name, name === 'open' ? '/' : undefined);
    };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', onKey); };
  }, []);
  const told = useRef(0);
  useBeforePaint(() => {
    const height = root.current!.offsetHeight;
    if (((waiting || theme === null) && !late) || height === told.current) return;
    told.current = height;
    bridge()?.resize(height);
  });

  const at = Date.now();
  const blank = blankOf(status, false, hasAny(now, day));
  const asks = (now?.waiting ?? []).filter((w) => w.kind !== 'stuck');
  const stuck = (now?.waiting ?? []).filter((w) => w.kind === 'stuck');
  const limits = limitsOf(status, at);
  const nameOf = (w: { name: string | null }): string => alias.input(w.name ?? t('ui:talks.file.no-ask'));
  const seen = new Set(stuck.map((w) => w.sessionId));
  const nearlyFull = full.filter((f) => !seen.has(f.sessionId));
  for (const f of nearlyFull) seen.add(f.sessionId);
  const talks = [
    ...stuck.map((w) => ({ id: w.sessionId, path: w.turnId ? sessionTurnPath(w.sessionId, w.turnId) : sessionPath(w.sessionId), icon: 'stuck' as const, name: nameOf(w), project: alias.project(w.projectAliasNo, w.project), doing: t('ui:menubar.stuck', { where: toolWords(t, w.tool ?? ''), n: w.count }) })),
    ...nearlyFull.map((f) => ({ id: f.sessionId, path: sessionPath(f.sessionId), icon: 'full' as const, name: f.name === null && f.project !== null ? alias.project(f.projectAliasNo, f.project) : nameOf(f), project: f.project && alias.project(f.projectAliasNo, f.project), doing: contextText(t, f.used, f.basis) })),
    ...(now?.running ?? []).filter((r) => !seen.has(r.sessionId))
      .map((r) => ({ id: r.sessionId, path: sessionPath(r.sessionId), icon: 'running' as const, name: nameOf(r), project: alias.project(r.projectAliasNo, r.project), doing: r.doing && alias.content(r.doing) })),
  ];
  const began = apart(talks.slice(0, TALKS_MAX).map((talk) => ({ ...talk, startedAt: started.get(talk.id) ?? null })), at, getLocale(), (when) => t('ui:frame.started', { when }));
  const since = findStatusItem(status, 'hooks')?.detail.lastEventAt ?? null;
  const cut = blank === 'cut' || blank === 'first';

  // 멈춘 때까지의 양을 지금까지의 평소와 견주면 틀린 값이 되므로 멈췄을 때는 양만 적는다.
  let head: string | null = null;
  let under: ReactNode = null;
  if (blank === 'ready') [head, under] = [t('ui:menubar.first'), t('ui:menubar.first-why')];
  else if (today && cut && since !== null) [head, under] = [usedName(today.weight), t('ui:menubar.used-until', { at: clock(since, at, dayName) })];
  // 기록을 받은 적이 없을 때의 0 은 안 쓴 날로 읽혀 적지 않는다.
  else if (today && !(cut && today.weight === 0)) {
    const [before, after] = t('ui:menubar.used', { n: '{n}' }).split('{n}');
    [head, under] = today.ratio === null
      ? [usedName(today.weight), t('ui:menubar.used-today')]
      : [t('ui:menubar.times', { n: times(today.ratio) }), <>{before}<b>{usedName(today.weight)}</b>{after}</>];
  }

  return (
    <div className="menubar" ref={root} {...attributes} data-asked={asks.length > 0 || undefined} data-first={blank === 'ready' || undefined}>
      {cut && (
        <div className="menubar-stop">
          <b>{since === null ? t('ui:menubar.not-connected') : t('ui:menubar.stopped', { at: clock(since, at, dayName) })}</b>
          <button type="button" className="btn plain" onClick={() => act('open', '/settings#hooks')}>{t('ui:menubar.fix')}</button>
        </div>
      )}
      {asks[0] && <Ask ask={asks[0]} name={nameOf(asks[0])} at={at} more={asks.length - 1} />}
      <div className="menubar-day" onClick={() => act('open', '/')}>
        <Picture kind="day" data={day} label={t('ui:menubar.picture')} inset={insetOf(theme, asks.length > 0)} />
        {head !== null && <p><strong>{head}</strong>{under}</p>}
      </div>
      {limits.length > 0 && <button type="button" className="menubar-limits" onClick={() => act('open', '/?panel=limit')}>{limits.map((limit) => <LimitRow key={limit.name} limit={limit} at={at} />)}</button>}
      {talks.length > 0 && (
        <div className="menubar-talks" role="group" aria-label={t('ui:menubar.running')}>
          {talks.slice(0, TALKS_MAX).map((talk) => (
            <button key={talk.id} type="button" onClick={() => act('open', talk.path)}>
              <Icon name={talk.icon} />
              <span>
                <b className="menubar-name"><span>{talk.name}</span>{began.has(talk.id) && <small>{began.get(talk.id)}</small>}</b>
                {talk.doing && <span className="sub">{talk.doing}</span>}
              </span>
            </button>
          ))}
          {talks.length > TALKS_MAX && <button type="button" onClick={() => act('open', '/sessions')}><span className="sub">{t('ui:menubar.more', { n: talks.length - TALKS_MAX })}</span></button>}
        </div>
      )}
      {(update?.state === 'available' || update?.state === 'failed') && (
        <button type="button" className="menubar-update" onClick={() => act('update')}>{t(update.state === 'failed' ? 'ui:window.update-failed' : 'ui:window.update-available')}</button>
      )}
      <footer>
        <button type="button" className="btn plain" onClick={() => act('open', '/')}>{t('ui:menubar.open')} <kbd>⌘O</kbd></button>
        <button type="button" className="btn text" onClick={() => act('open', '/settings')}>{t('ui:window.settings')}</button>
        <button type="button" className="btn text" data-tip={t('ui:menubar.quit-note')} onClick={() => act('quit')}>{t('ui:menubar.quit')} <kbd>⌘Q</kbd></button>
      </footer>
    </div>
  );
}

const SAY_KEYS: Record<string, string> = {
  Bash: 'ui:now.ask.head-command', Edit: 'ui:now.ask.head-file', Write: 'ui:now.ask.head-file', MultiEdit: 'ui:now.ask.head-file', NotebookEdit: 'ui:now.ask.head-file',
};

/** 나를 기다리는 물음 하나의 전문. 여럿이면 가장 오래된 것. 누르면 그 대화, 단추는 답하는 창. */
function Ask({ ask, name, at, more }: { ask: NowWaiting; name: string; at: number; more: number }): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const app = useTalkApp(ask);
  const folder = alias.masked ? null : ask.folder ?? ask.project;
  const text = ask.text === null ? null : alias.content(ask.text);
  const choices = alias.masked ? [] : ask.questions[0]?.choices ?? [];
  const openTalk = (): void => act('open', sessionPath(ask.sessionId));
  return (
    <div className="menubar-ask">
      <button type="button" className="menubar-asked" onClick={openTalk}>
        <span className="who"><Icon name="waiting" /><span>{name}</span><b>{t('ui:menubar.waited', { time: lastedText(at - ask.at) })}</b></span>
        {ask.kind === 'question' ? <>
          <strong>{text ?? t('ui:now.pick.head')}</strong>
          {choices.map((choice) => <span key={choice} className="choice">{choice}</span>)}
        </> : <>
          <strong>{t(SAY_KEYS[ask.tool ?? ''] ?? 'ui:now.ask.head-other')}</strong>
          {text && <code>{text}</code>}
        </>}
      </button>
      <button type="button" className="btn main" onClick={app.name === null ? openTalk : app.open}>
        {app.name === null ? t('ui:menubar.open-talk') : <><Icon name="app" />{t('ui:menubar.open-app', { app: app.name })}</>}
      </button>
      <p className="sub">{folder === null ? t('ui:menubar.where-hidden') : t('ui:menubar.where', { folder })}</p>
      {more > 0 && <button type="button" className="sub" onClick={() => act('open', '/')}>{t('ui:menubar.more-asks', { n: more, count: more })}</button>}
    </div>
  );
}

/** 찬 만큼이 막대, 지난 만큼이 금. */
function LimitRow({ limit, at }: { limit: Limit; at: number }): ReactElement {
  const { t } = useTranslation();
  const used = limit.atLeast ? t('ui:quota.at-least', { pct: limit.used }) : `${limit.used}%`;
  return (
    <span className="menubar-limit" data-near={limit.used >= NEAR_LIMIT || undefined}>
      <span>
        <span>{t(limit.name === 'week' ? 'ui:menubar.week' : 'ui:menubar.five')} <b>{used}</b></span>
        <span className="sub">{t('ui:menubar.resets', { at: clock(limit.resetsAt, at, getLocale() === 'en' ? weekdayShort : weekdayName) })}</span>
      </span>
      <span className="meter" aria-hidden="true"><i style={{ width: `${Math.min(100, limit.used)}%` }} /><i style={{ left: `${limit.elapsed}%` }} /></span>
    </span>
  );
}
