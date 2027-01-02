/**
 * features/talks/TalkBody.tsx — 고른 대화: 이름, 처음과 끝의 말, 한살이 그림, 아랫줄의 값
 *
 * 차례를 고르면 그림은 띠가 되고 밑에 그 차례가 열린다. 긴 대화는 그림의 한 칸에 차례가 여럿이라, 그때는 그 칸의 내 말을 먼저 고른다.
 * 차례가 하나뿐인 대화는 그림에 읽을 것이 없어 작은 그림과 그 차례를 바로 보인다.
 * 도구 패널에서 도구를 고르면 그림은 쓴 요청만 밝고, 밑에는 그 요청만 남는다(SiftedTurns). 이전과 다음도 남은 것만 넘긴다.
 * 원본 기록이 정리된 대화는 남은 합계만, 내 요청이 기록에 없는 대화는 남은 사용량과 도구를 보인다.
 *
 * 호출 흐름: TalksScreen → <OnePiece of={대화}><TalkBody/> → TalkTurnView.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement, type UIEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Talk, TalkCell, TalkCompaction, TalkShape, TalkTool, TalkTurn } from '@spyglass/types';
import type { PaneLink } from '../../components/pane/PaneScreen';
import { NewTurns } from '../../components/panels/follow/NewTurns';
import { useFollow } from '../../components/panels/follow/use-follow';
import { onPanels, togglePanel, unfoldPanels, usePanelsBeside, usePanelsStore } from '../../components/panels/panels-store';
import { dropSift, siftOf, useSift } from '../../components/panels/talk-sift';
import { Icon } from '../../components/kit/Icon';
import { useAwaited, usePhase } from '../../components/one-piece';
import { Picture } from '../../components/picture/Picture';
import { basisOf, contextName } from '../../components/picture/context-words';
import { miniWeight } from '../../components/picture/values';
import { clockName, momentName, usedName } from '../../components/picture/words';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchSessionSummary, type SessionCleaned, type SessionSummaryFacts } from '../../lib/session-summary-api';
import { useTalkApp } from '../../lib/talk-app';
import { viewKey } from '../../stores/view-store';
import { countIn, SiftedCell, SiftedTurns, useToolTurns } from './SiftedTurns';
import { CopyButton, Facts, Waiting, type Fact } from './talk-parts';
import { readAsks, readShape, readTools, readTurn, type Gone } from './talks-api';
import { fullLines, modelName, percent, spanText, timesOf, type T } from './talks-words';
import { turnFacts, TurnSplit, TurnWay } from './TalkTurnView';
import { useMinis, useRead, useTalkLive } from './use-talks';

/** 쓴 양의 갈래. 무게를 달기 전의 토큰이다. */
const KINDS = [['input', 'ui:today.kind-input'], ['cacheWrite', 'ui:today.kind-cache-write'], ['cacheRead', 'ui:today.kind-cache-read'], ['output', 'ui:today.kind-output']] as const;

/** 이 대화가 만들고 고친 것의 패널(K24). */
const MADE_PANEL = 'made';
const NO_TURNS: readonly string[] = [];
const NO_TOOLS: readonly TalkTool[] = [];
/** 맨 위나 맨 아래에서 이 안이면 끝에 있는 것으로 본다. */
const EDGE = 40;

export interface TalkBodyProps {
  id: string;
  /** 아직 모르면 null. */
  talk: Talk | null;
  /** 목록에 적힌 이름. 목록에서 연 것이 아니면 없다. */
  name?: string;
  absent: 'gone' | 'down' | null;
  /** 하루에 많이 쓴 다섯. 작은 그림의 색이 이 차례다(use-day useTopToday). */
  topToday: readonly string[] | undefined;
  /** 펼친 차례. cell 이면 그 차례로 시작하는 칸이다. */
  turn: string | null;
  cell: boolean;
  /** 내 부탁을 모두 펼쳤나. */
  asks: boolean;
  /** 불을 켤 말. */
  words: readonly string[];
  back: PaneLink | undefined;
  onTurn: (turn: string | null, cell?: boolean) => void;
  onAsks: () => void;
}

