/**
 * features/weekly/WeeklyView.tsx — 주간 요약 화면(/weekly)
 *
 * 순서: 많이 불린 문서 · 놓친 문서 → 쓴 양(그 전주 대비·하루 7개) · 많이 쓴 프로젝트 · 아낀 것 → 막힌 곳 3개(까닭과 할 일).
 * 세 조회를 나란히 읽고, 먼저 온 칸부터 채운다. 칸 크기는 처음부터 같다(weekly.css).
 *
 * 호출 흐름: app/App.tsx → WeeklyView → weekly-data(읽기) · weekly-text(복사하는 글)
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { USAGE_PATH } from '../../app/app-mode-route';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { Chevron } from '../../components/design-system/icons/Chevron';
import { LoadFailed } from '../../components/LoadFailed';
import { Skeleton, SkeletonText } from '../../components/Skeleton';
import { docPathOf, rateRatio, useDocsHealth, type DocHealthRow } from '../../lib/docs-health-api';
import { fmtToken } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { splitUnit } from '../dashboard/UsageInsights';
import { docDetailPath } from '../docs-health/doc-detail-model';
import { DocKindTag, RatioText } from '../docs-health/parts';
import { BlockedRow } from '../meta-docs/BlockedRow';
import type { BlockedRun } from '../meta-docs/blocked-runs';
import { FrictionRemedy } from '../session-detail/FrictionRemedy';
import { WEEKLY_DOC_ROWS, markWeekSeen, missedOf, useLastWeek, useWeekBlocked, useWeekUsage, weekDocs, type WeekUsage } from './weekly-data';
import { compareText, shareText, summaryText, weekLabel } from './weekly-text';

const K = 'ui:weekly';
const COPIED_MS = 1500;
const BLOCKED_ROWS = 3;

function Card({ title, tip, side, busy, className = '', children }: {
  title: string; tip?: string; side?: ReactNode; busy: boolean; className?: string; children: ReactNode;
}): ReactElement {
  return (
    <section className={`home-card ${className}`} aria-label={title} aria-busy={busy || undefined}>
      <header className="home-card-head">
        <h2 className="home-card-title" data-tip={tip}>{title}</h2>
        {side}
      </header>
      {children}
    </section>
  );
}

function DocCard({ title, tip, countLabel, docs, count, failed, onRetry, none }: {
  title: string; tip: string; countLabel: string; docs: DocHealthRow[] | undefined; count: (d: DocHealthRow) => number;
  failed: boolean; onRetry: () => void; none: string;
}): ReactElement {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  let body: ReactElement;
  if (failed) body = <p className="home-card-empty"><LoadFailed onRetry={onRetry} /></p>;
  else if (!docs) {
    body = (
      <ul className="weekly-doc-list" aria-hidden="true">
        {Array.from({ length: WEEKLY_DOC_ROWS }, (_, i) => <li key={i} className="weekly-doc"><SkeletonText width={160} /><SkeletonText width={24} /><SkeletonText width={36} /></li>)}
      </ul>
    );
  } else if (docs.length === 0) body = <p className="home-card-empty">{none}</p>;
  else {
    body = (
      <ul className="weekly-doc-list">
        {docs.map((d) => (
          <li key={d.id} {...copyTarget({ path: docPathOf(d) }, masked)}>
            <Link className="weekly-doc" to={docDetailPath(d.id)}>
              <span className="weekly-doc-name"><DocKindTag kind={d.kind} iconOnly /><span>{d.name}</span></span>
              <b className="data-num">{count(d)}</b>
              <RatioText r={rateRatio(d.rate)} />
            </Link>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Card title={title} tip={tip} busy={!docs && !failed} className="weekly-docs">
      <div className="weekly-doc weekly-doc-cols" aria-hidden={!docs?.length || undefined}>
        <span>{t('ui:docs-health.catalog.col-doc')}</span>
        <span>{countLabel}</span>
        <span data-tip={t('ui:docs-health.judge.rate.label-tip')}>{t('ui:docs-health.judge.rate.label')}</span>
      </div>
      <div className="weekly-doc-body">{body}</div>
    </Card>
  );
}

function UsedCard({ usage, onRetry }: { usage: WeekUsage | null | undefined; onRetry: () => void }): ReactElement {
  const { t, i18n } = useTranslation();
  const lang = i18n.language || undefined;
  const dateFmt = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric' });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: 'short' });
  const max = Math.max(0, ...(usage?.days ?? []).map((d) => d.weight));
  const [n, unit] = splitUnit(fmtToken(usage?.weight));
  return (
    <Card title={t(`${K}.used`)} tip={t('ui:help.glossary.usage-weight.desc')} busy={usage === undefined} className="weekly-used">
      {usage === null ? <p className="home-card-empty"><LoadFailed onRetry={onRetry} /></p> : (
        <>
          <div className="usage-number">
            <strong className="usage-weight">
              {usage ? <>{n}{unit ? <span className="usage-weight-unit">{unit}</span> : null}</> : <Skeleton className="usage-weight-sk" />}
            </strong>
            <span className={usage?.prevWeight ? 'usage-compare' : 'usage-compare usage-compare--none'}>
              <b>{usage ? compareText(usage, t) : <Skeleton variant="line-lg" width={120} />}</b>
              <small>{usage?.prevWeight ? t(`${K}.prev`, { weight: fmtToken(usage.prevWeight) }) : ' '}</small>
            </span>
          </div>
          <div className="weekly-days">
            {(usage?.days ?? Array.from({ length: 7 }, () => null)).map((d, i) => {
              const date = d ? dateFmt.format(d.dayStart) : '';
              const tip = !d ? undefined : d.weight > 0
                ? t('ui:usage-insights.day-tip', { date, weight: fmtToken(d.weight) })
                : t('ui:usage-insights.day-empty', { date });
              return (
                <span key={i} className="weekly-day" data-tip={tip} aria-label={tip}>
                  <span className="usage-day"><span className="usage-day-bar" style={{ height: `${d && max > 0 ? Math.round((d.weight / max) * 100) : 0}%` }} /></span>
                  <small aria-hidden="true">{d ? weekday.format(d.dayStart) : ' '}</small>
                </span>
              );
            })}
          </div>
        </>
      )}
    </Card>
  );
}

function ProjectCard({ usage, onRetry }: { usage: WeekUsage | null | undefined; onRetry: () => void }): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  return (
    <Card title={t(`${K}.projects`)} tip={t(`${K}.projects-tip`)} busy={usage === undefined} className="weekly-projects">
      {usage === null ? <p className="home-card-empty"><LoadFailed onRetry={onRetry} /></p> : (
        <>
          <ol className="model-bars">
            {usage ? usage.projects.map((p) => (
              <li key={p.name} className="model-bar-row" data-tip={fmtToken(p.weight)}>
                <span className="weekly-project-name">{pa.project(p.aliasNo, p.name)}</span>
                <span className="model-bar-track" aria-hidden="true"><span className="model-bar-fill" style={{ width: `${Math.max(1, (p.weight / usage.weight) * 100)}%` }} /></span>
                <b className="data-num">{shareText(p.weight, usage.weight)}</b>
              </li>
            )) : [0, 1, 2].map((i) => <li key={i} className="model-bar-row"><Skeleton width={72} /><Skeleton variant="bar" /><Skeleton width={36} /></li>)}
          </ol>
          <p className="weekly-saved" data-tip={t(`${K}.saved-tip`)}>
            {usage ? t(`${K}.saved`, { tokens: fmtToken(usage.cacheReadTokens) }) : <SkeletonText width={220} />}
          </p>
        </>
      )}
    </Card>
  );
}

function BlockedCard({ runs, onRetry }: { runs: BlockedRun[] | null | undefined; onRetry: () => void }): ReactElement {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  let body: ReactElement;
  if (runs === null) body = <p className="home-card-empty"><LoadFailed onRetry={onRetry} /></p>;
  else if (runs === undefined) {
    body = (
      <ul className="blocked-list" aria-hidden="true">
        {Array.from({ length: BLOCKED_ROWS }, (_, i) => (
          <li key={i} className="blocked-row"><div className="blocked-row-text"><b><SkeletonText width={180} /></b><span className="blocked-row-where"><SkeletonText width={260} /></span><span className="weekly-remedy"><SkeletonText width={72} /></span></div></li>
        ))}
      </ul>
    );
  } else if (runs.length === 0) body = <p className="home-card-empty">{t('ui:tool-stats.blocked-none')}</p>;
  else {
    body = (
      <ul className="blocked-list">
        {runs.map((run) => (
          <BlockedRow key={`${run.sessionId}-${run.tool}-${run.firstTurnId}`} run={run}>
            {run.cause ? (
              <details className="weekly-remedy">
                <summary><Chevron className="ds-chevron" size={10} aria-hidden="true" />{t(`${K}.remedy`)}</summary>
                <FrictionRemedy cause={run.cause} streak={run.streak} masked={masked} />
              </details>
            ) : null}
          </BlockedRow>
        ))}
      </ul>
    );
  }
  return (
    <Card title={t('ui:tool-stats.blocked-title')} tip={t(`${K}.blocked-tip`)} busy={runs === undefined} className="weekly-blocked">
      <div className="weekly-blocked-body">{body}</div>
    </Card>
  );
}

export function WeeklyView(): ReactElement {
  const { t, i18n } = useTranslation();
  const pa = usePrivacyAlias();
  const week = useLastWeek();
  const health = useDocsHealth({ from: week.from, to: week.to });
  const [usage, rereadUsage] = useWeekUsage(week);
  const [blocked, rereadBlocked] = useWeekBlocked(week);
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => markWeekSeen(week), [week]);
  useEffect(() => {
    if (!copied) return undefined;
    const id = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);

  const docs = health.data ? weekDocs(health.data) : undefined;
  const docsFailed = health.status === 'unreadable';
  const period = weekLabel(week, i18n.language || undefined);
  const settled = (docs !== undefined || docsFailed) && usage !== undefined && blocked !== undefined;
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(summaryText({ period, docs: docs ?? null, usage: usage ?? null, blocked: blocked ?? null, projectName: pa.project }, t));
      setCopied('copied');
    } catch {
      setCopied('failed');
    }
  };
  const docCard = { docs: docs?.called, failed: docsFailed, onRetry: health.refresh };

  return (
    <main className="right-panel weekly" data-testid="weekly-main" tabIndex={-1}>
      <header className="home-heading">
        <div className="home-heading-title">
          <h1 className="screen-title">{t(`${K}.title`)}</h1>
          <span className="home-heading-sub data-num">{period}</span>
          <span className="home-heading-sub" data-tip={t(`${K}.this-mac-tip`)}>{t(`${K}.this-mac`)}</span>
        </div>
        <div className="home-heading-tools">
          <span className="weekly-copied" role="status">{copied === 'copied' ? t(`${K}.copied`) : copied === 'failed' ? t(`${K}.copy-failed`) : ''}</span>
          <button type="button" className="home-tool-btn" disabled={!settled} onClick={() => void copy()}><ShellIcon name="copy" />{t(`${K}.copy`)}</button>
          <Link className="home-tool-btn" to={USAGE_PATH}><ShellIcon name="arrow-left" />{t('ui:window.usage')}</Link>
        </div>
      </header>
      <div className="weekly-cols">
        <DocCard {...docCard} title={t(`${K}.called`)} tip={t('ui:docs-health.catalog.col-turns-tip')} countLabel={t('ui:docs-health.catalog.col-turns')} count={(d) => d.turns} none={t(`${K}.called-none`)} />
        <DocCard
          {...docCard}
          docs={docs?.missed}
          title={t(`${K}.missed`)}
          tip={t(`${K}.missed-tip`)}
          countLabel={t(`${K}.missed-count`)}
          count={missedOf}
          none={health.data?.rules.length === 0 ? t('ui:docs-health.strip.fix-none-tip') : t(`${K}.missed-none`)}
        />
      </div>
      <div className="weekly-cols">
        <UsedCard usage={usage} onRetry={rereadUsage} />
        <ProjectCard usage={usage} onRetry={rereadUsage} />
      </div>
      <BlockedCard runs={blocked} onRetry={rereadBlocked} />
    </main>
  );
}
