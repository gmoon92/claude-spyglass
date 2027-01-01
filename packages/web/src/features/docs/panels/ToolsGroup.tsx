/**
 * features/docs/panels/ToolsGroup.tsx — 도구마다의 실패와 걸린 시간(최근 30일)
 *
 * 묶음을 펴면 도구, 도구를 펴면 실패한 요청과 쓴 요청이 나온다.
 * 호출 흐름: AgainPanel → <ToolsGroup/> → /api/tool-stats → groupTools. 펴면 /api/tool-stats/turns.
 */
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ToolTurn } from '@spyglass/types';
import { LoadFailed } from '../../../components/LoadFailed';
import { PanelFold } from '../../../components/panels/PanelFold';
import { PanelMenu } from '../../../components/panels/PanelMenu';
import { fmt, fmtToken, formatDuration } from '../../../lib/formatters';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { useKept, viewKey } from '../../../stores/view-store';
import type { ToolStatRow } from '../../dashboard/tool-stats-sort';
import { cutAt } from '../cut-at';
import { failRate, groupTools, shortTool, TOOL_ORDERS, type SourcedTool, type ToolGroup, type ToolOrder } from './tool-groups';
import { TurnLinks } from './TurnLinks';

const MONTH_MS = 30 * 24 * 60 * 60_000;
/** 서버가 한 번에 주는 요청의 수. */
const TURNS = 50;
const SHOWN = 8;
/** 고른 차례는 다음에도 그대로다. */
const ORDER_VIEW = viewKey('docs-tools-order');

/** 토큰은 기록에 없는 도구가 많다. 0이면 안 쓴 것이 아니라 모르는 것이라 적지 않는다. */
const hasTokens = (r: ToolStatRow): boolean => (r.total_tokens ?? 0) > 0;

const percent = (share: number): string => `${share > 0 && share < 0.01 ? '<1' : Math.round(share * 100)}%`;

export function ToolsGroup(): ReactElement {
  const { t } = useTranslation();
  const [path] = useState(() => `/api/tool-stats?from=${Date.now() - MONTH_MS}`);
  const { value, failed, again } = useLiveRead<ToolStatRow[]>(path);
  const [order = 'fails', putOrder] = useKept<ToolOrder>(ORDER_VIEW);
  const orders: readonly ToolOrder[] = value && !value.some(hasTokens) ? TOOL_ORDERS.filter((o) => o !== 'tokens') : TOOL_ORDERS;
  const by = order && orders.includes(order) ? order : 'fails';
  const groups = useMemo(() => value && groupTools(value, by), [value, by]);
  return (
    <section className="panel-group" aria-busy={(!value && !failed) || undefined}>
      <h3 className="panel-pair">
        {t('ui:docs-panels.tools-title')}
        <PanelMenu
          className="panel-more" align="end" label={t('ui:docs-panels.tools-order')} icon={t(`ui:docs-panels.order-${by}`)}
          items={orders.map((o) => ({ key: o, name: t(`ui:docs-panels.order-${o}`), one: true, checked: o === by, pick: () => putOrder(o) }))}
        />
      </h3>
      <small>{t('ui:docs-panels.tools-what')}</small>
      {failed ? <LoadFailed onRetry={again} /> : null}
      {groups?.length === 0 ? <p className="panel-say">{t('ui:docs-panels.tools-none')}</p> : null}
      {groups?.map((g) => <PanelFold key={g.key} name={g.name ?? t(`ui:docs-panels.tools-${g.key}`)} value={failWords(t, g.failures / g.calls)}><Tools group={g} order={by} /></PanelFold>)}
    </section>
  );
}

const failWords = (t: (key: string, vars?: Record<string, unknown>) => string, share: number): string => t('ui:docs-panels.fail-rate', { percent: percent(share) });

function Tools({ group: { tools }, order }: { group: ToolGroup; order: ToolOrder }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const [all, setAll] = useState(false);
  const shown = all ? tools.length : cutAt(tools.length, SHOWN);
  const valueOf = (r: SourcedTool): string | null => (order === 'fails' ? failWords(t, failRate(r)) : order === 'time' ? timeWords(t, r.p50_duration_ms) : hasTokens(r) ? fmtToken(r.total_tokens) : null);
  return (
    <>
      {tools.slice(0, shown).map((r) => <PanelFold key={r.tool_name} name={hide.path(shortTool(r.tool_name))} value={valueOf(r)}><Tool tool={r} /></PanelFold>)}
      {tools.length > shown ? <button type="button" className="panel-more" onClick={() => setAll(true)}>{t('ui:again.hits-more', { n: tools.length - shown })}</button> : null}
    </>
  );
}

const timeWords = (t: (key: string) => string, ms: number | undefined): string => (ms ? formatDuration(ms) : t('ui:docs-panels.time-none'));

function Tool({ tool: r }: { tool: SourcedTool }): ReactElement {
  const { t } = useTranslation();
  const facts: [string, string][] = [
    ['calls', fmt(r.call_count)], ['failures', fmt(r.error_count)], ['usual', timeWords(t, r.p50_duration_ms)], ['slow', timeWords(t, r.p95_duration_ms)],
  ];
  if (hasTokens(r)) facts.push(['tokens', fmt(r.total_tokens)]);
  return (
    <>
      {facts.map(([key, value]) => <div key={key} className="panel-pair"><span>{t(`ui:docs-panels.tool-${key}`)}</span><b>{value}</b></div>)}
      {(r.error_count ?? 0) > 0 ? <PanelFold name={t('ui:docs-panels.turns-failed')}><Turns tool={r.tool_name} failed /></PanelFold> : null}
      <PanelFold name={t('ui:docs-panels.turns-used')}><Turns tool={r.tool_name} /></PanelFold>
    </>
  );
}

function Turns({ tool, failed }: { tool: string; failed?: boolean }): ReactElement | null {
  const { t } = useTranslation();
  const read = useLiveRead<ToolTurn[]>(`/api/tool-stats/turns?${new URLSearchParams({ tool, ...(failed && { failed: '1' }) })}`);
  if (read.failed) return <LoadFailed onRetry={read.again} />;
  if (!read.value) return null;
  return read.value.length > 0 ? <TurnLinks turns={read.value} cut={read.value.length === TURNS} /> : <small>{t('ui:docs-detail.ask-gone')}</small>;
}
