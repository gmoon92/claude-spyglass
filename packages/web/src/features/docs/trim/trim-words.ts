/**
 * features/docs/trim/trim-words.ts — 「다듬기」의 글(순수): 까닭, 줄어드는 양, 제목, Claude 에게 보낼 요청
 *
 * 서버는 수와 날만 준다. 모르는 값은 적지 않는다.
 */
import type { Trim, TrimDone, TrimItem, TrimTwig, TrimWhy } from '@spyglass/types';
import { LONG_REST_HOURS, sizeName } from '../../../components/panels/this-computer/computer-rows';
import { contextText } from '../../../components/picture/context-words';
import { dayName, type T } from '../../../components/picture/words';
import { lastedText } from '../../../lib/duration';
import type { PrivacyAlias } from '../../../lib/privacy-alias';
import { shortNames } from '../../../lib/docs-path';
import { getLocale } from '../../../lib/i18n-utils';

export type Hide = Pick<PrivacyAlias, 'masked' | 'path' | 'input' | 'content'>;

/** 해가 다르면 해까지 적는다. */
export function dateOf(day: string): string {
  const at = new Date(`${day}T12:00:00`);
  return at.getFullYear() === new Date().getFullYear() ? dayName(at.getTime()) : new Intl.DateTimeFormat(getLocale(), { year: 'numeric', month: 'short', day: 'numeric' }).format(at);
}
export const tokensName = (t: T, n: number): string => t('ui:trim.tokens', { n: n.toLocaleString() });

const isTalk = (kind: TrimItem['kind']): boolean => kind === 'long-talk' || kind === 'idle-talk';
export const nameOf = (hide: Hide, { kind, name }: { kind: TrimItem['kind']; name: string }): string => (isTalk(kind) ? hide.input(name) : hide.path(name));

const DOC_KINDS: Record<string, string> = { skill: 'ui:docs-health.kind.skill', agent: 'ui:trim.kind-agent', command: 'ui:docs-health.kind.command' };
const KINDS: Record<Exclude<TrimItem['kind'], 'unused-doc'>, string> = {
  'repeated-rule': 'ui:trim.kind-rule', 'unused-tool': 'ui:trim.kind-tool', 'slow-hook': 'ui:trim.kind-hook', 'long-talk': 'ui:trim.kind-talk', 'idle-talk': 'ui:trim.kind-talk',
};
export const kindOf = (t: T, item: TrimItem): string => t(item.kind === 'unused-doc' ? DOC_KINDS[item.doc?.kind ?? 'skill'] ?? DOC_KINDS.skill : KINDS[item.kind]);

/** 기록이 이만큼뿐이면 그 앞에 사용됐는지 모른다. */
const YOUNG_DAYS = 31;
const daysSince = (since: string): number => Math.round((Date.now() - new Date(`${since}T12:00:00`).getTime()) / 86_400_000);

export function whyOf(t: T, hide: Hide, item: TrimItem, since: string): string {
  const last = (day: string | null): string | null => (day !== null ? t('ui:trim.last-used', { date: dateOf(day) }) : daysSince(since) <= YOUNG_DAYS ? t('ui:trim.no-earlier') : null);
  const said = ((): Array<string | null> => {
    switch (item.kind) {
      case 'unused-doc': {
        const { talk_days: n, last_used: day, old_name: old } = item.why;
        return [t('ui:trim.why-doc', { n }), day !== null && old !== null ? t('ui:trim.last-old', { date: dateOf(day), name: hide.path(old) }) : last(day)];
      }
      case 'repeated-rule': return [t('ui:trim.why-rule', { name: hide.path(otherPlace(item)), n: item.why.count, count: item.why.count })];
      case 'unused-tool': return [t('ui:trim.why-unused'), last(item.why.last_used), item.why.talks > 0 ? t('ui:trim.why-tool-talks', { n: item.why.talks, count: item.why.talks }) : null];
      case 'slow-hook': return [t('ui:trim.why-hook', { n: item.why.times, count: item.why.times })];
      case 'long-talk': return [t('ui:trim.why-long')];
      case 'idle-talk': return [item.why.days > 0 ? t('ui:trim.why-idle', { n: item.why.days, count: item.why.days }) : t('ui:trim.why-idle-today', { h: LONG_REST_HOURS })];
    }
  })();
  return said.filter(Boolean).join(' ');
}

/** 이 문서가 아닌 쪽. 이름이 같은 CLAUDE.md 둘도 갈리게 적는다. */
const otherPlace = ({ place, why: { places } }: { place: string | null; why: TrimWhy['repeated-rule'] }): string => shortNames(places)[places[0] === place ? 1 : 0];

/** 줄어드는 양과 그것이 무엇인지. 재지 못했으면 null. */
export function gainOf(t: T, item: TrimItem): { value: string; what: string } | null {
  if (item.kind === 'long-talk') return { value: contextText(t, Math.round(item.why.full * 100), item.why.basis), what: t('ui:trim.per-full') };
  const { saves } = item;
  if (saves === null) return null;
  if ('memory_bytes' in saves) return { value: t('ui:mac.memory', { size: sizeName(saves.memory_bytes) }), what: t('ui:trim.per-memory') };
  if ('wait_ms' in saves) return { value: t('ui:trim.waited', { time: lastedText(saves.wait_ms) }), what: t('ui:trim.per-wait') };
  return { value: tokensName(t, saves.tokens), what: t(saves.per === 'start' ? 'ui:trim.per-start' : 'ui:trim.per-request') };
}

