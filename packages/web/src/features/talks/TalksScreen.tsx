/**
 * features/talks/TalksScreen.tsx — 「대화」(/sessions, /sessions/<대화>, /sessions/<대화>/all[/<차례>[?cell]])와 찾기(/find?q=&kind=&row=&turn=), 파일의 이력(/find?file=), 줄일 수 있는 사용량(/sessions/<대화>?savings=)
 *
 * 찾는 칸은 대화 목록 위에 있어 한 화면이 둘을 맡는다 — 따로 두면 글을 치는 사이에 칸을 잃는다.
 * 무엇을 보일지는 모두 주소에 있다. 옛 「자세히」의 주소(/raw, /full)는 그 대화다.
 * 호출 흐름: App.AppRoutes → <TalksScreen/> → TalkList(왼쪽) · TalkBody(오른쪽), 코드를 찾으면 code-history 의 것.
 */
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { FindKind, FindRow } from '@spyglass/types';
import { isTellingLine } from '../../../../types/src/code-history';
import { FIND_PATH, SESSIONS_PATH, sessionPath } from '../../app/browse-route';
import { underFile, useBack, useLeave, useStay } from '../../app/window/use-return';
import { chooseProject, useFrameStore } from '../../components/frame/frame-store';
import { OnePiece, useTurn } from '../../components/one-piece';
import { useTopToday } from '../../components/frame/use-day';
import { Icon } from '../../components/kit/Icon';
import { PaneSearch } from '../../components/pane/PaneSearch';
import { dropSift, useSiftStore } from '../../components/panels/talk-sift';
import { SavingsBoard } from '../../components/panels/savings/SavingsBoard';
import { useSize } from '../../components/picture/surroundings';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useScreenKeys } from '../../lib/screen-keys';
import { useScreen, useScreenEffect } from '../../lib/screen-visible';
import { useAppStore } from '../../stores/app-store';
import { viewKey } from '../../stores/view-store';
import { useTheme } from '../../themes/theme-store';
import { readCodeLine } from '../code-history/code-api';
import { lineToFind, looksLikeCode } from '../code-history/code-words';
import { CodeBoard } from '../code-history/CodeBoard';
import { CodeChangeView } from '../code-history/CodeChangeView';
import { CodeFound, codeHits } from '../code-history/CodeFound';
import { historyPath, historyPlace } from '../talk-history/paths';
import { TalkBody } from './TalkBody';
import { FoundKinds, FoundRows, TalkRows } from './TalkList';
import { nameIn, withOpened } from './talks-rows';
import { chooseSort, SORTS, useTalkSort } from './talks-sort';
import { dayText, FIND_KINDS } from './talks-words';
import { useFolds, useFound, useRead, useTalk, useTalks } from './use-talks';
import './talks.css';

/** 글자마다 묻지 않고 잠깐 멈추면 찾는다. */
const TYPING_MS = 250;
const NO_WORDS: readonly string[] = [];
const FOLDS = ['once', 'given'] as const;

interface FindPlace { q: string; kind?: FindKind | 'code' | null; row?: string; /** 빈 글이면 차례를 닫았다. 없으면 찾은 줄의 차례다. */ turn?: string; cell?: boolean }

function findPath({ q, kind, row, turn, cell }: FindPlace): string {
  const given: [string, string | null | undefined][] = [['q', q], ['kind', kind], ['row', row], ['turn', turn], ['cell', cell ? '1' : undefined]];
  return `${FIND_PATH}?${new URLSearchParams(given.filter((x): x is [string, string] => x[1] != null)).toString()}`;
}

/** 주소의 대화. */
function talkIdOf(pathname: string): string | null {
  const m = /^\/sessions\/([^/]+)/.exec(pathname);
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return null; }
}

/** 글이 이 칸에 다 들어가나. 잴 수 없으면 들어간다고 본다. */
function fits(field: HTMLInputElement, text: string): boolean {
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) return true;
  pen.font = getComputedStyle(field).font;
  return pen.measureText(text).width <= field.clientWidth;
}