export function TalkBody({ id, talk, name, absent, topToday, turn, cell, asks, words, back, onTurn: openTurn, onAsks }: TalkBodyProps): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const main = useRef<HTMLElement>(null);
  const phase = usePhase();
  // 곧 사라질 대화가 주소를 되돌리지 않게 한다.
  const onTurn: TalkBodyProps['onTurn'] = phase === 'leaving' ? () => undefined : openTurn;
  const upright = useRef(phase === 'coming').current;
  const { again, begin, retry } = useTalkLive(id);
  const shape = useRead(viewKey('talk-shape', id), readShape(id), again, begin);
  const facts = useRead<SessionSummaryFacts>(viewKey('session-summary', id), (signal) => fetchSessionSummary(id, signal), again, begin);
  const cells = shape && shape !== 'gone' ? shape.cells : [];
  const only = cells.length === 1 && cells[0].turns === 1 ? cells[0].turnId : null;
  const opened = cell && only === null ? null : turn ?? only;
  const read = useRead(opened === null ? null : viewKey('talk-turn', id, opened), readTurn(id, opened ?? ''), again, begin);

  // 옆 차례로 넘길 때 새 차례가 올 때까지 보던 것을 둔다.
  const before = useRef<TalkTurn | Gone | null | undefined>(undefined);
  if (opened === null) before.current = undefined;
  else if (read !== undefined) before.current = read;
  const one = before.current;
  useAwaited(shape === undefined || (opened !== null && read === undefined), true);

  const starts = startsOf(cells);
  const openCell = (i: number): void => { if (cells[i]) onTurn(cells[i].turnId, cells[i].turns > 1); };
  const at = turn === null ? -1 : cell ? cells.findIndex((c) => c.turnId === turn) : cellOf(starts, cells, turn, one);
  const listed = cell && only === null ? cells[at] : undefined;

  // 도구로 거르기. 그림의 밝은 칸, 목록, 이전과 다음이 모두 sift.turns 에서 나온다.
  const pick = useSift(id);
  const sifting = pick !== null && cells.length > 0 && only === null;
  const tools = useRead(sifting ? viewKey('talk-tools', id) : null, readTools(id), again, begin);
  const sift = sifting && tools ? siftOf(translate, tools, pick) : null;
  const left = sift && countIn(sift.turns, starts);
  const litKey = left && cells.flatMap((c, i) => (left[i] > 0 ? [c.turnId] : [])).join('\n');
  const lit = useMemo(() => litKey?.split('\n') ?? null, [litKey]);
  const many = at >= 0 && cells[at].turns > 1;
  const inCell = useToolTurns(id, many ? sift : null, starts[at], starts[at] + (cells[at]?.turns ?? 0) - 1, again);
  /** 펼친 묶음이 남은 것 가운데 몇 번째인가. 거기에 없으면 0. */
  const rank = sift && one && one !== 'gone' ? sift.turns.findIndex((place) => place >= (sift.turns.includes(one.place) ? one.place : one.index) && place <= one.last) + 1 : 0;
  const besideLeft = (step: 1 | -1): (() => void) | undefined => {
    if (!sift || !left) return undefined;
    if (listed) {
      let i = at + step;
      while (cells[i] && left[i] === 0) i += step;
      return cells[i] && (() => openCell(i));
    }
    if (!one || one === 'gone') return undefined;
    const place = step > 0 ? sift.turns.find((p) => p > one.last) : sift.turns.findLast((p) => p < one.index);
    if (place === undefined) return undefined;
    const i = starts.findLastIndex((n) => n <= place);
    const to = cells[i].turns === 1 ? cells[i].turnId : inCell?.find((r) => r.place === place)?.turnId;
    return () => (to === undefined ? openCell(i) : onTurn(to));
  };

  const beside = (step: 1 | -1): (() => void) | undefined => {
    if (sift) return besideLeft(step);
    if (listed) return cells[at + step] && (() => openCell(at + step));
    const to = one && one !== 'gone' ? (step > 0 ? one.next : one.prev) : null;
    return to === null ? undefined : () => onTurn(to);
  };
  const open = (turn !== null || asks) && only === null;
  // 펼쳐 둔 요청이 그 도구를 쓰지 않았으면 접고 남은 것을 보인다.
  const isOut = sift !== null && open && (asks || (listed ? left![at] === 0 : one != null && one !== 'gone' && rank === 0));
  useEffect(() => { if (isOut) onTurn(null); }, [pick, sift === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = useRef(beside);
  move.current = beside;
  useScreenEffect(() => {
    if (!open) return undefined;
    const key = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.target as HTMLElement).closest?.('input, textarea')) return;
      const go = e.key === 'ArrowLeft' ? move.current(-1) : e.key === 'ArrowRight' ? move.current(1) : undefined;
      if (!go) return;
      e.preventDefault();
      go();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  useBeforePaint(() => { if (main.current) main.current.scrollTop = 0; }, [turn, cell, asks, pick]);
  // 이어 보낸 말의 묶음에서 뒤의 말을 눌렀으면 그 말이 보이는 자리에서 연다.
  const shown = one && one !== 'gone' ? one : null;
  const isLater = shown !== null && shown.turnId === turn && shown.asks.findIndex((a) => a.turnId === turn) > 0;
  useBeforePaint(() => { if (isLater) main.current?.querySelector('[data-opened]')?.scrollIntoView?.({ block: 'center' }); }, [turn, isLater]);

  // 새 차례가 오면 보던 차례는 더는 마지막이 아니다. 그 차례를 열 때 마지막이었는지로 읽는 중인지를 가린다.
  // 대화의 모양이 열어 둔 요청보다 먼저 읽히면 새 차례가 그 요청에 든 것인지 아직 모른다. 읽힐 때까지 앞의 목록을 둔다.
  const count = cells.reduce((n, c) => n + c.turns, 0);
  const arrived = shape && shape !== 'gone' ? shape.tail : NO_TURNS;
  const known = useRef(arrived);
  if (turn === null || shown === null || shown.turns >= count) known.current = arrived;
  const tail = known.current;
  const opening = `${turn}|${cell}|${asks}|${tail.length > 0}`;
  const stay = useRef({ opening: '', last: true, read: false });
  if (stay.current.opening !== opening) stay.current = { opening, last: !asks && !cell && (turn === null || turn === tail.at(-1)), read: false };
  if (!stay.current.read && !cell && shown !== null && shown.turnId === turn) stay.current = { opening, last: shown.next === null, read: true };
  // 마지막 차례가 열어 둔 요청에 들었으면 이미 화면에 있다.
  const isShown = !cell && !asks && shown !== null && shown.turnId === turn && shown.next === null;
  const [midway, setMidway] = useState(false);
  const { fresh, latest } = useFollow({
    talkId: id, turns: tail, whole: isShown || (turn === null && !asks && !cell), reading: !isShown && (!stay.current.last || midway || words.length > 0), show: (to) => { if (!isShown) onTurn(to); },
  });
  const onScroll = ({ currentTarget: el }: UIEvent): void => setMidway(el.scrollTop > EDGE && el.scrollHeight - el.clientHeight - el.scrollTop > EDGE);

  const top = <Top id={id} talk={talk} name={name} small={only !== null} topToday={topToday} back={back} />;
  const page = (inner: ReactElement | null): ReactElement => <section ref={main} className="talks-body" data-open={open || undefined} data-sifted={sift !== null || undefined} data-phase={phase === 'shown' ? undefined : phase} {...(phase === 'shown' ? {} : { inert: '' })} onScroll={onScroll}><NewTurns fresh={fresh} latest={latest} />{inner}</section>;
  if ((shape === 'gone' || (shape && cells.length === 0)) && facts?.cleaned) return page(<Cleaned left={facts.cleaned} back={back} />);
  if (shape === 'gone') return page(<Blank head={t('ui:talks.gone.head')} back={back} />);
  if (shape && cells.length === 0) return page(<Left id={id} facts={facts} again={again} top={top} back={back} />);
  if (shape === null || (absent === 'down' && !shape)) return page(<Blank head={t('ui:now.down.head')} back={back} action={{ label: t('ui:now.down.button'), run: retry }} />);
  if (!shape) return page(<>{top}{!open && talk && <Ends talk={talk} />}<div className="talks-life" /></>);

  const detail = one === undefined ? null
    : one === null ? <Blank head={t('ui:now.down.head')} action={{ label: t('ui:now.down.button'), run: retry }} />
    : one === 'gone' ? <Blank head={t('ui:talks.turn.gone')} />
    : <><TurnWay key={`${one.index} ${sift?.tools.map((x) => x.key).join()}`} id={id} turn={one} talk={talk} words={words} tools={sift?.tools ?? NO_TOOLS} onNext={beside(1)} /><Facts facts={turnFacts(t, one)} /><TurnSplit turn={one} /></>;
  if (only !== null) return page(<>{top}{detail}</>);

  const turns = starts.at(-1)! + cells.at(-1)!.turns - 1;
  const where = !sift || asks ? null : listed ? (left![at] > 0 ? t('ui:talks.sift.title', { tool: sift.name, of: listed.turns, n: left![at] }) : null) : rank > 0 ? t('ui:talks.sift.nth', { tool: sift.name, of: sift.turns.length, n: rank }) : null;
  const light = at < 0 ? null : { kind: 'turn' as const, id: cells[at].turnId };
  return page(
    <>
      {top}
      {!open && !sift && talk && <Ends talk={talk} />}
      <div className="talks-life">
        <Picture kind="talk" upright={upright} data={shape} pick={light} lit={lit} label={t('ui:talks.life')} onOpen={(item) => openCell(cells.findIndex((c) => c.turnId === item.id))}
          note={(item) => <CellNote shape={shape} starts={starts} at={cells.findIndex((c) => c.turnId === item.id)} />} />
      </div>
      {open ? (
        <>
          <div className="talks-nav">
            <h2 className="kit-num">{asks ? t('ui:talks.asks') : listed ? t('ui:talks.turn.many', { at: clockName(listed.at), n: listed.turns, human: listed.human }) : shown === null ? '' : shown.asks.length > 1 ? t('ui:talks.turn.span', { from: shown.index, to: shown.to }) : t('ui:talks.turn.nth', { n: shown.index })}{where && <span className="kit-sub kit-small"> · {where}</span>}</h2>
            <span>
              {!asks && <button type="button" className="kit-btn text" disabled={!beside(-1)} onClick={beside(-1)}>{t('ui:talks.turn.prev')}</button>}
              {!asks && <button type="button" className="kit-btn text" disabled={!beside(1)} onClick={beside(1)}>{t('ui:talks.turn.next')}</button>}
              <button type="button" className="kit-btn text" onClick={() => onTurn(null)}>{t('ui:talks.turn.close')}</button>
            </span>
          </div>
          {asks ? <CellAsks id={id} from={0} to={Infinity} again={again} onPick={(to) => onTurn(to)} /> : listed && where ? <SiftedCell id={id} rows={inCell} again={again} onPick={(to) => onTurn(to)} /> : listed ? <CellAsks id={id} from={listed.at} to={cells[at + 1]?.at ?? Infinity} again={again} onPick={(to) => onTurn(to)} /> : detail}
        </>
      ) : sift ? <SiftedTurns id={id} sift={sift} cells={cells} starts={starts} again={again} openCell={openCell} onAll={dropSift} /> : <Sum cells={cells} starts={starts} turns={turns} compacted={shape.compactions.length} facts={facts ?? null} live={shape.live} openCell={openCell} onAsks={onAsks} />}
    </>,
  );
}

/** 칸마다 첫 차례가 몇 번째인가(1부터). */
function startsOf(cells: readonly TalkCell[]): number[] {
  let n = 1;
  return cells.map((c) => { const start = n; n += c.turns; return start; });
}

/** 펼친 차례가 든 칸. 차례를 아직 못 읽었으면 그 차례로 시작하는 칸을 찾는다. */
function cellOf(starts: readonly number[], cells: readonly TalkCell[], turn: string, one: TalkTurn | Gone | null | undefined): number {
  const first = cells.findIndex((c) => c.turnId === turn);
  if (first >= 0 || !one || one === 'gone' || one.turnId !== turn) return first;
  return starts.findLastIndex((n) => n <= one.place);
}

/** 아직 살아 있는 대화의 머리에 적는 말. 나머지는 작업 중이다. */
const LIVE_WORDS: Partial<Record<Talk['state'], string>> = { waiting: 'ui:today.waiting', stuck: 'ui:now.fail.why' };

function Top({ id, talk, name, small, topToday, back }: { small: boolean } & Pick<TalkBodyProps, 'id' | 'talk' | 'name' | 'topToday' | 'back'>): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const minis = useMinis(small ? [id] : []);
  const waiting = talk?.waiting && talk.waiting.kind !== 'stuck' ? talk.waiting : null;
  const app = useTalkApp(waiting);
  const mini = minis[id];
  const at = topToday?.indexOf(id);
  return (
    <>
      <Back back={back} />
      <header className="talks-top">
        {small && <span className="talks-face">{mini && <Picture kind="talkMini" data={{ id, mini, most: miniWeight(mini), at, until: talk?.at }} label="" />}</span>}
        <div className="talks-who">
          <h1>{talk ? privacy.session(talk.aliasNo, name ?? talk.name ?? talk.tellingAsk ?? t('ui:talks.file.no-ask')) : '\u00a0'}</h1>
          <p className="kit-sub kit-small">{talk ? privacy.project(talk.projectAliasNo, talk.project) : '\u00a0'}</p>
        </div>
        {waiting ? (app.name ? <button type="button" className="kit-btn main" data-primary onClick={app.open}>{t('ui:menubar.open-app', { app: app.name })}</button> : <span className="talks-state" data-call><Icon name="wait" />{t('ui:today.waiting')}</span>)
          : talk?.live ? <span className="talks-state" data-call={talk.state === 'stuck' || undefined}><Icon name="run" />{t(LIVE_WORDS[talk.state] ?? 'ui:talks.running.why')}</span>
          : talk ? <div className="talks-resume"><CopyButton tone="plain" primary text={`claude --resume ${id}`} label={t('ui:now.copy-open')} /><small className="kit-sub">{t(talk.state === 'ended' ? 'ui:now.open-note' : 'ui:mac.resume-note')}</small></div> : null}
      </header>
    </>
  );
}

