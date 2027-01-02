/**
 * features/usage/usage-rows.ts — 조회의 답 → 「사용량」의 줄과 상세(순수)
 *
 * 하나라도 처음 읽는 중이면(undefined) 줄을 모두 세워 자리를 지킨다. 다 읽은 뒤에 값이 없는(null) 줄을 한 번에 뺀다.
 * 기록이 말하지 않는 문장은 빼고, 가리기가 켜지면 대화 이름, 친 말, 명령, 파일을 숨긴다.
 *
 * 호출 흐름: UsageScreen → usageRows(data, ctx) → PaneScreen.
 */
import type { LongTalk, ToolCall, ToolCallsResponse, TopAsk, TopAsksResponse } from '@spyglass/types';
import { USAGE_PATH } from '../../app/app-mode-route';
import { historyPath } from '../../app/window/pages';
import { autoLine, contextText } from '../../components/picture/context-words';
import { usedName } from '../../components/picture/words';
import { modelClassOf } from '../../components/render/model-classify';
import { fmt, fmtToken } from '../../lib/formatters';
import type { PrivacyAlias } from '../../lib/privacy-alias';
import type { UsageToday } from '../../lib/usage-insights-api';
import type { ModelShare } from '../dashboard/ModelUsageBars';
import { resetLabel, STALE_MS, type QuotaInput } from '../topbar/quota-view';
import type { WeekUsage } from '../weekly/weekly-data';
import { callKind, callText, toolName } from './call-text';

const K = 'ui:usage-view';
export type T = (key: string, vars?: Record<string, unknown>) => string;

export const USAGE_IDS = ['today', 'top', 'full', 'week', 'limit', 'requests'] as const;
export type UsageId = (typeof USAGE_IDS)[number];

export const USAGE_REQUESTS_PATH = `${USAGE_PATH}/requests`;
/** 요청 기록에서 실패만. */
export const USAGE_FAILED_PATH = `${USAGE_REQUESTS_PATH}?failed=1`;
/** 한 도구의 실패만, 「문서」의 도구 줄과 같은 30일. */
export const failedToolPath = (tool: string): string => `${USAGE_FAILED_PATH}&tool=${encodeURIComponent(tool)}`;

export interface WeekBlocked { count: number | null; prev: number | null }

/** undefined: 아직 읽는 중, null: 없거나 읽지 못함. */
export interface UsageData {
  today: UsageToday | null | undefined;
  asks: TopAsksResponse | null | undefined;
  models: readonly ModelShare[] | null | undefined;
  talks: readonly LongTalk[] | null | undefined;
  week: WeekUsage | null | undefined;
  blocked: WeekBlocked | null | undefined;
  limits: QuotaInput | null | undefined;
  calls: ToolCallsResponse | null | undefined;
  /** 실패만 보려 했으나 읽지 못했다. */
  failedUnread: boolean;
  /** 한 도구의 실패만 볼 때. calls 대신 이것을 보인다. */
  ofTool?: { tool: string; calls: ToolCallsResponse | null | undefined };
}

export interface UsageCtx { t: T; locale: string; privacy: PrivacyAlias; now: number }

export interface UsageDetail {
  head: string;
  todo?: string;
  say?: string;
  bars?: { values: number[]; usual?: number; label: string; from: string; to: string };
  calls?: Array<{ id: string; name: string; why: string; path: string }>;
  /** 다시 읽는 단추를 둔다. */
  retry?: boolean;
  button?: { label: string; path: string } | { label: string; copy: string };
  more?: { lead: string; links?: Array<{ label: string; path: string }>; failedOnly?: boolean };
}

/** detail 이 null 이면 읽는 중이다. */
export interface UsageRow { id: UsageId; name: string; why: string; detail: UsageDetail | null }

/** 한 부탁이 그날 쓴 양에서 이만큼을 차지해야 알려 줄 일이다. 보통은 3% 안팎이다. */
const BIG_ASK = 0.2;
/** 쌓인 대화를 다시 읽은 몫이 절반을 넘을 때만 새 대화를 권한다. */
const MOSTLY_REREAD = 0.5;
/** 평소의 ±10% 는 평소만큼이다. */
const USUAL_RANGE = 0.1;
/** 한도를 이만큼 쓰면 넉넉하지 않다. */
const NEARLY_FULL = 80;
const NAME_MAX = 30;

const fullPath = (sessionId: string): string => `/sessions/${encodeURIComponent(sessionId)}/full`;

const pct = (share: number): number => Math.round(share * 100);
const cut = (text: string): string => (text.length > NAME_MAX ? `${text.slice(0, NAME_MAX)}…` : text);
const join = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

type Body = Omit<UsageRow, 'id' | 'name'> & { name?: string };

