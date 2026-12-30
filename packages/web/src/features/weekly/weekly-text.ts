/**
 * features/weekly/weekly-text.ts — 주간 요약의 글: 기간·그 전주 대비·[요약 복사]
 *
 * 복사하는 글에는 세션 제목과 오류 원문을 넣지 않는다. 프로젝트 이름은 화면과 같은 가리기 별칭을 받는다.
 */
import type { LastWeek } from '../../../../types/src/week';
import { rateRatio, type DocHealthRow } from '../../lib/docs-health-api';
import { fmtToken } from '../../lib/formatters';
import type { BlockedRun } from '../meta-docs/blocked-runs';
import { missedOf, type WeekUsage } from './weekly-data';

const K = 'ui:weekly';
type T = (key: string, vars?: Record<string, unknown>) => string;

export function weekLabel(week: LastWeek, lang: string | undefined): string {
  const fmt = new Intl.DateTimeFormat(lang, { month: 'long', day: 'numeric' });
  return `${fmt.format(week.from)} ~ ${fmt.format(week.to)}`;
}

export function compareText(usage: WeekUsage, t: T): string {
  if (usage.prevWeight === null) return t(`${K}.compare-later`);
  if (usage.prevWeight === 0) return t(`${K}.compare-none`);
  const pct = Math.round((usage.weight / usage.prevWeight - 1) * 100);
  if (pct === 0) return t(`${K}.compare-same`);
  return pct > 0 ? t(`${K}.compare-more`, { pct }) : t(`${K}.compare-less`, { pct: -pct });
}

/** 프로젝트가 그 주에 차지한 비율. 분모는 프로젝트를 모르는 사용량까지 더한 전체다. */
export function shareText(weight: number, total: number): string {
  const pct = Math.round((weight / total) * 100);
  return pct > 0 ? `${pct}%` : '<1%';
}

function rateText(doc: DocHealthRow, t: T): string {
  const r = rateRatio(doc.rate);
  if (r.kind === 'rate') return `, ${t('ui:docs-health.judge.rate.label')} ${Math.round(r.rate * 100)}%`;
  if (r.kind === 'count') return `, ${t('ui:docs-health.judge.rate.label')} ${t('ui:docs-health.ratio.cases', { count: r.total, needed: r.needed })}`;
  return '';
}

export interface SummaryParts {
  period: string;
  /** 읽지 못한 것은 null — 빈 것처럼 적지 않는다. */
  docs: { called: DocHealthRow[]; missed: DocHealthRow[] } | null;
  usage: WeekUsage | null;
  blocked: BlockedRun[] | null;
  projectName: (aliasNo: number | null, name: string) => string;
}

export function summaryText({ period, docs, usage, blocked, projectName }: SummaryParts, t: T): string {
  const section = (title: string, rows: string[] | null | undefined, none: string): string =>
    [title, ...(rows ? (rows.length ? rows : [none]) : [t('ui:load-failed.message')]).map((r) => `- ${r}`)].join('\n');
  return [
    `${t(`${K}.title`)} (${period}, ${t(`${K}.this-mac`)})`,
    section(t(`${K}.called`), docs?.called.map((d) => `${d.name}: ${t('ui:docs-health.catalog.col-turns')} ${d.turns}${rateText(d, t)}`), t(`${K}.called-none`)),
    section(t(`${K}.missed`), docs?.missed.map((d) => `${d.name}: ${t(`${K}.missed-count`)} ${missedOf(d)}${rateText(d, t)}`), t(`${K}.missed-none`)),
    section(t(`${K}.used`), usage && [`${fmtToken(usage.weight)}, ${compareText(usage, t)}`, t(`${K}.saved`, { tokens: fmtToken(usage.cacheReadTokens) })], ''),
    section(t(`${K}.projects`), usage?.projects.map((p) => `${projectName(p.aliasNo, p.name)} ${shareText(p.weight, usage.weight)}`), t('ui:empty-state.no-records')),
    section(t('ui:tool-stats.blocked-title'), blocked?.map((r) => {
      const what = t('ui:tool-stats.blocked-row', { tool: r.tool, count: r.streak });
      return r.cause ? `${what} (${t(`session:session-detail.friction.remedy.${r.cause.kind}.label`)})` : what;
    }), t('ui:tool-stats.blocked-none')),
  ].join('\n\n').replaceAll('\u200b', ''); // 화면 줄바꿈용 폭 없는 공백은 뺀다
}
