/**
 * features/talks/TalkTurnView.tsx — 요청 하나: 내 말에서 떠나 한 일을 지나 답에 닿는 길, 그 요청의 값
 *
 * 한 일을 누르면 넣은 것과 받은 것이 그 밑에 펴진다. 일하는 사이에 온 알림은 그 자리에 한 줄로, 이어 보낸 내 말은 세로선으로 묶어 세우고 답은 마지막 말 아래에 한 번만 선다. 가리기가 켜지면 말, 파일, 명령, 오류를 모두 가리고 펴기와 복사도 없다.
 * 호출 흐름: TalkBody → <TurnWay/> · turnFacts(…) · <TurnSplit/>.
 */
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainResponse, Talk, TalkStepPart, TalkTool, TalkTurn, TalkTurnStep, TurnAsk } from '@spyglass/types';
import { againPath } from '../../app/browse-route';
import { useLeave } from '../../app/window/use-return';
import { isDoneWith } from '../../components/panels/talk-sift';
import { basisOf, contextName } from '../../components/picture/context-words';
import { clockName, momentName, usedName } from '../../components/picture/words';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyAlias, type PrivacyAlias } from '../../lib/privacy-alias';
import { useLiveRead } from '../../lib/use-live-read';
import { wallWords } from '../../lib/wall-words';
import { useSSEStore } from '../../stores/sse-store';
import { viewKey } from '../../stores/view-store';
import { CopyButton, Lit, Waiting, type Fact } from './talk-parts';
import { readStep } from './talks-api';
import { modelName, percent, tookText, type T } from './talks-words';
import { useRead } from './use-talks';

/** 먼저 보이는 한 일의 수. */
const STEPS = 12;
/** 펴서 보이는 알림의 수. */
const NOTICES = 5;
const FILES = new Set<TalkTurnStep['kind']>(['read', 'edit', 'write']);
/** 이만큼 나눠 일했으면 왜 많이 썼는지 말할 거리가 된다. */
const SPLIT = 3;

export const stepName = (privacy: PrivacyAlias, { kind, name }: Pick<TalkTurnStep, 'kind' | 'name'>): string => (FILES.has(kind) ? privacy.path(name) : privacy.content(name));

