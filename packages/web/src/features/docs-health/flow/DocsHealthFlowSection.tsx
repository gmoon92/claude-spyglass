/**
 * features/docs-health/flow/DocsHealthFlowSection.tsx — 문서 건강 ③ 연계 흐름 (5.1 HR4)
 *
 * 책임: 선택 기간 전체의 연계 흐름(GET /api/docs-health/flow)을 문서 건강 3차 절(문서 표 아래)과 상세 패널 [연계 흐름] 탭에 둔다.
 *   예전 관계 그래프(MetaDocsFlow, graph DB)는 최근 몇 턴만 봐서 대부분 비어 있었다 — 기간 전체 사람 턴 묶음으로 바꿨다.
 *   기간 전체를 한 번 읽고 가운데 문서는 화면이 거른다(가운데를 바꿔도 다시 요청하지 않는다).
 *
 * 변형:
 *   - section(기본): 절 머리 + 상위 흐름 3문장(기간 전체) + 가운데 문서 그래프 + 근거 턴. 가운데 = 고른 문서(흐름에 있으면),
 *     아니면 상위 흐름 첫 줄의 앞 문서. 두 번 누르면 onRecenter(본 화면이 고른 문서를 바꾼다).
 *   - panel: 상세 패널 — 그 문서(activeRow)를 가운데에 고정, 세로 그래프, 그 문서가 낀 상위 3. 두 번 누르면 패널 안에서만 가운데를 옮긴다.
 *   상태: 읽는 중(뼈대) / 읽지 못함(다시 시도) / 흐름 없음 / 옛 서버(404 — 절을 그리지 않음).
 *
 * 받는 것(웹 중간 대장 합의): 문서·선택 프로젝트·기간만. 가리기 번호(projectAliasNo)는 있으면 근거 턴 프로젝트 별칭에 쓴다.
 * 의존성: use-docs-flow(읽기), flow-model(가운데), DocsFlowView(그리기).
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { FlowActiveRow } from '../../meta-docs/flow-types';
import type { FlowDocKind, FlowDocRef } from '../../../lib/docs-health-flow-api';
import { ShellIcon } from '../../../app/shell/ShellIcon';
import { DocsFlowView } from './DocsFlowView';
import { pickCenter, sameDoc } from './flow-model';
import { viewKey } from '../../../stores/view-store';
import { useFrameHeight } from '../frame-height';
import { SkText } from '../SkText';
import { ReadNote } from '../ReadNote';
import { EVIDENCE_ALL, EVIDENCE_FIRST, useDocsFlow, useFlowEvidence } from './use-docs-flow';

export interface DocsHealthFlowSectionProps {
  /** 고른 문서. null = 아직 안 고름(본 화면은 상위 흐름 첫 문서를 가운데에). 문서 행에서 만들 때는 flowRowOfDoc. */
  activeRow: FlowActiveRow | null;
  project?: string | null;
  dateRange?: { from?: number; to?: number };
  /** 기간의 이름(app/compute-range rangeKey) — 다시 열 때 지난 값을 찾는 열쇠. */
  rangeName?: string;
  /** 그래프 문서를 두 번 눌러 가운데를 바꿨을 때 — 본 화면 호출처가 고른 문서를 바꾼다. */
  onRecenter?: (row: FlowActiveRow) => void;
  variant?: 'section' | 'panel';
  /** 문서 수 — 0 이면 절을 그리지 않는다(빈 DB 에서 제목·빈 상자만 남지 않게, 대조 DE2). 모르면 생략. */
  docCount?: number;
  /** 가리기 별칭 번호(/api/docs-health project_alias_no) — 근거 턴 프로젝트 이름을 '프로젝트 n' 으로. */
  projectAliasNo?: Record<string, number>;
  /** 가운데 문서를 고를 표를 아직 읽는 중 — 그동안 스켈레톤을 둔다(가운데가 정해지며 그래프가 두 번 그려지지 않게). */
  pending?: boolean;
}

/** 문서 건강 문서 행(id·kind·name) → 가운데 행. 본 화면과 상세가 같이 쓴다. */
export function flowRowOfDoc(doc: { id: number | null; kind: string; name: string }): FlowActiveRow {
  return { type: doc.kind, name: doc.name, id: doc.id };
}

/** 읽는 동안 그리는 상위 흐름 줄 수. */
const SKELETON_ROWS = 5;

const KINDS = new Set(['skill', 'agent', 'command']);
function refOf(row: FlowActiveRow | null): FlowDocRef | null {
  if (!row || !row.name || !row.type || !KINDS.has(String(row.type))) return null;
  return { kind: row.type as FlowDocKind, name: row.name };
}

