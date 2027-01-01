/**
 * features/now/now-words.tsx — 기록의 종류와 까닭을 화면의 말로 바꾼다
 *
 * 기록이 말하지 않는 것은 쓰지 않는다. 허락은 「물었다」까지만 안다. 까닭을 모르는 실패는 마지막 오류 한 줄만 보인다.
 * 가리기가 켜지면 이름·부탁·명령·오류·폴더를 모두 가리고, 폴더가 든 문장은 폴더 없는 문장으로 바꾼다.
 *
 * 호출 흐름: NowScreen → nowWords(…) → waiting(줄) · folded(줄) → PaneScreen 의 items · detail.
 */
import type { NowAwayKind, NowLeft, NowWaiting } from '@spyglass/types';
import type { PaneDetail, PaneLink } from '../../components/pane/PaneScreen';
import { PaneChoices, PaneCode, PaneSay } from '../../components/pane/PaneMiddle';
import { whenName } from '../../components/picture/words';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import type { FoldRow } from './now-rows';
import { stuckHead } from './stuck-head';

export interface NowActions {
  /** 그 부탁을 펼친 기록으로 간다. */
  read: (sessionId: string, turnId: string | null) => void;
  putAway: (row: { kind: NowAwayKind; key: string; at: number }) => void;
  /** note 는 복사한 뒤 할 일 자리에 나오는 말이다. */
  copy: (key: string, text: string, note: string) => void;
  fill: (key: string, value: string) => void;
}
export interface NowWordsInput {
  t: (key: string, vars?: Record<string, unknown>) => string;
  lang: string;
  privacy: PrivacyAlias;
  now: number;
  /** 사람이 채운 빈칸, 줄의 열쇠마다. */
  filled: Readonly<Record<string, string>>;
  /** 복사한 줄. just 면 방금이라 단추를 잠시 쉰다. */
  copied: { key: string; note: string; just: boolean } | null;
  act: NowActions;
}
interface Words { why: string; detail: PaneDetail }

const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
/** 마지막 부탁은 글 전체라 문장에 넣을 만큼만 쓴다. */
const ASK_MAX = 60;
/** 이어서 시킬 말에 적는 할 일의 수. 더 길면 읽기 어렵고, 나머지는 그 대화가 안다. */
const LEFT_MAX = 3;

const shorten = (text: string): string => {
  const line = text.trim().split(/\s*\n/)[0];
  return line.length > ASK_MAX ? `${line.slice(0, ASK_MAX).trimEnd()}…` : line;
};