const Back = ({ back }: { back: PaneLink | undefined }): ReactElement | null => (back ? <button type="button" className="kit-btn text talks-back" onClick={back.run}>‹ {back.label}</button> : null);

function Blank({ head, back, action }: { head: string; back?: PaneLink; action?: PaneLink }): ReactElement {
  return <><Back back={back} /><div className="talks-blank"><h2>{head}</h2>{action && <button type="button" className="kit-btn plain" onClick={action.run}>{action.label}</button>}</div></>;
}

/** 내 마지막 말과 마지막 답. 첫 말은 이름과 같은 글이라 되풀이하지 않는다. 나를 기다리면 답 대신 물음이다. */
function Ends({ talk }: { talk: Talk }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const answer = [talk.answer, talk.rest].filter(Boolean).join(' ');
  return (
    <div className="talks-ends">
      <div><span className="kit-sub kit-small">{t('ui:talks.last-ask')}</span><p>{privacy.input(talk.lastAsk ?? talk.name ?? t('ui:talks.file.no-ask'))}</p></div>
      {talk.waiting ? <Waiting ask={talk.waiting} /> : (
        <div>
          <span className="kit-sub kit-small">{t('ui:talks.last-answer')}</span>
          <p>{answer ? privacy.content(answer) : t(talk.live ? 'ui:talks.running.why' : 'ui:talks.turn.no-answer')}</p>
          {talk.left && talk.left.items.length > 0 && !privacy.masked && <small className="kit-sub">{t('ui:talks.left.todo', { items: talk.left.items.slice(0, 3).join(', ') })}</small>}
        </div>
      )}
    </div>
  );
}

