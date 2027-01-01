/**
 * features/talks/talks-words.tsx — 대화와 찾은 줄을 화면의 말로 바꾼다
 *
 * 기록이 말하지 않는 것은 쓰지 않는다. 왜 멈췄는지 모르는 대화는 까닭을 비우고 마지막 답만 보인다.
 * 나를 기다리는 대화의 말은 「지금」과 같다(now-words). 가리기가 켜지면 이름과 답을 모두 가린다. 찾기는 그때 열리지 않는다.
 *
 * 호출 흐름: TalksScreen → talkWords(…)(대화) · foundWords(…)(찾은 줄, 상세) → PaneScreen 의 items · detail.
 */
import type { FileHistoryResponse, FindRow, FoundOne, NowLeft, Talk } from '@spyglass/types';
import type { PaneDetail, PaneLink } from '../../components/pane/PaneScreen';
import { PaneRows } from '../../components/pane/PaneRows';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import { nowWords } from '../now/now-words';

export type T = (key: string, vars?: Record<string, unknown>) => string;
export interface TalkActions {
  /** 그 부탁을 펼친 기록으로 간다. */
  read: (sessionId: string, turnId: string | null) => void;
  copy: (key: string, text: string) => void;
  /** 고른 대화의 「자세히」. */
  more: () => void;
}
interface Input {
  t: T;
  lang: string;
  now: number;
  /** 방금 복사한 줄. 단추를 잠시 쉰다. */
  copied: string | null;
  act: TalkActions;
}

/** 첫 문장 뒤의 글은 이만큼만 쓴다. 나머지는 지난 기록에 있다. */
const REST_MAX = 160;
const NAME_MAX = 60;
/** 파일을 고친 부탁은 새것부터 이만큼. */
const EDITS_MAX = 6;
const LEFT_MAX = 3;

