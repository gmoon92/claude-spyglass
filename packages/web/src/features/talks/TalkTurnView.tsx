/**
 * features/talks/TalkTurnView.tsx — 차례 하나: 내 말에서 떠나 한 일을 지나 답에 닿는 길, 그 차례의 값
 *
 * 한 일을 누르면 넣은 것과 받은 것이 그 밑에 펴진다. 답이 없으면 없는 까닭을 아는 데까지만 적는다. 가리기가 켜지면 말, 파일, 명령, 오류를 모두 가리고 펴기와 복사도 없다.
 * 호출 흐름: TalkBody → <TurnWay/> · turnFacts(…) · <TurnSplit/>.
 */
import { Fragment, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainResponse, Talk, TalkStepPart, TalkTurn, TalkTurnStep } from '@spyglass/types';
import { againPath } from '../../app/browse-route';
import { useLeave } from '../../app/window/use-return';
import { momentName, usedName } from '../../components/picture/words';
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
const FILES = new Set<TalkTurnStep['kind']>(['read', 'edit', 'write']);
/** 이만큼 나눠 일했으면 왜 많이 썼는지 말할 거리가 된다. */
const SPLIT = 3;

const nameOf = (privacy: PrivacyAlias, { kind, name }: TalkTurnStep): string => (FILES.has(kind) ? privacy.path(name) : privacy.content(name));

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

function Step({ id, step, first }: { id: string; step: TalkTurnStep; /** 이 오류가 처음 난 줄인가. */ first: boolean }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const [asked, setAsked] = useState(false);
  const open = asked && !privacy.masked;
  const line = (
    <>
      <b>{t(`ui:talks.step.${step.kind}`)}</b><span>{nameOf(privacy, step)}</span>
      {step.error !== null && <em>{t('ui:talks.turn.stuck')}</em>}
      {step.ms !== null && <small className="kit-num">{tookText(step.ms)}</small>}
    </>
  );
  return (
    <div className="step" data-stuck={step.error !== null || undefined}>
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

export function TurnWay({ id, turn, talk, words }: { id: string; turn: TalkTurn; talk: Talk | null; words: readonly string[] }): ReactElement {
  const { t } = useTranslation();
  const privacy = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const steps = all ? turn.steps : turn.steps.slice(0, STEPS);
  const hidden = turn.steps.length - steps.length;
  const last = turn.next === null;
  const { midway } = turn;
  // 도중의 말은 한 자리에 선다. 그 뒤의 일이 접혀 있으면 펼 때 나온다.
  const after = midway === null ? -1 : steps.findIndex((s) => s.at > midway.at);
  const said = midway && <div className="step"><p className="say"><Lit text={privacy.content(midway.text)} words={words} /></p></div>;
  return (
    <div className="talks-way">
      <div className="ask" {...copyTarget({ id: turn.turnId }, privacy.masked)}>
        {turn.ask === null
          ? <p className="kit-sub">{t(turn.origin === 'auto' ? 'ui:talks.turn.auto' : 'ui:talks.file.no-ask')}</p>
          : <><Ask text={privacy.input(turn.ask)} words={words} short={turn.turns === 1} />{!privacy.masked && <CopyButton text={turn.ask} label={t('ui:talks.turn.copy-ask')} />}</>}
      </div>
      {steps.map((s, i) => <Fragment key={s.id}>{i === after && said}<Step id={id} step={s} first={isFirst(steps, s)} /></Fragment>)}
      {hidden > 0 && <div className="step"><button type="button" className="kit-btn text" onClick={() => setAll(true)}>{t('ui:talks.turn.rest', { n: hidden + turn.more })}</button></div>}
      {hidden === 0 && turn.more > 0 && <div className="step"><p className="kit-sub">{t('ui:talks.turn.cut', { n: turn.more, count: turn.more })}</p></div>}
      {hidden === 0 && after < 0 && said}
      {last && talk?.waiting ? <div className="asks"><Waiting ask={talk.waiting} /></div>
        : turn.answer !== null ? (
          <div className="answer"><p className="say"><Lit text={privacy.content(turn.answer)} words={words} /></p>{!privacy.masked && <CopyButton text={turn.answer} label={t('ui:talks.turn.copy-answer')} />}</div>
        ) : <div className="none kit-sub">{t(last && talk?.live && talk.state !== 'waiting' ? 'ui:talks.running.why' : turn.steps.length > 0 && midway === null ? 'ui:talks.turn.worked' : 'ui:talks.turn.no-answer')}</div>}
    </div>
  );
}

export const turnFacts = (t: T, turn: TalkTurn): (Fact | null)[] => [
  { value: usedName(turn.weight), label: t('ui:talks.fact.used') },
  turn.model === null ? null : { value: modelName(turn.model), label: t('ui:talks.fact.model') },
  { value: momentName(turn.at), label: t('ui:talks.fact.sent') },
  turn.ms === null ? null : { value: tookText(turn.ms), label: t('ui:talks.fact.took') },
  turn.peak === null || !turn.window_max ? null : { value: percent(turn.peak, turn.window_max), label: t('ui:talks.fact.full') },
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
