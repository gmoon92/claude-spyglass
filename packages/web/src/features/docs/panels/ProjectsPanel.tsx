/**
 * features/docs/panels/ProjectsPanel.tsx — 열어 둔 문서가 프로젝트마다 얼마나 사용됐나
 *
 * 안 사용된 때가 많은 프로젝트부터. 펴면 그 프로젝트에서 안 사용된 요청이 나온다.
 * 프로젝트를 모르는 대화의 것은 이름이 '' 인 한 줄로 온다. 규칙이 없다는 말은 하지 않는다.
 * 규칙이 없다는 글은 그 프로젝트 아래에 적고, 모든 프로젝트에 없으면 맨 아래에 한 번만 적는다.
 * 호출 흐름: components/panels/list → <ProjectsPanel/> → /api/docs-health/docs/:id/projects. 펴면 /asks.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { DocAsks } from '@spyglass/types';
import { LoadFailed } from '../../../components/LoadFailed';
import { PanelFold } from '../../../components/panels/PanelFold';
import { PanelRead } from '../../../components/panels/PanelRead';
import { parseDocProjects, type ProjectCompareRow } from '../../../lib/docs-health-cases-api';
import { useDocsHealth } from '../../../lib/docs-health-api';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { useLocalDay } from '../../../lib/use-local-day';
import { openDoc } from './open-doc';
import { TurnLinks } from './TurnLinks';

export function ProjectsPanel(): ReactElement {
  const { t } = useTranslation();
  const id = openDoc(useLocation().pathname);
  const day = useLocalDay();
  if (id === null) return <p className="panel-say">{t('ui:docs-panels.projects-pick')}</p>;
  return (
    <PanelRead<unknown> key={id} path={`/api/docs-health/docs/${id}/projects`} moves={day} empty={t('ui:docs-panels.projects-one')}>
      {(raw) => {
        const rows = (parseDocProjects(raw) ?? []).filter((r) => r.called + r.rule_miss > 0);
        return rows.length > 1 ? <Projects id={id} rows={rows.sort((a, b) => b.rule_miss - a.rule_miss || b.called - a.called)} /> : null;
      }}
    </PanelRead>
  );
}

function Projects({ id, rows }: { id: number; rows: ProjectCompareRow[] }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  const { data: health } = useDocsHealth({}, 'docs');
  const known = rows.filter((r) => r.project !== '');
  const noneHasRule = known.length > 0 && known.every((r) => r.has_rule === false);
  return (
    <>
      {rows.map((r) => {
        const name = r.project === '' ? t('ui:docs-panels.projects-unknown') : hide.project(health?.project_alias_no?.[r.project], r.project);
        const value = r.rule_miss > 0 ? t('ui:docs-panels.projects-missed', { of: r.called + r.rule_miss, n: r.rule_miss, count: r.called + r.rule_miss }) : t('ui:docs-panels.projects-used', { n: r.called, count: r.called });
        const lacks = r.project !== '' && r.has_rule === false && !noneHasRule ? <small>{t('ui:docs-panels.projects-no-rule')}</small> : null;
        return r.rule_miss > 0
          ? <PanelFold key={r.project} name={name} value={value}>{lacks}<Missed id={id} project={r.project} /></PanelFold>
          : <div key={r.project} className="panel-fold"><div className="panel-pair"><span>{name}</span><small>{value}</small></div>{lacks}</div>;
      })}
      {noneHasRule ? <p className="panel-say">{t('ui:docs-panels.projects-no-rules')}</p> : null}
    </>
  );
}

function Missed({ id, project }: { id: number; project: string }): ReactElement | null {
  const { value, failed, again } = useLiveRead<DocAsks>(`/api/docs-health/docs/${id}/asks`, undefined, useLocalDay());
  if (failed) return <LoadFailed onRetry={again} />;
  return value && <TurnLinks turns={value.missed.filter((a) => (a.project ?? '') === project)} cut={false} />;
}
