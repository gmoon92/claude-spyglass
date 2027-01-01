/**
 * components/panels/LastWeekPanel.tsx — 지난주에 한 일(T18)
 *
 * 쓴 양, 많이 쓴 프로젝트, 많이 불린 문서와 놓친 문서, 거듭 막힌 곳. 먼저 온 묶음부터 채운다.
 * 읽기와 복사하는 글은 features/weekly 의 것이다. 줄을 누르면 그 문서나 그 대화가 열린다.
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { sessionPath } from '../../app/browse-route';
import { docDetailPath } from '../../features/docs-health/doc-detail-model';
import { missedOf, useLastWeek, useWeekBlocked, useWeekUsage, weekDocs } from '../../features/weekly/weekly-data';
import { compareText, shareText, summaryText, weekLabel } from '../../features/weekly/weekly-text';
import { useDocsHealth } from '../../lib/docs-health-api';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { usedName } from '../picture/words';
import { LoadFailed } from '../LoadFailed';

const ROWS = 3;
const COPIED_MS = 1600;

interface Row { key: string; name: string; value: string; to?: string }

export function LastWeekPanel(): ReactElement {
  const { t, i18n } = useTranslation();
  const alias = usePrivacyAlias();
  const week = useLastWeek();
  const health = useDocsHealth({ from: week.from, to: week.to });
  const [usage, usageAgain] = useWeekUsage(week);
  const [blocked, blockedAgain] = useWeekBlocked(week);
  const [said, setSaid] = useState<'copied' | 'copy-failed' | null>(null);
  useEffect(() => {
    if (!said) return undefined;
    const id = setTimeout(() => setSaid(null), COPIED_MS);
    return () => clearTimeout(id);
  }, [said]);

  const docsFailed = health.status === 'unreadable';
  const docs = health.data ? weekDocs(health.data) : docsFailed ? null : undefined;
  const settled = docs !== undefined && usage !== undefined && blocked !== undefined;
  // 셋 다 못 읽었으면 묶음마다 같은 말을 되풀이하지 않는다.
  if (docs === null && usage === null && blocked === null) {
    return <div className="panel-say"><LoadFailed onRetry={() => { health.refresh(); usageAgain(); blockedAgain(); }} /></div>;
  }
  if (usage && usage.weight === 0) return <p className="panel-say">{t('ui:panels.week-none')}</p>;

  const copy = (): void => {
    const period = weekLabel(week, i18n.language || undefined);
    const text = summaryText({ period, docs: docs ?? null, usage: usage ?? null, blocked: blocked ?? null, projectName: alias.project }, t);
    navigator.clipboard.writeText(text).then(() => setSaid('copied'), () => setSaid('copy-failed'));
  };

  return (
    <>
      <Group title={t('ui:weekly.used')} read={usage} again={usageAgain}>
        {usage ? <div className="panel-pair"><b>{usedName(usage.weight)}</b><small>{compareText(usage, t)}</small></div> : null}
      </Group>
      <Rows title={t('ui:weekly.projects')} read={usage} again={usageAgain} none={t('ui:panels.week-none')}
        rows={usage?.projects.map((p) => ({ key: p.name, name: alias.project(p.aliasNo, p.name), value: shareText(p.weight, usage.weight) }))} />
      <Rows title={t('ui:weekly.called')} read={docs} again={health.refresh} none={t('ui:weekly.called-none')}
        rows={docs?.called.map((d) => ({ key: String(d.id), name: d.name, value: t('ui:panels.times', { n: d.turns }), to: docDetailPath(d.id) }))} />
      <Rows title={t('ui:weekly.missed')} read={docs} again={health.refresh} none={t('ui:weekly.missed-none')}
        rows={docs?.missed.map((d) => ({ key: String(d.id), name: d.name, value: t('ui:panels.times', { n: missedOf(d) }), to: docDetailPath(d.id) }))} />
      <Rows title={t('ui:tool-stats.blocked-title')} read={blocked} again={blockedAgain} none={t('ui:tool-stats.blocked-none')}
        rows={blocked?.map((r) => ({ key: `${r.sessionId} ${r.tool} ${r.firstTurnId}`, name: r.tool, value: t('ui:panels.times', { n: r.streak }), to: sessionPath(r.sessionId) }))} />
      <button type="button" className="panel-do" disabled={!settled} onClick={copy}>{t('ui:panels.week-copy')}</button>
      <small role="status">{said ? t(said === 'copied' ? 'ui:weekly.copied' : 'ui:weekly.copy-failed') : null}</small>
    </>
  );
}

/** read 가 undefined 면 읽는 중, null 이면 못 읽음. */
function Group({ title, read, again, children }: { title: string; read: unknown; again: () => void; children: ReactNode }): ReactElement {
  return (
    <section className="panel-group" aria-busy={read === undefined || undefined}>
      <h3>{title}</h3>
      {read === null ? <LoadFailed onRetry={again} /> : children}
    </section>
  );
}

function Rows({ rows, none, ...group }: { title: string; read: unknown; again: () => void; rows: Row[] | undefined; none: string }): ReactElement {
  return (
    <Group {...group}>
      {rows?.length === 0 ? <small>{none}</small> : (
        <ul>
          {rows?.slice(0, ROWS).map(({ key, name, value, to }) => (
            <li key={key} className="panel-pair">{to ? <Link to={to}>{name}</Link> : <span>{name}</span>}<small>{value}</small></li>
          ))}
        </ul>
      )}
    </Group>
  );
}
