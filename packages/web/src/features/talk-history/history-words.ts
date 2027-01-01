/**
 * features/talk-history/history-words.ts — 부탁, 한 일, 단계, 대화 길이를 화면의 말로 바꾼다(순수)
 *
 * 가리기가 켜지면 부탁, 파일, 명령, 답, 원본을 모두 가린다. 무엇을 했는지(고침, 읽음)는 남긴다.
 * 호출 흐름: use-talk-history → 여기 → PaneScreen 의 detail.
 */
import type { AskDid, TalkAsk, TalkLengthResponse, TalkRawResponse, TalkStep } from '@spyglass/types';
import type { PaneDetail } from '../../components/pane/PaneScreen';
import type { PaneRow } from '../../components/pane/PaneRows';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import type { Steps } from './history-api';

export type T = (key: string, vars?: Record<string, unknown>) => string;
type Head = Pick<PaneDetail, 'head' | 'todo'>;

/** 펼칠 부탁. 부탁의 id, 턴의 id(한 턴에 둘이면 뒤의 것), 서버가 찾아 준 것(자동으로 이어 간 턴) 차례로 본다. */
export function openAsk(asks: readonly TalkAsk[], turn: string | null, steps: Steps | null | undefined): string | null {
  if (turn === null) return null;
  return (asks.find((a) => a.id === turn) ?? asks.find((a) => a.turnId === turn) ?? asks.find((a) => a.id === steps?.ask))?.id ?? null;
}

export function askRows({ t, privacy, asks, did, open, steps, go }: {
  t: T; privacy: PrivacyAlias; asks: readonly TalkAsk[]; did: Readonly<Record<string, AskDid>>; open: string | null;
  steps: Steps | null | undefined; go: (ask: string | null) => void;
}): PaneRow[] {
  return asks.map(({ id, text }) => ({
    id,
    name: privacy.input(text),
    copy: { id },
    why: did[id] && t(`ui:history.did.${did[id]}`),
    run: () => go(id === open ? null : id),
    open: id === open,
    lines: id !== open ? undefined : steps === null ? [t('ui:history.step.failed-read')] : steps?.ask === id ? stepLines(t, privacy, steps) : undefined,
  }));
}

export function stepLines(t: T, privacy: PrivacyAlias, { steps, more, answer }: Exclude<Steps, { ask: null }>): string[] {
  const lines = steps.map((s) => stepLine(t, privacy, s));
  if (more > 0) lines.push(t('ui:history.step.more', { n: more }));
  if (answer) lines.push(privacy.content(answer));
  return lines.length > 0 ? lines : [t('ui:history.step.none')];
}

function stepLine(t: T, privacy: PrivacyAlias, s: TalkStep): string {
  switch (s.kind) {
    case 'read': return s.name === null ? t('ui:history.step.read-many', { n: s.count }) : t('ui:history.step.read', { name: privacy.path(s.name) });
    case 'edit':
    case 'write': return t(`ui:history.step.${s.kind}`, { name: privacy.path(s.name) });
    case 'skill':
    case 'agent':
    case 'use': return t(`ui:history.step.${s.kind}`, { name: privacy.content(s.name) });
    // 명령은 그대로가 가장 정확하다.
    case 'run': return privacy.content(s.text);
    case 'failed': return t(s.count > 1 ? 'ui:history.step.failed-many' : 'ui:history.step.failed', { text: privacy.content(s.text), n: s.count });
    default: return t(`ui:history.step.${s.kind}`, { text: privacy.content(s.text) });
  }
}

export function lengthWords(t: T, { share, stage, bars }: TalkLengthResponse): Head {
  // 잰 값이 있었는데 지금 것만 모르면, 막 줄이고 아직 다시 보내지 않은 대화다.
  if (share === null) return { head: t(bars.length > 0 ? 'ui:history.length.shrunk' : 'ui:history.length.none') };
  const n = Math.min(100, Math.round(share * 100));
  return stage
    ? { head: t('ui:history.length.long'), todo: t('ui:history.length.long-todo', { n }) }
    : { head: t('ui:history.length.ok'), todo: t('ui:history.length.ok-todo', { n }) };
}

export function rawWords(t: T, { text, cut }: TalkRawResponse): Head {
  if (text === null) return { head: t('ui:history.raw.none') };
  return { head: t('ui:history.raw.head'), todo: t(cut ? 'ui:history.raw.todo-cut' : 'ui:history.raw.todo') };
}