/** 찾는 칸. 안내 글이 잘리면 짧은 글을 보인다. 읽어 주는 이름은 긴 글 그대로다. */
function FindField({ onPaste, ...field }: { value: string; onChange: (value: string) => void; onPaste: (e: ClipboardEvent) => void; focusSignal: number }): ReactElement {
  const { t } = useTranslation();
  const box = useRef<HTMLLabelElement>(null);
  const size = useSize(box);
  const full = t('ui:talks.search');
  const [short, setShort] = useState(false);
  // 숨긴 장면의 요소는 떼어져 있다. 그리는 중에 읽지 않고 그린 뒤에 잰다.
  useBeforePaint(() => {
    const input = box.current?.querySelector('input');
    if (input && size !== null) setShort(!fits(input, full));
  }, [size, full]);
  return <label ref={box} className="kit-field" onPaste={onPaste}><Icon name="find" /><PaneSearch {...field} placeholder={full} short={short ? t('ui:talks.search-short') : undefined} /></label>;
}

export function TalksScreen(): ReactElement {
  const { t, i18n } = useTranslation();
  const { attributes } = useTheme();
  const location = useLocation();
  const { pathname, search, key, state } = location;
  const { visible, visit } = useScreen();
  const privacy = usePrivacyAlias();
  // 목록, 펼친 묶음, 상세가 함께 쓴다. 저마다 읽으면 같은 것을 그만큼 묻는다.
  const topToday = useTopToday();
  const keep = useStay();
  const leave = useLeave();
  const back = useBack();
  const focusSignal = useAppStore((s) => s.searchFocusSignal);
  const root = useRef<HTMLDivElement>(null);

  const params = new URLSearchParams(search);
  const q = privacy.masked || pathname !== FIND_PATH ? '' : (params.get('q') ?? '').trim();
  const asked = FIND_KINDS.find((k) => k === params.get('kind')) ?? null;
  const file = pathname === FIND_PATH ? params.get('file') : null;
  const openId = talkIdOf(pathname);
  const savings = openId === null ? null : params.get('savings');
  const project = useFrameStore((s) => s.project);
  const reading = q === '' && file === null;
  const sort = useTalkSort((s) => s.sort);
  const talks = useTalks('open', project, reading, sort);
  const folds = useFolds(project, reading);
  const [unfolded, setUnfolded] = useState<readonly (typeof FOLDS)[number][]>([]);
  const once = useTalks('once', project, reading && unfolded.includes('once'));
  const given = useTalks('given', project, reading && unfolded.includes('given'));
  const feeds = { once, given };
  // 찾은 것이 처음 올 때까지는 대화 목록을, 좁힌 목록이 처음 올 때까지는 찾은 것을 그대로 둔다.
  const { found, kind, more: moreFound, retry: retryFind } = useFound(q, asked, project, project !== null && talks.rows === undefined);
  const finding = found !== undefined;

  // 코드 한 줄이면 그 줄을 추가한 요청도 찾는다. 코드를 먼저 보이는 것은 코드처럼 생겼거나 다른 데에 없을 때뿐이다.
  const byCode = looksLikeCode(q);
  const asksCode = q !== '' && (byCode || isTellingLine(q));
  const [codeAgain, setCodeAgain] = useState(0);
  const code = useRead(asksCode ? viewKey('code-line', q, null, project) : null, readCodeLine(q, { project }), codeAgain);
  const codes = code ? codeHits(code) : [];
  const nowhere = found !== undefined && !found?.rows.length && found?.project == null;
  const onCode = finding && asksCode && (params.get('kind') === 'code' || (asked === null && code != null && (codes.length > 0 ? byCode || nowhere : byCode && nowhere)));
  const change = onCode ? codes.find((h) => h.id === params.get('row')) ?? codes[0] ?? null : null;

  // 치는 중의 글. 주소에는 멈춘 뒤에 적는다.
  const [typed, setTyped] = useState<string | null>(null);
  const before = useRef(SESSIONS_PATH);
  if (pathname !== FIND_PATH) before.current = pathname + search;
  // 줄이나 메뉴를 눌러 옮겼으면 치던 말을 버린다. 남겨 두면 누른 것을 찾기가 덮는다.
  const finds = useRef(false);
  useBeforePaint(() => {
    if (!finds.current) setTyped(null);
    finds.current = false;
  }, [key, visit]);
  useScreenEffect(() => {
    if (typed === null) return undefined;
    const timer = setTimeout(() => {
      const next = typed.trim();
      if (next !== q) {
        finds.current = true;
        keep(next === '' ? before.current : findPath({ q: next }));
      }
      setTyped(typed.trim() === typed ? null : typed);
    }, TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  // 창 머리에서 프로젝트를 바꾸면 그 프로젝트의 첫 대화부터 보인다. 다른 화면에서 바꾸고 온 것은 주소를 따른다.
  const scope = useRef(project);
  useEffect(() => {
    if (scope.current === project) return;
    scope.current = project;
    before.current = SESSIONS_PATH;
    if (visible) keep(q === '' ? SESSIONS_PATH : findPath({ q }));
  }, [project]);

  // 주소에 대화가 없으면 첫 줄이다. 새 대화가 위에 붙어도 보던 것을 그대로 둔다.
  const first = useRef<string | null>(null);
  const listed = talks.rows ?? [];
  if (openId) first.current = null;
  else if (!listed.some((r) => r.sessionId === first.current)) first.current = listed[0]?.sessionId ?? null;

  const row = finding && !onCode ? found?.rows.find((r) => r.id === params.get('row')) ?? found?.rows[0] ?? null : null;
  // 파일의 이력에는 대화가 없다. 온 대화를 그대로 두고, 모르면 비운다. 목록의 첫 줄로 채우면 보지 않은 대화의 값이 패널에 선다.
  const came = useRef<string | null>(null);
  const under = underFile(location);
  const id = file !== null ? under && (talkIdOf(under) ?? came.current) : finding ? row?.sessionId ?? null : openId ?? first.current;
  if (file === null) came.current = id;
  // 패널은 오른쪽에 보이는 대화를 따른다.
  useBeforePaint(() => useFrameStore.setState({ talk: id }), [id]);
  // 도구로 거른 것은 그 대화의 것이다. 다른 대화가 선 뒤에 푼다. 누른 때에 풀면 아직 보이는 앞 대화의 목록이 사라진다.
  const stood = useTurn((s) => s.shown);
  useEffect(() => { if (id !== null && stood === id && useSiftStore.getState().talkId !== id) dropSift(); }, [id, stood]);
  const folded = FOLDS.flatMap((f) => (unfolded.includes(f) ? feeds[f].rows ?? [] : []));
  const known = [...listed, ...folded].find((r) => r.sessionId === id) ?? null;
  const alone = useTalk(known || file !== null ? null : id, talks.again);
  const talk = known ?? alone.talk;
  const rows = withOpened(listed, finding || known ? null : talk, sort);
  const name = finding ? undefined : nameIn([rows, ...FOLDS.map((f) => feeds[f].rows ?? [])], id);

  const place = finding ? null : historyPlace(pathname);
  const turn = finding ? (params.has('turn') ? params.get('turn') || null : row?.turnId ?? null) : place?.turn ?? null;
  const asks = place?.tab === 'all' && turn === null;
  const cell = turn !== null && params.has('cell');
  const openTurn = (to: string | null, many = false): void => {
    if (finding) keep(findPath({ q, kind: asked, row: row?.id, turn: to ?? '', cell: many }));
    else if (id !== null) keep(to === null ? sessionPath(id) : `${historyPath(id, to)}${many ? '?cell' : ''}`);
  };
  // 다른 화면에서 바로 온 자리에서는 Esc 가 온 곳으로 돌아간다. 여기서 연 차례만 닫는다.
  const from = (state as { from?: unknown } | null)?.from;
  const arrived = useRef<{ from: unknown; path: string } | null>(null);
  if (arrived.current?.from !== from) arrived.current = { from, path: pathname + search };
  const openTalk = (to: string): void => keep(sessionPath(to));
  const openFound = (to: FindRow): void => keep(findPath({ q, kind: asked, row: to.id }));
  const openChange = (to: string): void => keep(findPath({ q, kind: 'code', row: to }));
  // 판에서 판을 다시 열었으면 온 곳도 이 판이다. 그때는 그 대화로 간다.
  const closeSavings = (): void => (back && !/[?&]savings=/.test((from as { path?: string }).path ?? '') ? back.run() : keep(sessionPath(openId!)));
  const closeFile = (): void => (back ? back.run() : keep(before.current));
  // 여러 줄을 붙여 넣으면 한 줄로 이어 붙지 않게 그 가운데 하나로 찾는다.
  const onPaste = (e: ClipboardEvent): void => {
    const line = lineToFind(e.clipboardData.getData('text'));
    if (line === null) return;
    e.preventDefault();
    setTyped(line);
  };

  useScreenKeys({
    move: (step) => {
      const ids = file !== null || savings !== null ? [] : onCode ? codes.map((h) => h.id) : finding ? (found?.rows ?? []).map((r) => r.id) : [...rows, ...folded].map((r) => r.sessionId);
      const now = onCode ? change?.id ?? null : finding ? row?.id ?? null : id;
      const next = ids[now === null ? 0 : ids.indexOf(now) + step];
      if (next === undefined) return;
      if (onCode) openChange(next);
      else if (finding) openFound(found!.rows.find((r) => r.id === next)!);
      else openTalk(next);
    },
    primary: () => root.current?.querySelector<HTMLElement>('[data-primary]')?.click(),
    back: () => {
      if (file !== null) closeFile();
      else if (savings !== null) closeSavings();
      else if (((turn === null && !asks) || arrived.current?.path === pathname + search) && dropSift()) return true;
      else if (back && arrived.current?.path === pathname + search) back.run();
      else if (turn !== null || asks) openTurn(null);
      else if (finding) keep(before.current);
      else if (back) back.run();
      else return false;
      return true;
    },
  });

  // 열면 바로 칠 수 있다. 다른 화면에서 온 자리와 펴 둔 차례에서는 Esc 와 ←→ 가 먼저라 커서를 옮기지 않는다.
  useScreenEffect(() => {
    if (!back && turn === null && !asks) root.current?.querySelector<HTMLInputElement>('.talks-list [data-pane-search]')?.focus({ preventScroll: true });
  }, []);

  const more = (label: string, run: () => void): ReactElement => <button type="button" className="talks-fold" onClick={run}>{label}</button>;
  const say = (head: string, todo?: string, retry?: () => void): ReactElement => (
    <div className="talks-none"><b>{head}</b>{todo && <p className="kit-sub">{todo}</p>}{retry && <button type="button" className="kit-btn plain" onClick={retry}>{t('ui:now.down.button')}</button>}</div>
  );

  const foundList = (): ReactElement | null => {
    if (!found) return say(t('ui:now.down.head'), undefined, retryFind);
    if (found.rows.length === 0 && found.project === null) {
      if (asksCode && code === undefined) return null;
      return found.filling ? say(t('ui:talks.filling')) : say(t('ui:talks.none.head'), found.from === null ? undefined : t('ui:talks.none.todo', { day: dayText(found.from, Date.now(), i18n.language) }));
    }
    return (
      <>
        <FoundRows
          found={found} words={q.split(/\s+/)} selected={row?.id ?? null}
          onSelect={openFound} onProject={(name) => { scope.current = name; chooseProject(name); keep(SESSIONS_PATH); }}
        />
        {moreFound ? more(t('ui:talks.more'), moreFound) : found.filling ? more(t('ui:talks.filling'), retryFind) : null}
      </>
    );
  };
  const codeList = (): ReactElement | null => (code ? <CodeFound found={code} selected={change?.id ?? null} onSelect={openChange} />
    : code === null ? say(t('ui:now.down.head'), undefined, () => setCodeAgain((n) => n + 1)) : null);
  const talkList = (): ReactElement | null => {
    if (talks.rows === undefined) return null;
    if (talks.rows === null) return say(t('ui:now.down.head'), undefined, talks.retry);
    return (
      <>
        {rows.length === 0 && (talks.filling ? say(t('ui:talks.filling')) : say(t('ui:talks.empty.head'), t('ui:talks.empty.todo')))}
        {rows.length > 1 && (
          <div className="talks-kinds" role="group" aria-label={t('ui:talks.sort')}>
            {SORTS.map((s) => <button key={s} type="button" aria-pressed={s === sort} onClick={() => chooseSort(s)}>{t(`ui:talks.sort.${s}`)}</button>)}
          </div>
        )}
        <TalkRows rows={rows} top={topToday} selected={id} byFull={sort === 'full'} order={talks.order} stood={talks.stood} came={from} onSelect={openTalk} />
        {talks.more ? more(t('ui:talks.more'), talks.more) : talks.filling && rows.length > 0 ? more(t('ui:talks.filling'), talks.retry) : null}
        {folds && FOLDS.filter((f) => folds[f] > 0).map((f) => {
          const open = unfolded.includes(f);
          const feed = feeds[f];
          return (
            <div key={f}>
              <button type="button" className="talks-fold" aria-expanded={open} onClick={() => setUnfolded(open ? unfolded.filter((x) => x !== f) : [...unfolded, f])}>
                <span>{t(f === 'once' ? 'ui:talks.fold.once' : 'ui:talks.fold.given')}</span><span className="kit-num">{folds[f].toLocaleString()}</span>
              </button>
              {open && feed.rows === null && say(t('ui:now.down.head'), undefined, feed.retry)}
              {open && feed.rows && <TalkRows rows={feed.rows} top={topToday} selected={id} stood={feed.stood} came={from} onSelect={openTalk} />}
              {open && feed.more && more(t('ui:talks.more'), feed.more)}
            </div>
          );
        })}
      </>
    );
  };

  if (file !== null) {
    return (
      <div ref={root} className="talks kit" {...attributes}>
        {privacy.masked ? <p className="talks-masked kit-sub kit-small">{t('ui:talks.masked')}</p>
          : <CodeBoard key={file} file={file} line={params.get('line')} at={params.has('at') ? Number(params.get('at')) : null} onClose={closeFile} />}
      </div>
    );
  }
  if (savings !== null) {
    return <div ref={root} className="talks kit" {...attributes}><SavingsBoard key={openId} talkId={openId!} cause={savings} onClose={closeSavings} /></div>;
  }
  return (
    <div ref={root} className="talks kit" {...attributes}>
      <div className="talks-list">
        {privacy.masked ? <p className="talks-masked kit-sub kit-small">{t('ui:talks.masked')}</p> : (
          <FindField value={typed ?? q} onChange={setTyped} onPaste={onPaste} focusSignal={focusSignal} />
        )}
        <div className="talks-scroll">
          {finding && <FoundKinds found={found ?? null} code={code && (codes.length > 0 || byCode) ? code.total.edits + code.total.commands : null} kind={onCode ? 'code' : kind} onKind={(k) => keep(findPath({ q, kind: k }))} />}
          {finding && !onCode && byCode && !isTellingLine(q) && <p className="code-note">{t('ui:code.short')}</p>}
          {onCode ? codeList() : finding ? foundList() : talkList()}
        </div>
      </div>
      {change ? <section className="talks-body"><CodeChangeView key={`${change.id} ${q}`} hit={change} line={q} /></section> : id === null ? <section className="talks-body" /> : (
        <OnePiece of={id}><TalkBody id={id} talk={talk} name={name} absent={alone.absent} topToday={topToday} turn={turn} cell={cell} asks={asks} words={finding && !cell ? q.split(/\s+/) : NO_WORDS} back={back} onTurn={openTurn} onAsks={() => (finding ? leave : keep)(historyPath(id))} /></OnePiece>
      )}
    </div>
  );
}