/** 남은 할 일을 말하는 까닭과 첫 문장. 날짜를 기다리는 일은 멈춘 것이 아니다. 대화 화면도 같은 말을 쓴다. */
export function leftSays(t: NowWordsInput['t'], lang: string, { until }: Pick<NowLeft, 'until'>): { why: string; head: string } {
  if (until === null) return { why: t('ui:now.left.why'), head: t('ui:now.left.head') };
  return { why: t('ui:now.until.why'), head: t('ui:now.until.head', { day: new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric' }).format(until) }) };
}

export function nowWords({ t, lang, privacy, now, filled, copied, act }: NowWordsInput): { waiting: (w: NowWaiting) => Words; folded: (f: FoldRow) => Words } {
  const { masked } = privacy;
  const ago = (at: number): string => whenName(at, now, lang);
  const history = (x: { sessionId: string; turnId: string | null }): PaneLink => ({ label: t('ui:now.read'), run: () => act.read(x.sessionId, x.turnId) });
  const away = (x: { kind: NowAwayKind; key: string; at: number }): PaneLink => ({ label: t('ui:now.away'), run: () => act.putAway(x) });
  const copying = (key: string, label: string, text: string, note: string): Pick<PaneDetail, 'action'> =>
    ({ action: copied?.key === key && copied.just ? { label: t('ui:now.copied'), run: () => undefined, disabled: true } : { label, run: () => act.copy(key, text, note) } });
  /** 복사한 뒤에는 할 일이 「붙여 넣기」로 바뀐다. */
  const todoOf = (key: string, todo?: string): string | undefined => (copied?.key === key ? copied.note : todo);

  const asking = (w: NowWaiting): Words => {
    const pick = w.kind === 'question';
    const folder = masked ? null : w.folder ?? w.project;
    const ask = w.ask && !masked ? shorten(w.ask) : null;
    const rest = w.questions.slice(1).map((q) => q.text);
    const text = w.text && (masked ? privacy.content(w.text) : w.text);
    const choices = w.questions[0]?.choices ?? [];
    return {
      why: t(pick ? 'ui:now.pick.why' : 'ui:now.ask.why'),
      detail: {
        // 물음은 물은 글이 가장 좋은 첫 문장이다.
        head: pick ? (masked || !w.text ? t('ui:now.pick.head') : w.text)
          : t(w.tool === 'Bash' ? 'ui:now.ask.head-command' : w.tool && FILE_TOOLS.has(w.tool) ? 'ui:now.ask.head-file' : 'ui:now.ask.head-other'),
        todo: pick ? (folder ? t('ui:now.pick.todo', { folder }) : t('ui:now.pick.todo-hidden')) : folder ? t('ui:now.ask.todo', { folder }) : t('ui:now.ask.todo-hidden'),
        middle: pick ? (choices.length > 0 ? <PaneChoices items={masked ? [privacy.content(choices[0])] : choices} /> : null) : text ? <PaneCode text={text} /> : null,
        action: history(w),
        more: {
          lead: pick ? (ask ? t('ui:now.pick.lead-ask', { ask, ago: ago(w.at) }) : t('ui:now.pick.lead', { ago: ago(w.at) }))
            : ask ? t('ui:now.ask.lead-ask', { ask, ago: ago(w.at) }) : t('ui:now.ask.lead', { ago: ago(w.at) }),
          code: rest.length > 0 && !masked ? rest.join('\n') : undefined,
          links: [away(w)],
        },
      },
    };
  };

  const missing = (w: NowWaiting, word: string): Words => {
    const before = t('ui:now.missing.say', { word }), after = t('ui:now.missing.say-after');
    const value = filled[w.key] ?? '';
    return {
      why: t('ui:now.missing.why'),
      detail: {
        head: t(stuckHead(w)),
        todo: todoOf(w.key, t('ui:now.missing.todo')),
        middle: <PaneSay text={before} blank={{ value, placeholder: t('ui:now.missing.blank'), onChange: (v) => act.fill(w.key, v) }} after={after} />,
        ...copying(w.key, t('ui:now.copy-say'), before + value.trim() + after, t('ui:now.paste')),
        more: { lead: w.stopped ? t('ui:now.missing.lead', { n: w.count, ago: ago(w.at) }) : t('ui:now.fail.lead', { n: w.count }), code: w.text ?? undefined, links: [history(w), away(w)] },
      },
    };
  };

  const failing = (w: NowWaiting): Words => {
    // 같은 명령인지는 해 본 일이 하나뿐일 때만 안다.
    const same = w.tool === 'Bash' && w.tries.length === 1;
    return {
      why: t('ui:now.fail.why'),
      detail: {
        head: t(stuckHead(w)),
        todo: t('ui:now.fail.todo'),
        middle: w.text ? <PaneCode text={masked ? privacy.content(w.text) : w.text} /> : null,
        action: history(w),
        more: { lead: t(same ? 'ui:now.fail.lead-same' : 'ui:now.fail.lead', { n: w.count }), code: masked ? undefined : w.tries.at(-1), links: [away(w)] },
      },
    };
  };

  const open = (key: string, sessionId: string): Pick<PaneDetail, 'action' | 'note'> => ({
    ...copying(key, t('ui:now.copy-open'), `claude --resume ${sessionId}`, t('ui:now.open-note')),
    note: copied?.key === key ? undefined : t('ui:now.open-note'),
  });

  const left = (l: NowLeft): Words => {
    const read = history({ sessionId: l.sessionId, turnId: null });
    if (l.kind === 'question') {
      return {
        why: t('ui:now.unanswered.why'),
        detail: {
          head: t('ui:now.unanswered.head'),
          todo: t('ui:now.unanswered.todo'),
          middle: l.items[0] ? <PaneCode text={masked ? privacy.content(l.items[0]) : l.items[0]} /> : null,
          action: read,
          more: { lead: t('ui:now.ask.lead', { ago: ago(l.at) }), links: [away(l)] },
        },
      };
    }
    const { why, head } = leftSays(t, lang, l);
    if (l.until !== null) {
      const lead = t('ui:now.until.lead', { total: l.total, left: l.left });
      return { why, detail: { head, action: read, more: { lead, code: masked ? undefined : l.items.join('\n'), links: [away(l)] } } };
    }
    const items = l.items.slice(0, LEFT_MAX).join(', ');
    const say = t('ui:now.left.say', { items });
    const lead = t('ui:now.left.lead', { total: l.total, left: l.left, ago: ago(l.at) });
    return {
      why,
      detail: masked || !items ? { head, action: read, more: { lead, links: [away(l)] } } : {
        head,
        todo: todoOf(l.key, t('ui:now.left.todo')),
        middle: <PaneSay text={say} />,
        ...copying(l.key, t('ui:now.copy-say'), say, t('ui:now.paste')),
        more: { lead, links: [read, away(l)] },
      },
    };
  };

  return {
    waiting: (w) => (w.kind !== 'stuck' ? asking(w) : w.cause?.kind === 'missing-path' && w.cause.word && !masked ? missing(w, w.cause.word) : failing(w)),
    folded: (f) => (f.kind !== 'finished' ? left(f) : {
      why: t('ui:now.answered.why'),
      detail: {
        head: f.answer && !masked ? f.answer : t('ui:now.answered.head'),
        todo: todoOf(f.key),
        ...open(f.key, f.sessionId),
        more: { run: () => act.read(f.sessionId, f.turnId) },
      },
    }),
  };
}
