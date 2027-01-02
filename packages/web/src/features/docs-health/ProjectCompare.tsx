/**
 * features/docs-health/ProjectCompare.tsx — 문서 건강 5.1 프로젝트 비교(HR5, 기획 hitrate-plan 4절·K5·K10)
 *
 * 책임:
 *  - 같은 파일을 쓰는 프로젝트마다 불린 턴·놓침·비율·규칙 유무를 한 표로 보인다(시안 docs-health.js projectCompare 의 문서 한 묶음).
 *  - 놓침 = 규칙 놓침 + 다시 부름 + 판정된 놓침. 비율은 caseRate(행 분모 = 불림 + 놓침) — 10 미만 '사례 n/10',
 *    0 은 '사례 없음'(툴팁에 이유). 비율에 문턱 색을 칠하지 않는다(K10).
 *  - 규칙이 있는 프로젝트와 없는 프로젝트가 섞여 있으면 없는 쪽마다 '규칙 문서에 이 문서 규칙이 없습니다' 한 줄(기획 4절).
 *    규칙 파일을 읽지 못해 모르는 프로젝트(has_rule null)는 「읽지 못함」 으로 적고 이 줄을 붙이지 않는다.
 *    서버는 규칙 유무만 주므로 규칙 문장은 쓰지 않는다.
 *  - 프로젝트 이름은 가리기 별칭(서버 project_alias_no, E5): 칸은 PrivacyGuard kind="project" + DH_MASK_CLASS,
 *    문장 안 이름은 usePrivacyAlias().project 로 같은 별칭. 툴팁에는 이름을 넣지 않는다.
 *  - 404(이 기능이 없는 옛 서버)는 아무것도 그리지 않고, 그 밖의 실패는 한 줄. 프로젝트가 하나뿐이면 표 대신 한 줄.
 *
 * 의존성: react-i18next, lib/docs-health-cases-api(fetchDocProjects·caseRate), lib/docs-health-api(DocsHealthQuery),
 *   lib/privacy-alias, components/PrivacyGuard, ./parts(DH_MASK_CLASS), lib/formatters(fmt).
 *   CSS: assets/css/meta-docs.css 끝 '문서 건강 5.1 효과·프로젝트 비교' 블록(.dhd-compare-*).
 * 호출 흐름: DocsHealthDetail → useDocProjects(문서·기간·프로젝트) → fetchDocProjects 한 번(조건이 바뀌거나 판정이 저장될 때만 다시,
 *   계산 중·지난 값이면 새 값까지) → ProjectCompare(read, 문서 이름, 별칭 번호) → 행마다 caseRate.
 */
import { Fragment, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PrivacyGuard } from '../../components/PrivacyGuard';
import type { DocsHealthQuery } from '../../lib/docs-health-api';
import { caseRate, fetchDocProjects, type DocRead, type ProjectCompareRow } from '../../lib/docs-health-cases-api';
import { fmt } from '../../lib/formatters';
import { viewKey } from '../../stores/view-store';
import { useKeptRead, type KeptRead } from './kept-read';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { DH_MASK_CLASS } from './parts';

export interface ProjectCompareProps {
  /** useDocProjects 결과. null = 읽는 중(그리지 않는다). */
  read: DocRead<ProjectCompareRow[]> | null;
  /** 문서 이름 — '규칙이 없습니다' 문장에 쓴다. */
  docName: string;
  /** 프로젝트 이름 → 가리기 별칭 번호(overview project_alias_no). 없으면 번호 없이 가린다. */
  aliasNos?: Record<string, number>;
}

/**
 * 프로젝트별 수를 읽는다(지난 값 먼저). null = 읽는 중. 서버가 지난 값을 주면 그것을 먼저 보이고 새 값이 오면 바꾼다.
 * revision 이 바뀌면(판정 저장·되돌리기) 보던 표를 둔 채 다시 읽는다.
 */