/** 문서에 넣을 글이라 `이름` 꼴의 표가 들어 있다. 화면에서만 코드로 그린다. */
const codeWords = (text: string): ReactNode[] => text.split(/`([^`\n]+)`/).map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part));

/** 오류의 풀이와 할 일. 모르는 오류면 원문만 두고, 다른 대화에서도 난 것이면 그리로 가는 길을 준다. */
function Wall({ wall, error }: { wall: NonNullable<TalkTurnStep['wall']>; error: string }): ReactElement | null {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const { name, means, todo } = wallWords(t, wall.explain, null);
  if (means === null && wall.again === null) return null;
  return (
    <div className="talks-wall">
      {means !== null && <p><b>{name}</b> {means}</p>}
      {todo !== null && <p className="kit-sub">{codeWords(todo)}</p>}
      {means !== null && !privacy.masked && <CopyButton text={`${t('ui:talks.wall.ask')}\n\n${error}`} label={t('ui:talks.wall.copy')} />}
      {wall.again !== null && <Repeated id={wall.again} />}
    </div>
  );
}

function Repeated({ id }: { id: string }): ReactElement | null {
  const { t } = useTranslation();
  const leave = useLeave();
  const { value } = useLiveRead<AgainResponse>('/api/again', undefined, useSSEStore((s) => s.againMoves));
  const row = value?.rows.find((r) => r.id === id);
  if (!row || row.talks < 2) return null;
  return <button type="button" className="kit-btn text kit-num" onClick={() => leave(againPath(id))}>{t('ui:talks.wall.again', { n: row.talks })}</button>;
}

/** 같은 오류가 여러 번이면 풀이는 처음에만 적는다. */
const isFirst = (steps: readonly TalkTurnStep[], { id, wall }: TalkTurnStep): boolean =>
  steps.find((s) => s.wall && s.wall.explain === wall?.explain && s.wall.again === wall.again)?.id === id;

/** 넣은 것과 받은 것의 원문. 칸이 하나뿐이면 칸의 이름은 적지 않는다. */
function StepBody({ id, step }: { id: string; step: TalkTurnStep }): ReactElement | null {
  const { t } = useTranslation();
  const body = useRead(viewKey('talk-step', id, step.id), readStep(id, step.id, step.at));
  if (body === undefined) return null;
  if (body === null) return <p className="kit-sub">{t('ui:now.down.head')}</p>;
  if (body === 'gone' || (body.given.length === 0 && body.got.length === 0)) return <p className="kit-sub">{t('ui:talks.step-body.gone')}</p>;
  const side = (label: string, parts: TalkStepPart[]): ReactElement | null => (parts.length === 0 ? null : (
    <section>
      <b>{label}</b>
      {parts.map(({ name, text, more }) => (
        <div key={name ?? ''}>
          {parts.length > 1 && <small className="kit-sub">{name}</small>}
          <code tabIndex={0}>{text}</code>
          {more > 0 && <small className="kit-sub kit-num">{t('ui:talks.step-body.cut', { n: more.toLocaleString(), count: more })}</small>}
        </div>
      ))}
    </section>
  ));
  return <div className="talks-step-body">{side(t('ui:talks.step-body.given'), body.given)}{side(t('ui:talks.step-body.got'), body.got)}</div>;
}

function Step({ id, step, first, fits }: { id: string; step: TalkTurnStep; /** 이 오류가 처음 난 줄인가. */ first: boolean; /** 거르려고 고른 도구인가. */ fits: boolean }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const [asked, setAsked] = useState(false);
  const open = asked && !privacy.masked;
  const line = (
    <>
      <b>{t(`ui:talks.step.${step.kind}`)}</b><span>{stepName(privacy, step)}</span>
      {step.error !== null && <em>{t('ui:talks.turn.stuck')}</em>}
      {step.ms !== null && <small className="kit-num">{tookText(step.ms)}</small>}
    </>
  );
  return (
    <div className="step" data-stuck={step.error !== null || undefined} data-fits={fits || undefined}>
      {privacy.masked ? <p className="talks-did">{line}</p> : <button type="button" className="talks-did" aria-expanded={open} onClick={() => setAsked(!open)}>{line}</button>}
      {open ? <StepBody id={id} step={step} /> : step.error && <code>{privacy.content(step.error)}</code>}
      {step.error && step.wall && first && <Wall wall={step.wall} error={step.error} />}
    </div>
  );
}

/** 내 요청. 짧은 대화에서는 세 줄까지만 보이고 누르면 편다. 찾은 말이 접힌 줄에 있을 수 있어 찾는 중에는 접지 않는다. */
function Ask({ text, words, short }: { text: string; words: readonly string[]; short: boolean }): ReactElement {
  const { t } = useTranslation();
  const line = useRef<HTMLParagraphElement>(null);
  const [asked, setAsked] = useState(false);
  const all = asked || !short || words.length > 0;
  const [cut, setCut] = useState(false);
  useBeforePaint(() => { if (line.current) setCut(line.current.scrollHeight > line.current.clientHeight); }, [text, all]);
  return (
    <>
      <p ref={line} className="say" data-short={!all || undefined} onClick={all ? undefined : () => setAsked(true)}><Lit text={text} words={words} /></p>
      {!all && cut && <button type="button" className="kit-btn text" onClick={() => setAsked(true)}>{t('ui:talks.turn.whole-ask')}</button>}
    </>
  );
}

/** 묶음을 내 말마다 나눈 것. 첫 말보다 앞의 일은 저절로 시작된 것이라 ask 가 없다. */
interface Part { ask: TurnAsk | null; steps: TalkTurnStep[]; notices: TalkTurn['notices']; midway: TalkTurn['midway'] }

function partsOf({ at, asks, steps, notices, midway }: TalkTurn): Part[] {
  const starts: Array<{ at: number; ask: TurnAsk | null }> = asks.map((ask) => ({ at: ask.at, ask }));
  if (asks.length === 0 || (asks[0].at > at && steps.some((s) => s.at < asks[0].at))) starts.unshift({ at, ask: null });
  return starts.map(({ ask, at: from }, i) => {
    const to = starts[i + 1]?.at ?? Infinity;
    const own = (x: { at: number }): boolean => (i === 0 || x.at >= from) && x.at < to;
    return { ask, steps: steps.filter(own), notices: notices.filter(own), midway: midway && own(midway) ? midway : null };
  });
}

/** 일하는 사이에 온 자동 알림 한 줄. 이어서 온 것은 한 줄로 묶고, 누르면 온 때와 첫 줄이 펴진다. */
function Notices({ rows }: { rows: TalkTurn['notices'] }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const [asked, setAsked] = useState(false);
  const open = asked && !privacy.masked;
  const name = t('ui:talks.turn.notices', { n: rows.length, count: rows.length });
  const more = rows.length - NOTICES;
  return (
    <div className="notices kit-sub kit-small kit-num">
      {privacy.masked ? <p>{name}</p> : <button type="button" aria-expanded={open} onClick={() => setAsked(!asked)}>{name}</button>}
      {open && rows.slice(0, NOTICES).map((n, i) => <p key={i}>{clockName(n.at)} {n.text}</p>)}
      {open && more > 0 && <p>{t('ui:talks.turn.cut', { n: more, count: more })}</p>}
    </div>
  );
}

/** 내 말 하나와 그 뒤의 일. 도중의 말은 한 자리에 선다. 그 뒤의 일이 접혀 있으면 펼 때 나온다. */
function PartWay({ id, part, turn, words, tools, tied, below }: { id: string; part: Part; turn: TalkTurn; words: readonly string[]; tools: readonly TalkTool[]; /** 뒤에 이어 보낸 말이 있나. */ tied: boolean; /** 답으로 가기. 답이 여기 없을 때만 있다. */ below?: () => void }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const { ask, midway } = part;
  const fits = (step: TalkTurnStep): boolean => isDoneWith(tools, step);
  // 거르려고 고른 도구가 접힌 데에만 있으면 펴 둔다. 접어 두면 쓰지 않은 요청처럼 보인다.
  const [all, setAll] = useState(() => part.steps.findIndex(fits) >= STEPS);
  const steps = all ? part.steps : part.steps.slice(0, STEPS);
  const hidden = part.steps.length - steps.length;
  const rest = hidden + (tied ? 0 : turn.more);
  const many = turn.asks.length > 1;
  const rows: Array<{ at: number; row: ReactElement }> = steps.map((s) => ({ at: s.at, row: <Step key={s.id} id={id} step={s} first={isFirst(turn.steps, s)} fits={fits(s)} /> }));
  const put = (at: number, row: ReactElement): void => { const to = rows.findIndex((r) => r.at > at); rows.splice(to < 0 ? rows.length : to, 0, { at, row }); };
  const late: ReactElement[] = [];
  const edge = hidden > 0 ? part.steps[steps.length].at : Infinity;
  for (const group of together(part.notices, part.steps)) {
    const row = <Notices key={`notice-${group[0].at}`} rows={group} />;
    if (group[0].at < edge) put(group[0].at, row); else late.push(row);
  }
  if (midway && midway.at < edge) put(midway.at, <div key="midway" className="step"><p className="say"><Lit text={privacy.content(midway.text)} words={words} /></p></div>);
  return (
    <div className="talks-part" data-tied={tied || undefined}>
      <div className="ask" data-opened={ask?.turnId === turn.turnId || undefined} {...copyTarget({ id: ask?.turnId ?? turn.turnId }, privacy.masked)}>
        {many && ask && <small className="kit-sub kit-num">{clockName(ask.at)}</small>}
        {ask === null || ask.text === null
          ? <p className="kit-sub">{t(ask === null ? 'ui:talks.turn.auto' : 'ui:talks.file.no-ask')}</p>
          : <Ask text={privacy.input(ask.text)} words={words} short={turn.turns === 1} />}
        {below && <button type="button" className="below kit-sub kit-small" onClick={below}>{t('ui:talks.turn.answer-below')}</button>}
        {ask?.text && !privacy.masked && <CopyButton text={ask.text} label={t('ui:talks.turn.copy-ask')} />}
      </div>
      {rows.map(({ row }) => row)}
      {hidden > 0 && <div className="step"><button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:talks.turn.rest', { n: rest })}</button></div>}
      {late}
      {hidden === 0 && !tied && turn.more > 0 && <div className="step"><p className="kit-sub">{t('ui:talks.turn.cut', { n: turn.more, count: turn.more })}</p></div>}
    </div>
  );
}

/** 사이에 한 일이 없는 알림끼리 묶는다. */
function together(notices: TalkTurn['notices'], steps: readonly TalkTurnStep[]): TalkTurn['notices'][] {
  const groups: TalkTurn['notices'][] = [];
  for (const n of notices) {
    const last = groups.at(-1)?.at(-1);
    if (last && !steps.some((s) => s.at >= last.at && s.at < n.at)) groups.at(-1)!.push(n);
    else groups.push([n]);
  }
  return groups;
}

/** 답이 올 자리. 답이 없으면 왜 없는지를 기록이 말하는 데까지만 적는다. */
function NoAnswer({ turn, working, onNext }: { turn: TalkTurn; working: boolean; onNext: (() => void) | undefined }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  if (turn.end === 'failed') return <div className="none" data-stuck><b>{t('ui:talks.turn.failed')}</b>{turn.error !== null && <code>{privacy.content(turn.error)}</code>}</div>;
  if (turn.end === 'next') return <div className="none kit-sub"><span>{t('ui:talks.turn.asked-next')}</span>{onNext && <button type="button" className="kit-btn text" onClick={onNext}>{t('ui:talks.turn.next')}</button>}</div>;
  if (turn.end === null && working) return <div className="none" data-working><b>{t('ui:talks.running.why')}</b></div>;
  const isWorkOnly = turn.end === 'done' && turn.steps.length > 0 && turn.midway === null;
  return <div className="none kit-sub">{t(turn.end === 'stopped' ? 'ui:talks.turn.stopped' : isWorkOnly ? 'ui:talks.turn.worked' : 'ui:talks.turn.no-answer')}</div>;
}

export function TurnWay({ id, turn, talk, words, tools, onNext }: { id: string; turn: TalkTurn; talk: Talk | null; words: readonly string[]; /** 거르려고 고른 도구. */ tools: readonly TalkTool[]; onNext: (() => void) | undefined }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const end = useRef<HTMLDivElement>(null);
  const last = turn.next === null;
  const parts = partsOf(turn);
  // 답이 오기 전에도 답이 설 자리는 마지막 말 아래다. 답이 온 뒤에 줄이 늘어 밀리지 않게 먼저 적는다.
  const isBelow = turn.answer !== null || turn.end === null;
  const toEnd = (): void => end.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  return (
    <div className="talks-way">
      {parts.map((part, i) => {
        const tied = part.ask !== null && i < parts.length - 1;
        return <PartWay key={part.ask?.turnId ?? 'auto'} id={id} part={part} turn={turn} words={words} tools={tools} tied={tied} below={tied && isBelow ? toEnd : undefined} />;
      })}
      <div ref={end} className="talks-end">
        {last && talk?.waiting ? <div className="asks"><Waiting ask={talk.waiting} /></div>
          : turn.answer !== null ? (
            <div className="answer"><p className="say"><Lit text={privacy.content(turn.answer)} words={words} /></p>{!privacy.masked && <CopyButton text={turn.answer} label={t('ui:talks.turn.copy-answer')} />}</div>
          ) : <NoAnswer turn={turn} working={last && talk?.live === true && talk.state !== 'waiting'} onNext={onNext} />}
      </div>
    </div>
  );
}

export const turnFacts = (t: T, turn: TalkTurn): (Fact | null)[] => [
  { value: usedName(turn.weight), label: turn.asks.length > 1 ? t('ui:talks.fact.used-together', { n: turn.asks.length }) : t('ui:talks.fact.used') },
  turn.model === null ? null : { value: modelName(turn.model), label: t('ui:talks.fact.model') },
  { value: momentName(turn.asks[0]?.at ?? turn.at), label: t('ui:talks.fact.sent') },
  turn.ms === null ? null : { value: tookText(turn.ms), label: t('ui:talks.fact.took') },
  turn.peak === null || !turn.window_max ? null : { value: percent(turn.peak, turn.window_max), label: contextName(t, basisOf(turn.window_max, turn.window_why)) },
];

/** 쓴 양의 까닭: 한 부탁에 Claude 를 몇 번 불렀고 무엇을 했나. */
export function TurnSplit({ turn }: { turn: TalkTurn }): ReactElement | null {
  const { t } = useTranslation();
  if (turn.calls < SPLIT || turn.steps.length === 0) return null;
  const count = new Map<string, number>();
  for (const { kind } of turn.steps) count.set(kind, (count.get(kind) ?? 0) + 1);
  const kinds = [...count].sort((a, b) => b[1] - a[1]).map(([kind, n]) => `${t(`ui:talks.step.${kind}`)} ${n}`).join(', ');
  return <p className="talks-why kit-sub kit-small kit-num">{t('ui:talks.turn.split', { n: turn.calls, kinds })}</p>;
}