export function DocsHealthFlowSection({
  activeRow,
  project = null,
  dateRange,
  rangeName,
  onRecenter,
  variant = 'section',
  docCount,
  projectAliasNo,
  pending = false,
}: DocsHealthFlowSectionProps): ReactElement | null {
  const { t } = useTranslation();
  const compact = variant === 'panel';
  const query = { from: dateRange?.from, to: dateRange?.to, project };
  const flow = useDocsFlow(query, docCount !== 0, rangeName);
  const active = refOf(activeRow);
  // 패널은 패널 안에서만 가운데를 옮긴다(본 화면 고른 문서는 그대로). 다른 문서를 열면 처음으로.
  const [panelCenter, setPanelCenter] = useState<FlowDocRef | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [evidenceLimit, setEvidenceLimit] = useState(EVIDENCE_FIRST);
  const activeKey = active ? `${active.kind}:${active.name}` : '';
  // 기간·프로젝트가 바뀌면 고른 선을 지운다. 패널은 다른 문서를 열 때도(본 화면은 상위 흐름 줄을 눌러 가운데가 바뀌어도 선을 둔다).
  useEffect(() => setSelectedKey(null), [query.from, query.to, project]);
  useEffect(() => {
    setPanelCenter(null);
    if (compact) setSelectedKey(null);
  }, [activeKey, compact]);
  useEffect(() => setEvidenceLimit(EVIDENCE_FIRST), [selectedKey]);
  const evidence = useFlowEvidence(selectedKey, query, evidenceLimit);

  const loading = flow.status === 'loading' || (pending && flow.status === 'ready');
  const [hostRef, hostHeight] = useFrameHeight<HTMLDivElement>(`flow-${variant}|${viewKey('', rangeName, project)}`, flow.status === 'ready' && !loading);

  if (docCount === 0 || flow.status === 'unavailable') return null;

  let body: ReactElement;
  if (loading) {
    body = <FlowSkeleton compact={compact} />;
  } else if (flow.status === 'unreadable' || !flow.data) {
    body = (
      <div className="fl-state" role="alert">
        <ShellIcon name="error" />
        <div>
          <b>{t('ui:docs-health.flow.state.fail-title')}</b>
          <p>{t('ui:docs-health.flow.state.fail-body')}</p>
          <button type="button" className="control quiet small" onClick={flow.retry}><ShellIcon name="refresh" /><span>{t('ui:docs-health.state.retry')}</span></button>
        </div>
      </div>
    );
  } else {
    const center = compact ? (panelCenter ?? active) : pickCenter(flow.data, active);
    if (!center) {
      body = (
        <div className="fl-state">
          <ShellIcon name="info" />
          <div><b>{t('ui:docs-health.flow.state.none-title')}</b><p>{t('ui:docs-health.flow.state.empty-body')}</p></div>
        </div>
      );
    } else {
      body = (
        <DocsFlowView
          flow={flow.data}
          center={center}
          compact={compact}
          selectedKey={selectedKey}
          onSelect={(key, nextCenter) => {
            setSelectedKey(key);
            if (nextCenter && !compact && !sameDoc(nextCenter, center)) onRecenter?.({ type: nextCenter.kind, name: nextCenter.name });
          }}
          onRecenter={(doc) => {
            setSelectedKey(null);
            if (compact) setPanelCenter(doc);
            else onRecenter?.({ type: doc.kind, name: doc.name });
          }}
          evidence={evidence}
          onMoreEvidence={() => setEvidenceLimit(EVIDENCE_ALL)}
          projectAliasNo={projectAliasNo}
        />
      );
    }
  }

  const frame = loading && hostHeight ? { height: hostHeight, overflow: 'hidden' } : undefined;
  const note = <ReadNote view={loading ? undefined : flow.view} failed={flow.failed} onRetry={flow.retry} />;
  if (compact) return <div ref={hostRef} className="dh-flow dh-flow--panel fl-host compact" style={frame}>{note}{body}</div>;

  return (
    <section className="surface dh-flow" aria-label={t('ui:docs-health.flow.title')}>
      {/* 손볼 문서·정리 후보와 같은 절 제목(h3 14px, dh-section-head) — 직접 대조 #10. */}
      <header className="surface-head dh-section-head">
        <h3>{t('ui:docs-health.flow.title')}</h3>
        <span className="dh-flow-hint">{t('ui:docs-health.flow.hint')}</span>
      </header>
      <div ref={hostRef} className="fl-host" style={frame}>{note}{body}</div>
    </section>
  );
}

/** 상위 흐름 다섯 줄과 그래프 자리 — 진짜 줄과 같은 클래스라 줄 높이가 같다. */
function FlowSkeleton({ compact }: { compact: boolean }): ReactElement {
  return (
    <div className="fl-skel" aria-busy="true">
      <div className={`fl-top${compact ? ' compact' : ''}`}>
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div className="fl-top-row" key={i}>
            <span />
            <span className="fl-sent"><SkText chars={compact ? 24 : 40} /></span>
            <span className="fl-count"><SkText chars={3} /></span>
            <span><SkText chars={3} /></span>
            <span className="fl-rel"><SkText chars={10} /></span>
          </div>
        ))}
      </div>
      <span className="sk fl-skel-graph" aria-hidden="true" />
    </div>
  );
}
