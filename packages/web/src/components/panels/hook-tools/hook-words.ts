/**
 * components/panels/hook-tools/hook-words.ts — 훅·도구별 시간과 토큰의 주소, 눈금, 글(순수)
 *
 * 토큰은 모두 어림이다. 기록이 30일보다 짧으면 「30일」 대신 기록이 있는 날수를 적는다.
 * 호출 흐름: HookToolsPanel · HookToolsBoard · DocsScreen(주소) → 여기.
 */
import type { HookRow, HookToolsAnswer, ServerTool, ToolServer } from '@spyglass/types';
import { ROUTE_PATHS } from '../../../app/app-mode-route';
import { tookText } from '../../../features/talks/talks-words';
import { timeText } from '../../../lib/duration';
import { getLocale } from '../../../lib/i18n-utils';
import { usedName, type T } from '../../picture/words';

export const HOOK_TOOLS_PATH = `${ROUTE_PATHS.metadocs}?hooks=1`;
export const HOOK_TOOLS_URL = '/api/hook-tools';

const SECOND = 1000;
const DAY = 86_400_000;
const DAYS = 30;

/** 이름을 푼 때. 나머지는 Claude Code 의 이름 그대로다. */
const EVENT_KEYS: Record<string, string> = {
  PreToolUse: 'ui:load.before-tool', PostToolUse: 'ui:load.after-tool', PostToolBatch: 'ui:load.after-batch', SessionStart: 'ui:load.at-start', UserPromptSubmit: 'ui:load.at-ask', Stop: 'ui:load.at-stop',
};
/** 「도구 실행 후 (Bash)」. */
export function eventName(t: T, { event, tools }: Pick<HookRow, 'event' | 'tools'>): string {
  const key = EVENT_KEYS[event];
  return `${key ? t(key) : event}${tools.length > 0 ? ` (${tools.join(', ')})` : ''}`;
}

/** 도구가 넷부터는 앞의 셋과 「외 2개」. 전부는 eventName 이 말한다. */
export const TOOLS_SHOWN = 3;
export function eventShort(t: T, { event, tools }: Pick<HookRow, 'event' | 'tools'>): string {
  if (tools.length <= TOOLS_SHOWN) return eventName(t, { event, tools });
  const shown = tools.slice(0, TOOLS_SHOWN);
  return eventName(t, { event, tools: [...shown.slice(0, -1), `${shown.at(-1)} ${t('ui:docs-detail.near-more', { n: (tools.length - TOOLS_SHOWN).toLocaleString() })}`] });
}

/** 1분이 안 되면 소수까지 적는다. 훅은 대개 몇십 ms 라 초로 자르면 모두 0 이 된다. */
export function spentText(ms: number): string {
  if (ms >= 60 * SECOND) return tookText(ms);
  return timeText(ms / SECOND, 'second', getLocale().startsWith('en') ? 'narrow' : 'short', ms < SECOND ? 2 : 1);
}

/** 지켜본 날수. 많아야 30. */
export const daysOf = (since: number | null, asOf: number): number => (since === null ? DAYS : Math.min(DAYS, Math.max(1, Math.ceil((asOf - since) / DAY))));

/** 「지난 며칠」의 값. 영어에서 하루일 때의 글은 count 로만 골라진다. */
export const inDays = (days: number): { days: number; count: number } => ({ days, count: days });

/** 어쩌다 불러오는 서버는 평균이 1 에 못 미친다. 0 이라고 하지 않는다. */
export const tokenName = (n: number): string => (n < 1 ? '<1' : usedName(n));

/** 서버의 몫. 한 요청에 실리는 평균이다. 도구 하나의 크기(toolSize)와 다르다. */
export function serverSize(t: T, { tokens, left_out: left }: Pick<ToolServer, 'tokens' | 'left_out'>): string {
  const chars = left > 0 ? t('ui:load.desc-chars', { n: left.toLocaleString() }) : null;
  return [tokens === null ? null : t('ui:load.size', { n: tokenName(tokens) }), chars].filter(Boolean).join(' · ');
}
/** 실렸을 때 그 도구의 크기. */
export const toolSize = (t: T, { tokens, chars }: Pick<ServerTool, 'tokens' | 'chars'>): string =>
  (tokens === null ? t('ui:load.desc-chars', { n: chars.toLocaleString() }) : t('ui:dev.about', { n: tokenName(tokens) }));

// ── 눈금 ── 몇십 ms 와 몇 분이 한 자리에 서야 해서 로그다.
const LOW = 50;
const TICKS = [0.1, 1, 10, 60, 600].map((s) => s * SECOND);

export interface Scale { at: (ms: number) => number; ticks: readonly number[] }
/** top 까지 담는 눈금. at 은 왼쪽부터의 %. */
export function scaleOf(top: number): Scale {
  const high = Math.max(top, 10 * SECOND);
  return {
    at: (ms) => (Math.log(Math.min(high, Math.max(LOW, ms)) / LOW) / Math.log(high / LOW)) * 100,
    ticks: TICKS.filter((ms) => ms <= high),
  };
}

/** [복사]의 글. 화면에 보이는 차례 그대로다. */
export function hookToolsText(t: T, value: HookToolsAnswer): string {
  const days = daysOf(value.since, value.asOf);
  const servers = value.servers.map((s) => {
    const own = daysOf(s.since ?? value.since, value.asOf);
    return `- ${s.name ?? t('ui:load.builtin')}: ${serverSize(t, s)}, ${s.uses > 0 ? t('ui:load.used', { n: s.uses.toLocaleString(), count: s.uses, days }) : t('ui:load.unused', inDays(own))}`;
  });
  const hooks = value.hooks.map((h) => {
    const times = h.times && [`${t('ui:load.count')} ${h.times.runs.toLocaleString()}`, `${t('ui:load.median')} ${spentText(h.times.median)}`, `${t('ui:load.slow')} ${spentText(h.times.p95)}`, `${t('ui:load.total')} ${spentText(h.times.total)}`];
    const late = h.late > 0 ? [t('ui:load.timeout', { n: h.late, count: h.late })] : [];
    return `- ${h.command} | ${eventName(t, h)}: ${[...(times ?? []), ...late].join(', ')}`;
  });
  const head = [
    ...(value.tokens === null ? [] : [t('ui:load.desc-total', { n: tokenName(value.tokens) })]),
    ...(value.unused > 0 ? [t('ui:load.unused-size', { n: tokenName(value.unused), ...inDays(days) })] : []),
  ];
  return [
    [t('ui:load.title'), ...head].join('\n'),
    ...(servers.length > 0 ? [[t('ui:load.tools'), ...servers].join('\n')] : []),
    [t('ui:load.hooks'), ...(hooks.length > 0 ? [t('ui:load.waited-total', { t: spentText(value.waited) }), ...hooks] : [t('ui:load.none')])].join('\n'),
  ].join('\n\n');
}