export function usageRows(data: UsageData, ctx: UsageCtx): UsageRow[] {
  const { t } = ctx;
  const names: Record<UsageId, string> = {
    today: t(`${K}.today.name`), top: t(`${K}.top.name`), full: t(`${K}.full.name`), week: t(`${K}.week.name`),
    limit: t(`${K}.limit.name`), requests: t(`${K}.requests.name`),
  };
  const bodies: Record<UsageId, Body | null | undefined> = {
    today: data.today && todayRow(data.today, data, ctx),
    top: data.asks && topRow(data.asks, ctx),
    full: data.talks && fullRow(data.talks, ctx),
    week: data.week && weekRow(data.week, data.blocked ?? null, ctx),
    limit: data.limits && limitRow(data.limits, ctx),
    requests: data.ofTool ? toolFailuresRow(data.ofTool, ctx) : data.calls && requestsRow(data.calls, data.failedUnread, ctx),
  };
  const reading = Object.values(bodies).includes(undefined);
  return USAGE_IDS.flatMap((id) => {
    const body = bodies[id];
    return body === null && !reading ? [] : [{ id, name: names[id], ...(body ?? { why: '', detail: null }) }];
  });
}

function todayRow(today: UsageToday, { asks, models }: UsageData, { t }: UsageCtx): Body {
  const [why, head] = today.ratio === null ? [fmtToken(today.weight), t(`${K}.today.head`)]
    : today.ratio < 1 - USUAL_RANGE ? [t(`${K}.today.why-less`), t(`${K}.today.head-less`)]
      : today.ratio > 1 + USUAL_RANGE ? [t(`${K}.today.why-more`), t(`${K}.today.head-more`)]
        : [t(`${K}.today.why-same`), t(`${K}.today.head-same`)];
  const top = asks?.rows[0];
  const model = topFamily(models ?? []);
  if (today.weight <= 0) return { why: t(`${K}.today.why-none`), detail: { head: t(`${K}.today.head-none`), bars: todayBars(today, t) } };
  return {
    why,
    detail: {
      head,
      todo: top && top.share >= BIG_ASK ? t(`${K}.today.big-ask`, { pct: pct(top.share) }) : undefined,
      bars: todayBars(today, t),
      button: top ? { label: t(`${K}.today.button`), path: '/usage/top' } : undefined,
      more: {
        lead: join(
          today.typicalWeight === null
            ? t(`${K}.today.amount`, { today: fmtToken(today.weight) })
            : t(`${K}.today.amount-usual`, { today: fmtToken(today.weight), usual: fmtToken(today.typicalWeight) }),
          model && t(`${K}.today.model`, model),
        ),
      },
    },
  };
}

const todayBars = (today: UsageToday, t: T): UsageDetail['bars'] => ({
  values: today.days.map((d) => d.weight), usual: today.typicalWeight ?? undefined, label: t(`${K}.today.bars`), from: t(`${K}.today.from`), to: t(`${K}.today.name`),
});

/** 버전이 달라도 같은 계열로 묶은 가장 큰 몫. Claude 가 아닌 모델은 제 이름으로 센다. */
function topFamily(models: readonly ModelShare[]): { model: string; pct: number } | null {
  const sums = new Map<string, number>();
  for (const m of models) {
    const family = modelClassOf(m.model);
    const name = m.tone === 'other' ? m.model : family[0].toUpperCase() + family.slice(1);
    sums.set(name, (sums.get(name) ?? 0) + m.pct);
  }
  const [top] = [...sums].sort((a, b) => b[1] - a[1]);
  return top ? { model: top[0], pct: Math.round(top[1]) } : null;
}

/** 내가 한 부탁이 먼저다. 그것이 없는 날에만 맡긴 일이나 저절로 이어진 일을 세운다. */
function topRow({ rows: [top], mine }: TopAsksResponse, { t, privacy }: UsageCtx): Body | null {
  const shown = mine ?? top;
  if (!shown) return null;
  const reread = pct(shown.rereadShare);
  const text = shown === mine ? mine.ask : shown.from?.ask ?? null;
  const costlier = mine && top && top.requestId !== mine.requestId ? top : null;
  const lead = join(reread > 0 && t(`${K}.top.reread`, { pct: reread }), costlier && costlierText(costlier, { t, privacy }));
  return {
    why: shown !== mine ? originText(shown, t) : shown.name === null ? '' : privacy.input(shown.name),
    detail: {
      head: shown !== mine ? t(`${K}.top.head-work`) : costlier ? t(`${K}.top.head-mine`) : t(`${K}.top.head`),
      todo: shown.rereadShare >= MOSTLY_REREAD ? t(`${K}.top.todo`) : undefined,
      say: text === null ? undefined : privacy.input(text),
      button: { label: t(`${K}.read-history`), path: historyPath(shown.sessionId, shown.turnId) },
      more: lead ? { lead } : undefined,
    },
  };
}

