/**
 * features/browse/ProjectFilterChip.tsx — 대시보드가 한 프로젝트로 좁혀졌음을 차트 머리에 보이는 칩 (프로젝트 선택 전체 적용)
 *
 *   `프로젝트: my-project ✕`
 *
 * 책임:
 *  - 프로젝트를 고르면 지표·도넛·캐시·최근 요청 표·타임라인이 그 프로젝트로 좁혀진다. 고른 상태를 한눈에 보이고,
 *    ✕ 로 바로 모든 프로젝트로 돌아가게 한다(왼쪽 프로젝트 행을 다시 눌러도 풀린다). 적용 범위 설명은 툴팁.
 *  - 프로젝트가 없으면(모든 프로젝트) 아무것도 그리지 않는다.
 *
 * 의존성: react-i18next(ui:html.chart-section.scope · scope-tip · scope-clear).
 * 호출 흐름: BrowseLayout .chart-default-meta → <ProjectFilterChip project onClear/> (project = projectFilterOf(스토어)).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export function ProjectFilterChip({
  project,
  onClear,
}: {
  project: string | null;
  onClear: () => void;
}): ReactElement | null {
  const { t } = useTranslation();
  if (!project) return null;
  return (
    <span className="chart-scope" data-tip={t('ui:html.chart-section.scope-tip')}>
      <span className="chart-scope-text">{t('ui:html.chart-section.scope', { project })}</span>
      <button
        type="button"
        className="chart-scope-clear"
        aria-label={t('ui:html.chart-section.scope-clear')}
        data-tip={t('ui:html.chart-section.scope-clear')}
        onClick={onClear}
      >
        ✕
      </button>
    </span>
  );
}
