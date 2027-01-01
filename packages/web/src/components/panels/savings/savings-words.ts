/**
 * components/panels/savings/savings-words.ts — 줄일 수 있는 사용량의 주소와 글(순수)
 *
 * 값은 모두 어림이라 「약」을 붙인다. 원인을 모르면 줄이는 법도 적지 않는다.
 * 호출 흐름: SavingsPanel · SavingsBoard · TalksScreen(주소) → 여기.
 */
import type { CacheBreak, SavingCause, SavingItem, SavingPart, TalkSavings } from '@spyglass/types';
import { sessionPath } from '../../../app/browse-route';
import { fileName, modelName, tookText } from '../../../features/talks/talks-words';
import { clockName, dayName, usedName, type T } from '../../picture/words';

const MINUTE = 60_000;

/** 상세의 주소. cause 를 주면 그 원인의 자리로 간다. */
export const savingsPath = (talkId: string, cause?: SavingCause): string => `${sessionPath(talkId)}?savings=${cause ?? 1}`;
export const savingsUrl = (talkId: string): string => `/api/talks/savings?id=${encodeURIComponent(talkId)}`;

export const CAUSE_KEYS: Record<SavingCause, { name: string; why: string; how?: string; rule?: string }> = {
  reread: { name: 'ui:save.reread', why: 'ui:save.reread-why', how: 'ui:save.reread-how', rule: 'ui:save.reread-rule' },
  output: { name: 'ui:save.output', why: 'ui:save.output-why', how: 'ui:save.output-how', rule: 'ui:save.output-rule' },
  cache: { name: 'ui:save.cache', why: 'ui:save.cache-tip' },
};
const BREAK_KEYS: Record<CacheBreak, string> = { idle: 'ui:save.cache-idle', model: 'ui:save.cache-model', setup: 'ui:save.cache-setup', unknown: 'ui:save.cache-unknown' };

/** 몇 %. 1% 가 안 되면 소수 한 자리까지 적고 0% 라고 하지 않는다. */
export function shareOf(weight: number, total: number): number {
  const pct = total > 0 ? Math.min(100, (weight / total) * 100) : 0;
  return pct >= 1 ? Math.round(pct) : Math.max(0.1, Math.round(pct * 10) / 10);
}

export const aboutName = (t: T, weight: number): string => t('ui:dev.about', { n: usedName(weight) });
export const timesName = (t: T, n: number): string => t('ui:save.times', { n: n.toLocaleString(), count: n });
/** 원래 토큰 수. 읽은 몫이 없으면 쓴 것만. */
export const rawName = (t: T, { read, written }: Pick<SavingPart, 'read' | 'written'>): string =>
  (read > 0 ? t('ui:save.raw', { a: usedName(read), b: usedName(written) }) : t('ui:save.raw-write', { b: usedName(written) }));

/** 날을 넘긴 대화인가. */
export const overDays = ({ cells, parts }: TalkSavings): boolean => new Set([...cells, ...parts.flatMap((p) => p.items)].map(({ at }) => new Date(at).toDateString())).size > 1;

/** 하루 안의 대화면 시각만, 아니면 날까지 적는다. */
export function whenNamer(value: TalkSavings): (at: number) => string {
  const days = overDays(value);
  return (at) => (days ? `${dayName(at)} ${clockName(at)}` : clockName(at));
}

/** 줄 하나의 글. code 면 파일이나 명령이다. */
export function itemWords(t: T, cause: SavingCause, item: SavingItem): { text: string; code: boolean; more: string } {
  const model = item.model === null ? null : modelName(item.model);
  const tokens = t('ui:today.tokens', { n: usedName(item.tokens) });
  const said = (...words: (string | null | undefined)[]): string => words.filter(Boolean).join(' · ');
  if (cause === 'cache') {
    const why = item.why ?? 'unknown';
    const rest = why === 'idle' && item.rest_min ? tookText(item.rest_min * MINUTE) : null;
    const models = why === 'model' && item.model_before && model ? `${modelName(item.model_before)} → ${model}` : model;
    return { text: t(BREAK_KEYS[why]), code: false, more: said(rest, models, tokens) };
  }
  const text = item.text ?? '—';
  return { text: cause === 'reread' && item.lines ? `${fileName(text)}:${item.lines.join('-')}` : cause === 'reread' ? fileName(text) : text, code: true, more: said(model, tokens) };
}

/** [복사]의 글. 화면에 보이는 차례 그대로이고 파일은 경로를 모두 적는다. */
export function savingsText(t: T, value: TalkSavings): string {
  const when = whenNamer(value);
  const part = (p: SavingPart): string => {
    const { name, why, how } = CAUSE_KEYS[p.cause];
    return [
      `${t(name)}: ${aboutName(t, p.weight)} (${shareOf(p.weight, value.total)}%), ${timesName(t, p.times)}`,
      `${t(why)}. ${rawName(t, p)}`,
      ...p.items.map((item) => {
        const { text, more } = itemWords(t, p.cause, item);
        const full = p.cause === 'reread' && item.text ? item.text + (item.lines ? `:${item.lines.join('-')}` : '') : text;
        return `- ${when(item.at)} ${full} (${more}) ${aboutName(t, item.weight)}`;
      }),
      ...(how ? [t(how)] : []),
    ].join('\n');
  };
  return [`${t('ui:save.total', { n: usedName(value.weight) })}\n${t('ui:save.share', { pct: shareOf(value.weight, value.total) })}`, ...value.parts.map(part)].join('\n\n');
}