/** 내가 치지 않은 일이 어디서 나왔는지. */
const originText = ({ worker, from }: TopAsk, t: T): string =>
  from ? t(`${K}.top.from-mine`) : worker ? t(`${K}.top.worker`) : t(`${K}.top.auto`);

/** 내 부탁보다 비싼 일이 있었다는 말. 몫이 반올림해 0이면 몫을 말하지 않는다. */
function costlierText(top: TopAsk, { t, privacy }: Pick<UsageCtx, 't' | 'privacy'>): string {
  const what = top.from ? t(`${K}.top.costlier-from`, { ask: cut(privacy.input(top.from.ask)) })
    : top.worker ? t(`${K}.top.costlier-worker`) : t(`${K}.top.costlier-auto`);
  return join(what, pct(top.share) > 0 && t(`${K}.top.costlier-share`, { pct: pct(top.share) }));
}

function fullRow([talk, next]: readonly LongTalk[], { t, privacy }: UsageCtx): Body | null {
  if (!talk) return null;
  const name = privacy.input(talk.name);
  const used = t(autoLine(t, talk.basis) === null ? `${K}.full.used-model` : `${K}.full.used`, { n: usedName(talk.basis.max), pct: pct(talk.share) });
  const then = next && t(`${K}.full.next`, { name: cut(privacy.input(next.name)), full: contextText(t, pct(next.share), next.basis) });
  const links = [{ label: t(`${K}.full.link`), path: fullPath(talk.sessionId) }];
  const button = { label: t(`${K}.read-history`), path: historyPath(talk.sessionId, null) };
  return talk.stage === null
    ? { why: t(`${K}.roomy`), detail: { head: t(`${K}.full.head-roomy`), todo: used, say: name, button, more: then ? { lead: then, links } : undefined } }
    : { why: name, detail: { head: t(`${K}.full.head`), todo: t(`${K}.full.todo`), say: name, button, more: { lead: join(used, then), links } } };
}

/** 비교할 수 없으면 null. */
function weekChange({ weight, prevWeight }: WeekUsage): number | null {
  return prevWeight === null || prevWeight === 0 ? null : Math.round((weight / prevWeight - 1) * 100);
}

function weekRow(week: WeekUsage, blocked: WeekBlocked | null, { t, privacy }: UsageCtx): Body | null {
  if (week.weight <= 0) return null;
  const change = weekChange(week);
  const size = Math.abs(change ?? 0);
  const way = change === null ? null : size < 5 ? 'same' : change < 0 ? 'less' : 'more';
  const [why, head] = way === null ? [fmtToken(week.weight), t(`${K}.week.head`)]
    : way === 'same' ? [t(`${K}.week.why-same`), t(`${K}.week.head-same`)]
      : way === 'less' ? [size < 20 ? t(`${K}.week.why-bit-less`) : t(`${K}.week.why-less`), t(`${K}.week.head-less`)]
        : [size < 20 ? t(`${K}.week.why-bit-more`) : t(`${K}.week.why-more`), t(`${K}.week.head-more`)];
  const stuck = change === null ? null : blockedText(blocked, way, t);
  const [project] = week.projects;
  const most = project && t(`${K}.week.project`, { name: privacy.project(project.aliasNo, project.name) });
  const changed = way === 'less' ? t(`${K}.week.down`, { pct: size }) : way === 'more' ? t(`${K}.week.up`, { pct: size }) : null;
  const summary = way === 'less' ? t(`${K}.week.copy-less`, { pct: size }) : way === 'more' ? t(`${K}.week.copy-more`, { pct: size }) : head;
  const lead = join(changed, most);
  return {
    why,
    detail: {
      head,
      todo: stuck ?? undefined,
      bars: { values: week.days.map((d) => d.weight), label: t(`${K}.week.bars`), from: t(`${K}.week.monday`), to: t(`${K}.week.sunday`) },
      button: { label: t(`${K}.week.button`), copy: join(summary, stuck, most) },
      more: lead ? { lead } : undefined,
    },
  };
}

function blockedText(blocked: WeekBlocked | null, way: 'same' | 'less' | 'more' | null, t: T): string | null {
  const { count = null, prev = null } = blocked ?? {};
  if (count === null || prev === null || count === prev) return null;
  const vars = { prev, count };
  return count < prev
    ? way === 'less' ? t(`${K}.week.blocked-also-less`, vars) : t(`${K}.week.blocked-less`, vars)
    : way === 'more' ? t(`${K}.week.blocked-also-more`, vars) : t(`${K}.week.blocked-more`, vars);
}