/** 앞 이야기를 저절로 줄였나, 내가 줄였나. 앞뒤를 알면 찬 정도도 적는다. */
function shrinkText(t: T, { trigger, pre_tokens: pre, post_tokens: post }: TalkCompaction, max: number | null): string {
  const head = t(trigger === 'manual' ? 'ui:talks.note.shrunk-mine' : trigger === 'auto' ? 'ui:talks.note.shrunk-auto' : 'ui:talks.note.shrunk');
  return pre === null || post === null || !max ? head : `${head} ${percent(pre, max)} → ${percent(post, max)}`;
}

/** 그림에 올리면 뜨는 것. */
function CellNote({ shape: { cells, compactions }, starts, at }: { shape: TalkShape; starts: readonly number[]; at: number }): ReactElement | null {
  const { t } = useTranslation();
  const c = cells[at];
  if (!c) return null;
  const before = at > 0 ? c.weight - cells[at - 1].weight : 0;
  const shrunk = compactions.filter((s) => s.at >= c.at && s.at < (cells[at + 1]?.at ?? Infinity));
  const lines = [
    `${t('ui:talks.fact.used')} ${usedName(c.weight)}`,
    before === 0 ? null : t(before > 0 ? 'ui:talks.note.more' : 'ui:talks.note.less', { n: usedName(Math.abs(before)) }),
    ...fullLines(t as T, c),
    c.model === null ? null : modelName(c.model),
    c.edits > 0 ? t('ui:talks.note.edits', { n: c.edits }) : null,
    c.failed > 0 ? t('ui:talks.note.stuck', { n: c.failed }) : null,
    ...shrunk.map((s) => shrinkText(t as T, s, c.window_max)),
  ];
  return (
    <>
      <b>{clockName(c.at)} · {c.turns > 1 ? t('ui:talks.turn.count', { n: c.turns }) : t('ui:talks.turn.nth', { n: starts[at] })}</b>
      {lines.filter((l) => l !== null).map((l) => <span key={l} className="talks-note">{l}</span>)}
    </>
  );
}