const HOME = /^\/(?:Users|home)\/[^/]+(?=\/|$)/;
/** 프로젝트의 `.claude` 안이면 프로젝트에서부터, 밖이면 `~` 에서부터. 프로젝트가 어디부터인지 모르는 자리는 `~` 로 적는다. */
export function placeText(path: string): string {
  const home = path.replace(HOME, '~');
  const at = home.indexOf('/.claude/');
  return home.startsWith('~/.claude/') || at < 0 ? home : home.slice(at + 1);
}

/** 스킬은 폴더째 옮긴다. */
const unit = (place: string): string => place.replace(/\/SKILL\.md$/, '');

/** 그 문서가 든 `.claude` 폴더의 archive/ 아래 같은 종류의 폴더. */
function archiveOf(place: string, kind: string): string {
  const text = placeText(place);
  const end = text.lastIndexOf('.claude/');
  return `${end < 0 ? '~/.claude/' : text.slice(0, end + '.claude/'.length)}archive/${kind}s/`;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ');

/** Claude 에게 보낼 글. 대화는 글이 아니라 그 창을 연다. */
export function askOf(t: T, item: TrimItem): string | null {
  const name = oneLine(item.name);
  switch (item.kind) {
    case 'unused-doc': return item.place === null ? null : t('ui:trim.ask-doc', { name, path: placeText(item.place), archive: archiveOf(item.place, item.doc?.kind ?? 'skill') });
    case 'repeated-rule': return t('ui:trim.ask-rule', { a: placeText(item.why.places[0]), b: placeText(item.why.places[1]) });
    case 'unused-tool': return t('ui:trim.ask-tool', { name });
    case 'slow-hook': return t('ui:trim.ask-hook', { name, n: item.why.times, count: item.why.times });
    default: return null;
  }
}

/** 옮긴 것은 옮긴 자리를 알 때만, 끈 서버는 늘. 겹친 문장은 되돌릴 이름이 없다. */
export function restoreOf(t: T, { how, name: given, from, to }: TrimDone): string | null {
  const name = oneLine(given);
  if (how === 'unloaded') return from === null ? t('ui:trim.ask-on', { name }) : t('ui:trim.ask-on-at', { name, from: placeText(from) });
  return how === 'moved' && from !== null && to !== null ? t('ui:trim.ask-back', { name, from: placeText(unit(to)), to: placeText(unit(from)) }) : null;
}

const HOWS: Record<TrimDone['how'], string> = { moved: 'ui:trim.how-moved', unloaded: 'ui:trim.how-unloaded', sentences_cut: 'ui:trim.how-cut' };
export const howOf = (t: T, done: TrimDone): string => `${dateOf(done.on)} · ${t(HOWS[done.how])}`;
/** 다듬은 것의 지금. 겹친 문장과 옮긴 날에는 말하지 않는다. */
export function stateOf(t: T, { state, quiet_days: n }: TrimDone): string | null {
  if (state === 'quiet') return t('ui:trim.quiet-done');
  return state === 'watching' && n ? t('ui:trim.quiet', { n, count: n }) : null;
}
export const cutOf = ({ before, after }: TrimDone): string | null => (before === null || after === null || before <= after ? null : `−${(before - after).toLocaleString()}`);

/** 올렸을 때와 글로 읽는 목록의 말. 규칙과 훅은 사용된 날을 세지 않는다. */
export function twigWords(t: T, branch: Trim['branches'][number]['kind'], { days_30: n }: TrimTwig): string | null {
  if (n === null) return null;
  if (branch !== 'problem') return t('ui:trim.used-days', { n });
  return n === 0 ? t('ui:again.today-again') : t('ui:trim.calm-days', { n, count: n });
}

/** 문서를 세지 못했으면 다듬을 것이 없다고 하지 않는다. */
const GAPS = { failed: 'ui:unread.head', unread: 'ui:trim.gap-unread' } as const;

export interface Lead { title: string; sub: string | null }

/** 머리. 다시 찾은 것, 다듬을 것, 다듬은 것, 세지 못함, 모으는 중, 없음의 차례로 하나만 말한다. 앞의 셋이면 세지 못한 것은 TrimBody 가 아래에 적는다. */
export function leadOf(t: T, { items, done, saved, waiting, gap, unused_from, since }: Trim): Lead {
  const wanted = done.filter((d) => d.state === 'wanted').length;
  if (wanted > 0) return { title: t('ui:trim.wanted', { n: wanted }), sub: t('ui:trim.wanted-sub', { n: wanted, of: done.length, count: done.length }) };
  const young = unused_from !== null;
  if (items.length > 0) return { title: t('ui:trim.count', { n: items.length }), sub: waiting ? t('ui:docs-home.filling') : young ? t('ui:trim.young-sub') : t('ui:trim.since', { date: dateOf(since) }) };
  if (waiting) return { title: t('ui:docs-home.filling'), sub: null };
  const sized = done.filter((d) => d.before !== null && d.after !== null).length;
  if (done.length > 0) return saved !== null && saved > 0 ? { title: t('ui:trim.saved', { n: saved.toLocaleString() }), sub: t('ui:trim.saved-sub', { n: sized, count: sized }) } : { title: t('ui:trim.done-count', { n: done.length }), sub: null };
  if (gap) return { title: t(GAPS[gap]), sub: gap === 'unread' ? t('ui:trim.gap-unread-sub') : null };
  return young ? { title: t('ui:trim.young'), sub: t('ui:trim.young-sub') } : { title: t('ui:trim.none'), sub: t('ui:trim.since', { date: dateOf(since) }) };
}
