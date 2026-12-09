/**
 * features/browse/ProjectScopeHint.tsx — 프로젝트 선택이 어디까지 적용되는지 차트 머리에 한 줄 (dev.md:146, D-16)
 *
 *   `my-project — 세션 목록·모델 도넛에만 적용`
 *
 * 책임:
 *  - 프로젝트를 골라도 대시보드 지표·캐시·사용량·최근 요청 표·타입별 도넛은 모든 프로젝트 기준이다
 *    (해당 서버 API 가 프로젝트를 받지 않음). 예전엔 표시가 없어 전체가 걸러진 줄로 오해했다.
 *    프로젝트를 골랐을 때만 적용 범위를 보이고, 자세한 설명은 툴팁에 둔다.
 *  - 모델 도넛 아래 라벨(donutScopeFor)도 같은 문구 묶음을 쓴다.
 *
 * 의존성: react-i18next(ui:html.chart-section.scope*, ui:chart.scope-*).
 *
 * 호출 흐름: BrowseLayout .chart-default-meta → <ProjectScopeHint project/>, TimelineChart donutScope ← donutScopeFor.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export function ProjectScopeHint({ project }: { project: string | null }): ReactElement | null {
  const { t } = useTranslation();
  if (!project) return null;
  return (
    <span className="chart-scope" data-tip={t('ui:html.chart-section.scope-tip')}>
      {t('ui:html.chart-section.scope', { project })}
    </span>
  );
}

/** 도넛 아래 적용 범위 — 프로젝트를 골랐을 때만. 모델 도넛은 선택 프로젝트, 그 밖(타입)은 모든 프로젝트. */
export function donutScopeFor(
  t: (key: string, vars?: Record<string, unknown>) => string,
  project: string | null,
  donutMode: string,
): { text: string; tip: string } | undefined {
  if (!project || donutMode === 'cache') return undefined;
  return donutMode === 'model'
    ? { text: t('ui:chart.scope-project', { project }), tip: t('ui:chart.scope-project-tip') }
    : { text: t('ui:chart.scope-all'), tip: t('ui:chart.scope-all-tip') };
}