const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ');
const shorten = (text: string): string => { const line = oneLine(text); return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX).trimEnd()}…` : line; };
export const fileName = (path: string): string => path.split('/').at(-1) || path;

/** 끝맺은 문장까지만 남긴다. 그런 자리가 없으면 줄인다. */
export function shortRest(rest: string | null): string | undefined {
  if (!rest) return undefined;
  const text = oneLine(rest);
  if (text.length <= REST_MAX) return text;
  const ends = [...text.slice(0, REST_MAX + 1).matchAll(/[.!?](?=\s)|[。!?]/g)];
  const end = ends.at(-1)?.index;
  return end === undefined ? `${text.slice(0, REST_MAX).trimEnd()}…` : text.slice(0, end + 1);
}

/** 「오늘」 「어제」 「12월 8일」. */
export function dayText(at: number, now: number, lang: string): string {
  const day = (ms: number): number => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
  const ago = day(now) - day(at);
  if (ago === 0 || ago === 1) return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-ago, 'day');
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(lang, { year: sameYear ? undefined : 'numeric', month: 'long', day: 'numeric' }).format(at);
}

const copying = ({ t, copied, act }: Input, key: string, label: string, text: string): PaneDetail['action'] =>
  (copied === key ? { label: t('ui:now.copied'), run: () => undefined, disabled: true } : { label: t(label), run: () => act.copy(key, text) });

export function talkWords(input: Input & { privacy: PrivacyAlias; left: ReadonlyMap<string, NowLeft> }): (talk: Talk) => { why: string; detail: PaneDetail } {
  const { t, lang, now, privacy, left, act } = input;
  const { masked } = privacy;
  const asking = nowWords({ t, lang, privacy, now, filled: {}, copied: null, act: { read: act.read, putAway: () => undefined, copy: () => undefined, fill: () => undefined } });
  const more = { run: act.more };

  return (talk) => {
    const folder = masked ? null : talk.folder;
    const head = masked ? null : talk.answer;
    const rest = masked ? undefined : shortRest(talk.rest);
    if (talk.waiting) {
      const { why, detail } = asking.waiting(talk.waiting);
      const tell = talk.waiting.cause?.kind === 'missing-path' && !masked ? 'missing' : 'fail';
      const todo = talk.waiting.kind !== 'stuck' ? detail.todo : folder ? t(`ui:talks.${tell}.todo`, { folder }) : t(`ui:talks.${tell}.todo-hidden`);
      return { why, detail: { head: detail.head, todo, more } };
    }
    if (talk.state === 'running') {
      return { why: t('ui:talks.running.why'), detail: { head: head ?? t('ui:talks.running.head'), todo: rest, note: folder ? t('ui:talks.running.note', { folder }) : t('ui:talks.running.note-hidden'), more } };
    }
    const open = { action: copying(input, talk.sessionId, 'ui:now.copy-open', `claude --resume ${talk.sessionId}`), note: t('ui:now.open-note'), more };
    const todo = left.get(talk.sessionId);
    if (todo) {
      const items = masked ? '' : todo.items.slice(0, LEFT_MAX).join(', ');
      return { why: t('ui:now.left.why'), detail: { head: t('ui:now.left.head'), todo: items ? t('ui:talks.left.todo', { items }) : undefined, ...open } };
    }
    if (talk.state === 'answered') return { why: t('ui:now.answered.why'), detail: { head: head ?? t('ui:now.answered.head'), todo: rest, ...open } };
    return { why: '', detail: { head: head ?? t('ui:talks.last.head'), todo: rest, ...open } };
  };
}

/** 정한 것은 「물음 → 고른 것」 한 줄로 온다. */
const questionOf = (text: string): string => text.split(' → ')[0];

export function foundName(row: FindRow): string {
  return row.kind === 'file' ? fileName(row.path ?? row.text) : oneLine(row.kind === 'decision' ? questionOf(row.text) : row.text);
}

/** one 과 history 는 고른 줄의 것. 읽는 중이면 undefined, 읽지 못했으면 null. */
export function foundDetail(input: Input, row: FindRow, one: FoundOne | null | undefined, history: FileHistoryResponse | null | undefined, retry: () => void): PaneDetail | null {
  const { t, lang, now, act } = input;
  const value = row.kind === 'file' ? history : one;
  if (value === undefined) return null;
  if (value === null) return { head: t('ui:now.down.head'), action: { label: t('ui:now.down.button'), run: retry } };
  if (row.kind === 'file') return fileDetail(input, row, history!);

  const { ask, answer, nextAsk, decision } = one!;
  const day = dayText(row.at, now, lang);
  const talk = row.name ? shorten(row.name) : null;
  const links: PaneLink[] = [{ label: t('ui:now.read'), run: () => act.read(row.sessionId, row.turnId) }];
  const where = (key: string): string => (talk ? t(`ui:talks.found.${key}`, { day, talk }) : t(`ui:talks.found.${key}-unnamed`, { day }));
  if (row.kind === 'decision') {
    const others = (decision?.others ?? []).map((x) => t('ui:talks.found.quote', { text: shorten(x) })).join(', ');
    const chosen = decision?.chosen ?? null;
    return {
      head: chosen ?? t('ui:talks.found.not-chosen'),
      action: chosen === null ? undefined : copying(input, row.id, 'ui:talks.found.copy-choice', chosen),
      more: { lead: [where(chosen === null ? 'asked-me' : 'chose'), chosen !== null && others ? t('ui:talks.found.others', { others }) : ''].filter(Boolean).join(' '), links },
    };
  }
  const lead = row.kind === 'answer'
    ? (ask ? t('ui:talks.found.answered', { day, ask: shorten(ask) }) : where('answered-in'))
    : [where('asked'), nextAsk ? t('ui:talks.found.next', { next: shorten(nextAsk) }) : ''].filter(Boolean).join(' ');
  return {
    head: answer ? answer.first ?? t('ui:now.answered.head') : t('ui:talks.found.no-answer'),
    todo: shortRest(answer?.rest ?? null),
    action: answer ? copying(input, row.id, 'ui:talks.found.copy-answer', answer.text) : undefined,
    note: answer?.cut ? t('ui:talks.found.cut') : undefined,
    more: { lead, links },
  };
}

function fileDetail(input: Input, row: FindRow, { rows, clashes, filling }: FileHistoryResponse): PaneDetail {
  const { t, lang, now, act } = input;
  const file = fileName(row.path ?? row.text);
  const last = rows[0];
  const day = dayText(last?.at ?? row.at, now, lang);
  // 그 뒤로 다른 날에 또 고쳤으면 서로 지웠는지 지금 볼 일이 아니다.
  const clash = clashes[0] && last && dayText(clashes[0].at, now, lang) === day;
  // 스스로 이어 간 턴은 그 앞의 부탁과 한 줄이다.
  const seen = new Set<string>();
  const edits = rows.filter((r) => {
    const key = JSON.stringify([r.sessionId, r.ask ?? r.turnId]);
    return !seen.has(key) && seen.add(key);
  }).slice(0, EDITS_MAX);
  return {
    head: filling && !last ? t('ui:talks.filling') : t(clash ? 'ui:talks.file.clash' : 'ui:talks.file.head', { day }),
    todo: clash ? t('ui:talks.file.todo') : undefined,
    middle: edits.length > 0 ? <PaneRows rows={edits.map((r) => ({
      id: `${r.sessionId}|${r.turnId ?? r.at}`,
      name: r.ask ? shorten(r.ask) : t('ui:talks.file.no-ask'),
      why: r.name ? shorten(r.name) : undefined,
      run: () => act.read(r.sessionId, r.turnId),
    }))} /> : null,
    action: clash ? copying(input, row.id, 'ui:talks.file.copy', t('ui:talks.file.say', { day, file })) : undefined,
    more: { lead: t('ui:talks.file.lead'), code: row.path ?? undefined },
  };
}