function Sum({ cells, starts, turns, compacted, facts, live, openCell, onAsks }: {
  cells: readonly TalkCell[]; starts: readonly number[]; turns: number; compacted: number; facts: SessionSummaryFacts | null; live: boolean; openCell: (i: number) => void; onAsks: () => void;
}): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const [inside, setInside] = useState(false);
  const made = usePanelsStore((s) => onPanels(s, 'talk').some((p) => p.id === MADE_PANEL));
  const seen = usePanelsBeside('talk') && made;
  const showMade = (): void => { if (!made) togglePanel('talk', MADE_PANEL); unfoldPanels(true); };
  const used = cells.reduce((sum, c) => sum + c.weight, 0);
  const last = cells.findLast((c) => c.peak !== null && c.window_max !== null);
  const stuck = cells.flatMap((c, i) => (c.failed > 0 ? [i] : []));
  const errors = cells.reduce((sum, c) => sum + c.failed, 0);
  const first = stuck[0];
  const where = first === undefined ? '' : cells[first].turns > 1 ? clockName(cells[first].at) : t('ui:talks.nth', { n: starts[first] });
  const times = (n: number): string => t('ui:today.asks-count', { n: n.toLocaleString() });
  const tokens = facts?.tokens ?? null;
  const list: (Fact | null)[] = [
    { value: usedName(used), label: timesOf(t, used, facts?.usualWeight ?? null), ...(tokens && { run: () => setInside(!inside), open: inside }) },
    { value: turns.toLocaleString(), label: t('ui:talks.fact.turns'), run: onAsks },
    last ? { value: percent(last.peak!, last.window_max!), label: contextName(t, basisOf(last.window_max, last.window_why)) } : null,
    compacted > 0 ? { value: times(compacted), label: t('ui:talks.fact.compacted') } : null,
    facts?.model ? { value: modelName(facts.model), label: t('ui:talks.fact.model') } : null,
    { value: spanText(cells[0].at, facts?.lastAt ?? cells.at(-1)!.at, Date.now(), live ? t('ui:picture.now') : null), label: t('ui:talks.fact.span') },
    first === undefined ? null : { value: times(errors), label: t(errors > 1 ? 'ui:talks.fact.stuck-first' : 'ui:talks.fact.stuck', { at: where }), stuck: true, run: () => openCell(first) },
    facts?.editedFiles ? { value: facts.editedFiles.toLocaleString(), label: t('ui:talks.fact.files'), ...(!seen && { run: showMade }) } : null,
  ];
  return (
    <>
      <Facts facts={list} />
      {inside && tokens && (
        <div className="talks-inside kit-card kit-num">
          <dl>{KINDS.map(([kind, key]) => <div key={kind}><dt>{t(key)}</dt><dd>{t('ui:today.tokens', { n: usedName(tokens[kind]) })}</dd></div>)}</dl>
          <p className="kit-sub kit-small">{t('ui:today.how')}</p>
          <button type="button" className="kit-btn text" onClick={() => openCell(cells.reduce((best, c, i) => (c.weight > cells[best].weight ? i : best), 0))}>{t('ui:talks.most')}</button>
        </div>
      )}
    </>
  );
}

