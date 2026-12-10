/**
 * features/docs-health/flow/DocsHealthFlowSection.tsx — 문서 건강 ③ 연계 흐름 자리
 *
 * 책임: 관계 그래프(MetaDocsFlow)를 문서 건강 화면의 3차 절(문서 표 아래)과 상세 패널 [연계 흐름] 탭에 둔다.
 *   예전에는 메타 문서 화면 위쪽 절반을 그래프가 차지했다(시안 docs-health.html 3차 절·기획 D4 로 옮김).
 *   그래프 동작(강조·재중심·읽지 못함·이웃만 보기)은 MetaDocsFlow 그대로다 — 이 파일은 자리와 빈 상태만 맡는다.
 *
 * 변형:
 *   - section(기본): 절 머리 "연계 흐름" + 설명, 그래프. 본 화면(웹 조수의 MetaDocsLayout)이 한 줄로 둔다.
 *   - panel: 머리 없이 높이를 낮춘 같은 그래프. 상세(ops 의 DocsHealthDetail) [연계 흐름] 탭이 둔다.
 *   문서를 안 골랐으면 그래프를 띄우지 않고 "문서를 고르면" 빈 상태를 그린다.
 *
 * 의존성: features/meta-docs/MetaDocsFlow(그래프), flow-types(FlowActiveRow).
 * 기간 전체로 바꾸기·선 종류 4개(HR4)는 5.1 이다.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { MetaDocsFlow } from '../../meta-docs/MetaDocsFlow';
import type { FlowActiveRow } from '../../meta-docs/flow-types';

export interface DocsHealthFlowSectionProps {
  /** 그래프 중심 문서. null = 아직 안 고름(빈 상태). 문서 행에서 만들 때는 flowRowOfDoc. */
  activeRow: FlowActiveRow | null;
  project?: string | null;
  dateRange?: { from?: number; to?: number };
  /** 카드를 두 번 눌러 중심을 바꿨을 때 — 호출처가 activeRow 를 바꾼다. */
  onRecenter?: (row: FlowActiveRow) => void;
  variant?: 'section' | 'panel';
  /** 문서 수 — 0 이면 절을 그리지 않는다(빈 DB 에서 제목·빈 상자만 남지 않게, 대조 DE2). 모르면 생략. */
  docCount?: number;
}

/** 문서 건강 문서 행(id·kind·name) → 그래프 중심 행. 본 화면과 상세가 같이 쓴다. */
export function flowRowOfDoc(doc: { id: number | null; kind: string; name: string }): FlowActiveRow {
  return { type: doc.kind, name: doc.name, id: doc.id };
}

export function DocsHealthFlowSection({
  activeRow,
  project = null,
  dateRange,
  onRecenter,
  variant = 'section',
  docCount,
}: DocsHealthFlowSectionProps): ReactElement | null {
  const { t } = useTranslation();
  if (docCount === 0) return null;
  const body = activeRow ? (
    <MetaDocsFlow activeRow={activeRow} project={project} dateRange={dateRange} onRecenter={onRecenter} fitHeight />
  ) : (
    <div className="flow-empty dh-flow-empty">
      <span className="flow-empty-title">{t('ui:docs-health.flow.empty')}</span>
    </div>
  );

  if (variant === 'panel') return <div className="dh-flow dh-flow--panel">{body}</div>;

  return (
    <section className="surface dh-flow" aria-label={t('ui:docs-health.flow.title')}>
      {/* 손볼 문서·정리 후보와 같은 절 제목(h3 14px, dh-section-head) — 직접 대조 #10. */}
      <header className="surface-head dh-section-head">
        <h3>{t('ui:docs-health.flow.title')}</h3>
        <span className="dh-flow-hint">{t('ui:docs-health.flow.hint')}</span>
      </header>
      {body}
    </section>
  );
}