export function useDocProjects(
  docId: number,
  query: DocsHealthQuery,
  { revision = 0, enabled = true, rangeName }: { revision?: number; enabled?: boolean; rangeName?: string } = {},
): KeptRead<ProjectCompareRow[]> | null {
  // query 는 매 그림 새 객체일 수 있어 값(기간·프로젝트)으로만 다시 읽는다.
  const { from, to, project } = query;
  return useKeptRead<ProjectCompareRow[]>(
    viewKey('doc-projects', docId, rangeName ?? `${from}-${to}`, project),
    JSON.stringify([docId, from ?? null, to ?? null, project ?? null, revision]),
    enabled,
    (signal, onStale) => fetchDocProjects(docId, { from, to, project }, signal, onStale),
  );
}

export function ProjectCompare({ read: r, docName, aliasNos = {} }: ProjectCompareProps): ReactElement | null {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  if (!r || r.kind === 'unavailable') return null;

  const head = (
    <h3>{t('ui:docs-health.projects.title')}<small>{t('ui:docs-health.projects.hint')}</small></h3>
  );
  if (r.kind === 'unreadable') return <section className="dhd-sec dhd-compare">{head}<p className="dhd-note">{t('ui:docs-health.projects.unreadable')}</p></section>;
  const rows = r.data;
  if (rows.length < 2) return <section className="dhd-sec dhd-compare">{head}<p className="dhd-note">{t('ui:docs-health.projects.single')}</p></section>;

  const anyRule = rows.some((x) => x.has_rule);
  const aliasNo = (name: string): number | null => aliasNos[name] ?? null;
  return (
    <section className="dhd-sec dhd-compare">
      {head}
      <div className="dhd-compare-scroll">
        <table className="dhd-compare-table">
          <thead>
            <tr>
              <th scope="col">{t('ui:docs-health.projects.col-project')}</th>
              <th scope="col" className="num-col">{t('ui:docs-health.projects.col-called')}</th>
              <th scope="col" className="num-col" data-tip={t('ui:docs-health.projects.col-miss-tip')}>{t('ui:docs-health.projects.col-miss')}</th>
              <th scope="col" className="num-col">{t('ui:docs-health.projects.col-rate')}</th>
              <th scope="col">{t('ui:docs-health.projects.col-rule')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <Fragment key={x.project}>
                <tr>
                  <td className={DH_MASK_CLASS}>{x.project === '' ? t('ui:docs-panels.projects-unknown') : <PrivacyGuard kind="project" aliasNo={aliasNo(x.project)}>{x.project}</PrivacyGuard>}</td>
                  <td className="num-col data-num">{fmt(x.called)}</td>
                  <td className="num-col data-num">{fmt(x.rule_miss + x.recall_miss + x.judged_miss)}</td>
                  <td className="num-col"><RateText row={x} /></td>
                  {x.project === '' ? <td className="dhd-faint">-</td> : x.has_rule === null
                    ? <td className="dhd-faint" data-tip={t('ui:docs-health.projects.rule-unread-tip')}>{t('ui:docs-health.projects.rule-unread')}</td>
                    : <td className={x.has_rule ? undefined : 'dhd-faint'}>{t(x.has_rule ? 'ui:docs-health.projects.rule-yes' : 'ui:docs-health.projects.rule-no')}</td>}
                </tr>
                {anyRule && x.project !== '' && x.has_rule === false ? (
                  <tr className="dhd-compare-note">
                    <td colSpan={5} className={DH_MASK_CLASS}>
                      {t('ui:docs-health.projects.no-rule-note', { project: pa.project(aliasNo(x.project), x.project), name: docName })}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 행 비율 — 본 화면 RuleRatioText 와 같은 글자 모양(색 없음). */
function RateText({ row }: { row: ProjectCompareRow }): ReactElement {
  const { t } = useTranslation();
  const r = caseRate(row);
  if (r.kind === 'empty' || r.kind === 'none') {
    return <span className="dh-ratio dh-faint" data-ratio="empty" data-tip={t('ui:docs-health.projects.no-cases-tip')}>{t('ui:docs-health.projects.no-cases')}</span>;
  }
  if (r.kind === 'count') {
    return (
      <span className="dh-ratio dh-faint" data-ratio="count" data-tip={t('ui:docs-health.ratio.cases-tip', { needed: r.needed })}>
        {t('ui:docs-health.ratio.cases', { count: r.total, needed: r.needed })}
      </span>
    );
  }
  return <span className="dh-ratio data-num" data-ratio="rate">{Math.round(r.rate * 100)}%</span>;
}