const sameDay = (a: number | undefined, b: number): boolean => a !== undefined && new Date(a).toDateString() === new Date(b).toDateString();

/** 그 칸에서 내가 한 말. 날이 바뀌는 줄에는 날도 적는다. 고르면 그 차례가 열린다. */
function CellAsks({ id, from, to, again, onPick }: { id: string; from: number; to: number; again: string; onPick: (turn: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const asks = useRead(viewKey('talk-asks', id), readAsks(id), again);
  if (!asks) return null;
  const own = asks.rows.filter((a) => a.turnId !== null && a.at >= from && a.at < to).reverse();
  if (own.length === 0) return <p className="talks-why kit-sub">{t('ui:talks.turn.auto')}</p>;
  return <div className="talks-asks">{own.map((a, i) => <button key={a.id} type="button" {...copyTarget({ id: a.turnId }, privacy.masked)} onClick={() => onPick(a.turnId!)}><small className="kit-sub kit-num">{sameDay(own[i - 1]?.at, a.at) ? clockName(a.at) : momentName(a.at)}</small><span>{privacy.input(a.text)}</span></button>)}</div>;
}

/** 도구의 이름과 횟수를 이만큼까지 적는다. 나머지는 도구 패널에 있다. */
const TOOLS = 4;

/** 내 요청이 기록에 없는 대화에 남은 것. 아무것도 없을 때에만 없다고 한다. */
function Left({ id, facts, again, top, back }: { id: string; facts: SessionSummaryFacts | null | undefined; again: string; top: ReactElement; back: PaneLink | undefined }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const read = useRead(viewKey('talk-tools', id), readTools(id), again);
  if (facts === undefined || read === undefined) return top;
  const tools = [...(read?.tools ?? [])].sort((a, b) => b.calls - a.calls);
  if (!facts?.usageWeight && tools.length === 0) return <Blank head={t(facts && read ? 'ui:talks.gone.head' : 'ui:now.down.head')} back={back} />;
  return (
    <>
      {top}
      <Facts facts={[
        facts?.usageWeight ? { value: usedName(facts.usageWeight), label: t('ui:talks.fact.used') } : null,
        ...tools.slice(0, TOOLS).map(({ kind, name, calls }) => ({ value: t('ui:today.asks-count', { n: calls.toLocaleString() }), label: name ?? t(`ui:talks.step.${kind}`) })),
        facts?.model ? { value: modelName(facts.model), label: t('ui:talks.fact.model') } : null,
        facts?.startedAt && facts.lastAt ? { value: spanText(facts.startedAt, facts.lastAt, Date.now(), null), label: t('ui:talks.fact.span') } : null,
      ]} />
    </>
  );
}

function Cleaned({ left, back }: { left: SessionCleaned; back: PaneLink | undefined }): ReactElement {
  const { t: translate } = useTranslation();
  const t = translate as T;
  const privacy = usePrivacyAlias();
  return (
    <>
      <Back back={back} />
      <header className="talks-top"><div className="talks-who"><h1>{t('ui:talks.cleaned')}</h1><p className="kit-sub kit-small">{left.projectName === null ? '' : privacy.project(left.projectAliasNo, left.projectName)}</p></div></header>
      <Facts facts={[
        { value: usedName(left.usageWeight), label: t('ui:talks.fact.used') },
        { value: left.calls.toLocaleString(), label: t('ui:talks.fact.calls') },
        left.model === null ? null : { value: modelName(left.model), label: t('ui:talks.fact.model') },
        { value: spanText(left.firstAt, left.lastAt, Date.now(), null), label: t('ui:talks.fact.span') },
      ]} />
    </>
  );
}