/** 막힌 쪽을 말한다. 막힌 것이 없으면 주간이다. */
function limitRow(q: QuotaInput, { t, locale, now }: UsageCtx): Body | null {
  const key = q.bind ?? (q.week || q.weekState === 'reset' ? 'week' : 'five');
  // 들고 있던 값이면 그사이 다시 찼을 수 있다.
  const window = q[key] && q[key].resetsAt > now ? q[key] : null;
  const name = key === 'week' ? t(`${K}.limit.week`) : t(`${K}.limit.five`);
  const rowName = key === 'week' ? t(`${K}.limit.name`) : name;
  if (!window) return q[key] || q[key === 'week' ? 'weekState' : 'fiveState'] === 'reset' ? { name: rowName, why: t(`${K}.limit.why-refilled`), detail: { head: t(`${K}.limit.head-refilled`, { name }) } } : null;
  const used = Math.round(window.pct);
  const full = window.status === 'rejected';
  const nearly = window.status === 'allowed_warning' || used >= NEARLY_FULL;
  const old = q.observedAt !== null && now - q.observedAt > STALE_MS;
  const vars = { pct: used, at: resetLabel(window.resetsAt, now, locale, t) };
  const other = key === 'week' ? q.five : q.week;
  return {
    name: rowName,
    why: full ? t(`${K}.limit.why-full`) : nearly ? t(`${K}.limit.why-nearly`) : t(`${K}.roomy`),
    detail: {
      head: full ? t(`${K}.limit.head-full`, { name }) : nearly ? t(`${K}.limit.head-nearly`, { name }) : t(`${K}.limit.head-roomy`, { name }),
      todo: full ? t(`${K}.limit.back`, vars) : old ? t(`${K}.limit.used-at-least`, vars) : t(`${K}.limit.used`, vars),
      more: other ? { lead: t(`${K}.limit.other`, { name: key === 'week' ? t(`${K}.limit.five`) : t(`${K}.limit.week`), pct: Math.round(other.pct) }) } : undefined,
    },
  };
}

/** 고르는 창도 기다리는 상태가 같다. 허락을 묻는 것과는 도구로 가른다. */
function stateText({ state, tool }: ToolCall, t: T): string {
  switch (state) {
    case 'asking': return tool === 'AskUserQuestion' ? t(`${K}.requests.question`) : t(`${K}.requests.asking`);
    case 'failed': return t(`${K}.requests.failed`);
    case 'running': return t(`${K}.requests.running`);
    case 'done': return t(`${K}.requests.done`);
  }
}

const callLines = (rows: readonly ToolCall[], { t, privacy }: Pick<UsageCtx, 't' | 'privacy'>): UsageDetail['calls'] =>
  rows.map((c) => ({ id: c.id, name: callText(c, privacy.masked, t), why: stateText(c, t), path: historyPath(c.sessionId, c.turnId) }));

function toolFailuresRow({ tool, calls }: NonNullable<UsageData['ofTool']>, { t, privacy }: UsageCtx): Body | undefined {
  if (calls === undefined) return undefined;
  const why = t(`${K}.requests.why`);
  const name = toolName(tool);
  if (calls === null) return { why, detail: { head: t(`${K}.failed`), retry: true, more: { lead: t(`${K}.requests.tool-only`, { name }), failedOnly: true } } };
  if (calls.failed === 0) return { why, detail: { head: t(`${K}.requests.tool-none`, { name }), more: { lead: t(`${K}.requests.tool-only`, { name }), failedOnly: true } } };
  return {
    why,
    detail: {
      head: t(`${K}.requests.tool-head`, { name }),
      todo: t(`${K}.requests.todo`),
      calls: callLines(calls.rows, { t, privacy }),
      more: { lead: t(calls.failed > calls.rows.length ? `${K}.requests.tool-count-last` : `${K}.requests.tool-count`, { failed: fmt(calls.failed), shown: calls.rows.length }), failedOnly: true },
    },
  };
}

function requestsRow(calls: ToolCallsResponse, failedUnread: boolean, { t, privacy }: UsageCtx): Body | null {
  if (calls.total === 0) return null;
  const why = t(`${K}.requests.why`);
  if (failedUnread) return { why, detail: { head: t(`${K}.failed`), retry: true, more: { lead: t(`${K}.requests.count`, { total: fmt(calls.total) }), failedOnly: true } } };
  return {
    why,
    detail: {
      head: calls.lastFailed ? t(`${K}.requests.head`, { what: callKind(calls.lastFailed.tool, t) }) : t(`${K}.requests.head-none`),
      todo: t(`${K}.requests.todo`),
      calls: callLines(calls.rows, { t, privacy }),
      more: calls.failed > 0
        ? { lead: t(`${K}.requests.count-failed`, { total: fmt(calls.total), failed: fmt(calls.failed) }), failedOnly: true }
        : { lead: t(`${K}.requests.count`, { total: fmt(calls.total) }) },
    },
  };
}
