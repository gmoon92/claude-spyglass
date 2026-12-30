/**
 * features/docs-health/DocsHealthDetail.tsx — 문서 건강 상세 패널(5.0, 시안 .claude/docs/design/spyglass-layout/docs-health-detail)
 *
 * 책임:
 *  - 문서 하나의 상세를 오른쪽 패널로 그린다. 본 화면(웹 조수)이 주소 /docs/:docId 를 읽어 이 패널을 연다.
 *  - [놓침 근거] 탭(5.0): 판정(규칙 기반 히트율 또는 '사례 n/10', 불린 턴·지침 적용 중·손으로 한 턴·직접 호출·보류) →
 *    근거 턴(손으로 한 턴 — 묶음의 사람 턴으로 세션 상세를 연다) → 규칙 출처(문장·근거 파일·찾는 명령) → 문서 정보(접힘).
 *  - [연계 흐름] 탭: 메타 조수 부품(DocsHealthFlowSection variant="panel")이 들어갈 자리. 합쳐지기 전에는 renderFlow 슬롯으로
 *    받고, 슬롯이 없으면 탭을 숨긴다.
 *  - 원문(문서 경로·프로젝트 이름·명령 발췌·규칙 문장·근거 파일)에는 가리기 클래스(DH_MASK_CLASS)를 붙인다(CON-031).
 *  - Esc 와 닫기 단추는 onClose(호출처가 /docs 로 간다 — 주소가 출처, ADR-001).
 *
 * 종류 표지·넓은 규칙·직접 부르는 문서 꼬리표·비율 글자·가리기 클래스는 본 화면과 같은 공용 부품(parts.tsx)을 쓴다.
 *   판정 자체는 서버 몫이고 여기서는 doc-detail-model 이 고른 값을 그린다.
 *
 * 의존성: react-router-dom(Link), react-i18next, lib/docs-health-api(타입), ./doc-detail-model, ./parts, app/browse-route(sessionTurnPath).
 */
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { scrollBehavior } from '../../lib/reduced-motion';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { PrivacyGuard } from '../../components/PrivacyGuard';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { docPathOf, type DocHealthRow, type DocsHealth, type DocsHealthQuery, type RuleEvidence } from '../../lib/docs-health-api';
import { sessionTurnPath } from '../../app/browse-route';
import { fmt, fmtDayTime } from '../../lib/formatters';
import { formatTokens, shortenPath } from '../meta-docs/meta-docs-sort';
import type { AgentRunTokens } from '../meta-docs/subagent-models';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { useDocCases } from './judge/use-doc-cases';
import { HitRate51 } from './judge/HitRate51';
import { InterruptCount } from './interrupt-count';
import { JudgeCard, JudgedLog } from './judge/JudgeCard';
import { buildDescRequest, buildImproveRequest, Suggest51, useMasker } from './judge/Suggest51';
import { DocEffectLine, DocEffectSection, useDocEffect, type DocEffectState } from './judge/DocEffect';
import { ProjectCompare, useDocProjects } from './ProjectCompare';
import { SkText } from './SkText';
import { ReadNote } from './ReadNote';
import { buildDocDetail, type DocDetailModel } from './doc-detail-model';
import { BroadRuleTag, DH_MASK_CLASS, DocKindTag, ManualOnlyTag, RuleRatioText, rootProjectName, useProjectAliasOf } from './parts';
import { useDocsHealthPeriodLabel } from './period-label';
/** 근거 턴을 처음에 몇 개 보일지(시안: 5개, [n개 모두 보기]). */
const FIRST_TURNS = 5;

type Tab = 'evidence' | 'flow';

/** 판정 사례가 온 뒤 효과·프로젝트 비교를 더 기다리는 시간. 넘으면 있는 것부터 보인다(느린 조회 하나가 판정 카드를 막지 않게). */
export const EXTRAS_WAIT_MS = 1_000;

export interface DocsHealthDetailProps {
  /** useDocsHealth 결과. 아직 없으면 null(불러오는 중). 읽지 못함은 본 화면이 그린다. */
  data: DocsHealth | null;
  /** 주소 /docs/:docId 의 문서 id(overview.docs[].id). */
  docId: number;
  onClose: () => void;
  /** 다른 문서 상세로 가기(같은 규칙 문장에 걸린 문서 등). */
  onOpenDoc: (id: number) => void;
  /** [연계 흐름] 탭 내용 — 메타 조수 DocsHealthFlowSection 이 합쳐지기 전 연결 자리. 없으면 탭을 숨긴다. */
  renderFlow?: (row: DocHealthRow) => ReactNode;
  /**
   * 카탈로그 토큰(문서 표에서 옮겨 옴, 5.0.1 대조 #2) — 이 문서를 부른 응답의 토큰 합과, 에이전트면 하위 작업이 실제로 쓴 토큰.
   * 카탈로그를 아직 못 읽었으면 null(줄을 그리지 않는다).
   */
  tokens?: { total: number; agentRun: AgentRunTokens | null } | null;
  /** 선택 프로젝트(문서 건강 본 화면과 같은 값). 5.1 판정 사례를 같은 범위로 읽는다. */
  project?: string | null;
  /**
   * 개요를 요청한 기간(useDocsHealth 에 준 값, 고르지 않았으면 비어 있음). 응답의 data.range 로 읽지 않는다 — 고르지 않은 기간의
   * range.to 는 개요를 다시 계산할 때마다 바뀌어 판정하던 카드가 사라지고, 서버도 같은 계산을 따로 한 번 더 한다.
   */
  dateRange: Pick<DocsHealthQuery, 'from' | 'to'>;
  /** 기간의 이름(app/compute-range rangeKey) — 다시 열 때 지난 값을 찾는 열쇠. */
  rangeName?: string;
}

export function DocsHealthDetail({ data, docId, onClose, onOpenDoc, renderFlow, tokens = null, project = null, dateRange, rangeName }: DocsHealthDetailProps): ReactElement {
  const privacyMasked = usePrivacyAlias().masked;
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('evidence');
  const [showAll, setShowAll] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const query: DocsHealthQuery = { from: dateRange.from, to: dateRange.to, project };
  // 5.1 판정 사례 — 본 응답이 온 뒤에 읽는다(같은 계산을 쓴다). 서버에 없으면(404) 5.0 순서로 그린다.
  const cases = useDocCases(docId, query, data !== null, rangeName);
  const m = data ? buildDocDetail(data, docId) : null;
  // 효과·프로젝트 비교는 판정 사례와 나란히 읽는다 — 뒤에 이어 읽으면 다 그린 칸 사이로 하나씩 끼어들어 아래가 밀린다.
  const extras = m !== null && !isUnused(m);
  const [retries, setRetries] = useState(0);
  const effect = useDocEffect(docId, project, extras, retries);
  const projects = useDocProjects(docId, query, { revision: cases.revision, enabled: extras, rangeName });
  const readFailed = cases.readFailed || Boolean(effect.failed) || Boolean(projects?.failed);
  // 프로젝트 비교는 판정 사례의 revision 을 따라 다시 읽는다.
  const retryRead = (): void => { cases.reload(); setRetries((n) => n + 1); };
  const bodyReady = useBodyReady(
    JSON.stringify([docId, rangeName ?? [query.from, query.to], project]),
    cases.status !== 'loading',
    !extras || cases.status !== 'ready' || (effect.status !== 'loading' && projects !== null),
  );

  useScreenEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // 다른 문서로 옮기면 탭·펼침을 처음으로.
  useEffect(() => { setTab('evidence'); setShowAll(false); setLogOpen(false); }, [docId]);

  const closeBtn = (
    <button type="button" className="dhd-close" data-action="close" aria-label={t('ui:docs-health.detail.close')} onClick={onClose}>×</button>
  );

  if (!data) {
    return (
      <aside className="dhd-panel" aria-busy="true" aria-label={t('ui:docs-health.detail.loading')}>
        <header className="dhd-head">
          <div className="dhd-title"><h2><SkText chars={24} /></h2></div>
          {closeBtn}
          <div className="dhd-path"><SkText chars={36} /></div>
        </header>
        {renderFlow ? (
          <nav className="dhd-tabs" aria-hidden="true">
            {(['evidence', 'flow'] as const).map((k) => <button key={k} type="button" disabled>{t(TAB_KEY[k])}</button>)}
          </nav>
        ) : null}
        <BodySkeleton />
      </aside>
    );
  }
  if (!m) {
    return (
      <aside className="dhd-panel">
        <header className="dhd-head"><div className="dhd-title"><h2>#{docId}</h2></div>{closeBtn}</header>
        <State tone="neutral" title={t('ui:docs-health.detail.not-found.title')} body={t('ui:docs-health.detail.not-found.body')} />
      </aside>
    );
  }
  const flow = renderFlow ? renderFlow(m.row) : null;
  const path = docPathOf(m.row);

  return (
    <aside className="dhd-panel" aria-label={m.row.name}>
      <header className="dhd-head">
        <div className="dhd-title">
          {/* tabIndex=-1: 본 화면이 패널을 열 때 여기로 초점을 옮긴다(키보드 사용자가 패널 시작을 안다). */}
          {/* 풍선은 안쪽 글에 둔다 — h2 에 두면 패널을 열 때 옮겨 온 초점에 풍선이 뜬다. */}
          <h2 tabIndex={-1}><span data-tip={m.row.name}>{m.row.name}</span></h2>
          <DocKindTag kind={m.row.kind} />
          {m.noAuto ? <ManualOnlyTag /> : null}
          {m.broad ? <BroadRuleTag /> : null}
          {m.needsFix ? <span className="dhd-fix" data-tip={t('ui:docs-health.detail.needs-fix-tip')}><ShellIcon name="warn" className="dhd-icon" />{t('ui:docs-health.detail.needs-fix')}</span> : null}
        </div>
        {closeBtn}
        {/* 홈 아래 경로는 ~/ 로 줄인다 — 사용자 이름이 화면에 남지 않게(시안 대조 #5). 가리기는 그대로. */}
        {path ? <div className={`dhd-path ${DH_MASK_CLASS}`} data-tip={privacyMasked ? undefined : shortenPath(path)} {...copyTarget({ path }, privacyMasked)}><PrivacyGuard kind="path">{shortenPath(path)}</PrivacyGuard></div> : null}
        {m.broad ? <p className="dhd-note">{t('ui:docs-health.detail.broad-note')}</p> : null}
      </header>
      {flow ? (
        <nav className="dhd-tabs" role="tablist">
          {(['evidence', 'flow'] as const).map((k) => (
            <button key={k} type="button" role="tab" data-action="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
              {t(TAB_KEY[k])}
              {k === 'evidence' && m.hit ? <b className="data-num">{fmt(m.hit.manual_turns)}</b> : null}
            </button>
          ))}
        </nav>
      ) : null}
      {!bodyReady && !(flow && tab === 'flow') ? <BodySkeleton label={t('ui:docs-health.detail.loading')} guided={m.hit?.guided_turns ?? 0} broad={m.broad} /> : (
      <div className="dhd-body" role={flow ? 'tabpanel' : undefined}>
        {flow && tab === 'flow' ? flow : (
          <>
            <ReadNote view={cases.view} failed={readFailed} onRetry={retryRead} />
            {cases.status === 'ready' && cases.data && !isUnused(m) ? (
              // 5.1 순서(시안, 데이터 중요도): 히트율 → 판정 카드 → 넣을 말 → 효과 → 근거 → 규칙 출처 → 판정 기록 → 정보.
              <Evidence51 m={m} data={data} cases={cases} effect={effect} projects={projects} path={path} logOpen={logOpen} setLogOpen={setLogOpen} />
            ) : (
              // 옛 서버(404)·읽지 못함·정리 후보는 5.0 판정 칸. 응답 전에는 본문 스켈레톤이라 여기 오지 않는다(5.0 칸이 5.1 칸으로 바뀌지 않게).
              <Verdict m={m} data={data} />
            )}
            <Evidence m={m} showAll={showAll} onToggle={() => setShowAll((v) => !v)} />
            <RuleSource m={m} data={data} onOpenDoc={onOpenDoc} />
            {cases.status === 'ready' && cases.data ? (
              <JudgedLog cases={cases.data} judge={cases.judge} open={logOpen} onToggle={setLogOpen} />
            ) : null}
            <Facts row={m.row} merged={m.mergedLocations} tokens={tokens} data={data} />
          </>
        )}
      </div>
      )}
    </aside>
  );
}

/**
 * 본문을 한 번에 보일 때인가 — 판정 사례가 오고, 효과·프로젝트 비교까지 왔거나 EXTRAS_WAIT_MS 가 지났을 때.
 * 한 번 보인 문서(key)는 다시 읽는 동안에도, 닫았다 다시 열어도(판정 사례의 지난 값이 있으면) 스켈레톤으로 돌아가지 않는다.
 */
function useBodyReady(key: string, casesSettled: boolean, extrasSettled: boolean): boolean {
  const opened = useRef<{ key: string; shown: boolean } | null>(null);
  // 여는 첫 그림에 이미 사례가 있으면 지난 값이다 — 효과가 없는 서버(404)는 지난 값이 남지 않아 그것까지 기다리면 다시 비어 보인다.
  if (opened.current?.key !== key) opened.current = { key, shown: casesSettled };
  const [waitedKey, setWaitedKey] = useState<string | null>(null);
  const waiting = casesSettled && !extrasSettled;
  useEffect(() => {
    if (!waiting) return undefined;
    const id = setTimeout(() => setWaitedKey(key), EXTRAS_WAIT_MS);
    return () => clearTimeout(id);
  }, [key, waiting]);
  const ready = opened.current.shown || (casesSettled && (extrasSettled || waitedKey === key));
  useEffect(() => { if (ready) opened.current = { key, shown: true }; }, [ready, key]);
  return ready;
}

/** 본문 스켈레톤 — 진짜 칸과 같은 클래스로 비율·여섯 칸·카드·근거 줄을 그리고, 패널 높이까지 채운다(넘치면 자른다). */
function BodySkeleton({ label, guided = 0, broad = false }: { label?: string; guided?: number; broad?: boolean }): ReactElement {
  const { t } = useTranslation();
  const cell = (k: number): ReactElement => <div key={k}><dt><SkText chars={8} /></dt><dd><SkText chars={3} /></dd></div>;
  return (
    <div className="dhd-body dhd-body-skel" role={label ? 'status' : undefined} aria-busy="true" aria-label={label}>
      <ReadNote />
      <section className="dhd-sec">
        <div className="dhd-verdict"><span><SkText chars={14} /></span><strong><SkText chars={4} /></strong><p><SkText chars={24} /></p></div>
        <dl className="dhd-counts dhd-counts-3">
          <div>
            <dt><SkText chars={8} /></dt><dd><SkText chars={3} /></dd>
            {/* 목록 답으로 이미 아는 줄은 스켈레톤에도 둔다 — 본문이 올 때 아래가 내려가지 않게. */}
            {guided > 0 ? <dd className="dhd-subline">{t('ui:docs-health.detail.count.guided', { count: guided })}</dd> : null}
          </div>
          {[1, 2].map(cell)}
        </dl>
        <dl className="dhd-counts dhd-counts-3">{[0, 1, 2].map(cell)}</dl>
        {broad ? <p className="dhd-note">{t('ui:docs-health.judge.broad-note')}</p> : null}
        <p className="dhd-scope"><SkText chars={18} /></p>
        <DocEffectLine effect={null} loading />
      </section>
      <section className="dhd-sec">
        <h3><SkText chars={20} /></h3>
        <span className="sk sk-block sk-block--lg" aria-hidden="true" />
      </section>
      <section className="dhd-sec">
        <h3><SkText chars={16} /></h3>
        {Array.from({ length: 12 }, (_, i) => <span key={i} className="sk sk-block sk-block--sm" aria-hidden="true" />)}
      </section>
    </div>
  );
}

/** 기간 안에 한 번도 안 불린 정리 후보 — 5.1 칸 대신 5.0 판정 칸(정리 후보 안내)을 그린다. */
function isUnused(m: DocDetailModel): boolean {
  return m.row.calls === 0 && m.row.unused_days != null && !m.hit;
}

/**
 * 5.1 위쪽 묶음 — 제때 불림·판정 카드·넣을 말·고친 뒤 효과·프로젝트 비교. 판정 기록은 규칙 출처 뒤(본문이 그린다).
 * 효과는 한 번 읽어 두 자리에 나눈다: 제때 불림 칸 맨 아래 한 줄은 늘 있고, 비교가 되면 넣을 말 다음 절(시안 rel=5.1).
 * 프로젝트 비교는 문서 하나 단위 API(/docs/:id/projects)라 효과 다음에 둔다.
 */
function Evidence51({ m, data, cases, effect: effectState, projects, path, logOpen, setLogOpen }: {
  m: DocDetailModel;
  data: DocsHealth;
  cases: ReturnType<typeof useDocCases>;
  effect: DocEffectState;
  projects: ReturnType<typeof useDocProjects>;
  path: string | null;
  logOpen: boolean;
  setLogOpen: (open: boolean) => void;
}): ReactElement | null {
  const { t } = useTranslation();
  const masker = useMasker();
  const effect = effectState.data;
  const days = Math.max(1, Math.round((data.range.to - data.range.from) / 86_400_000));
  const period = useDocsHealthPeriodLabel(days, 'ui:docs-health.detail.period');
  const c = cases.data;
  if (!c) return null;
  const copyText = (text: string): void => { void navigator.clipboard.writeText(text).catch(() => undefined); };
  const scrollTo = (id: string): void => { document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: scrollBehavior() }); };
  const request = buildImproveRequest(t, masker, { path, description: c.description, ruleSentences: m.rules.map((r) => r.sentence), cases: c });
  return (
    <>
      <HitRate51
        data={c}
        broad={m.broad}
        guided={m.hit?.guided_turns ?? 0}
        period={period}
        hasRule={m.rules.length > 0}
        rulesUnread={data.rules_unread}
        interruptCell={<InterruptCount value={m.row.interrupts} since={data.overview?.interrupts_since ?? null} />}
      >
        <DocEffectLine effect={effect} loading={effectState.status === 'loading'} />
      </HitRate51>
      <JudgeCard
        docName={m.row.name}
        cases={c}
        judge={cases.judge}
        busy={cases.busy}
        undo={cases.undo}
        done={cases.done}
        failed={cases.failed}
        onCopyDescRequest={() => copyText(buildDescRequest(t, masker, m.row.name, path))}
        onOpenLog={() => { setLogOpen(true); scrollTo('dhd-log'); }}
      />
      <Suggest51 cases={c} request={request} onToJudge={() => scrollTo('dhd-judge')} />
      {effect ? <DocEffectSection effect={effect} /> : null}
      <ProjectCompare read={projects} docName={m.row.name} aliasNos={data.project_alias_no ?? {}} />
    </>
  );
}

/** 판정 칸 — 시안 verdict(). 규칙 문서·규칙 없음·미사용 세 갈래. */
function Verdict({ m, data }: { m: DocDetailModel; data: DocsHealth }): ReactElement {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  const projectAlias = useProjectAliasOf(data);
  const days = Math.max(1, Math.round((data.range.to - data.range.from) / 86_400_000));
  const periodLabel = useDocsHealthPeriodLabel(days, 'ui:docs-health.detail.period');
  if (m.row.calls === 0 && m.row.unused_days != null && !m.hit) {
    return (
      <section className="dhd-sec">
        <div className="dhd-verdict">
          <span>{t('ui:docs-health.detail.count.called')}</span>
          <strong>0</strong>
          <p>{t('ui:docs-health.detail.unused.line', { days: m.row.unused_days })}</p>
        </div>
        <State tone="neutral" title={t('ui:docs-health.detail.unused.title')} body={t('ui:docs-health.detail.unused.body')} />
      </section>
    );
  }
  if (!m.hit) {
    return (
      <section className="dhd-sec">
        <div className="dhd-verdict">
          <span>{t('ui:docs-health.detail.count.called')} <TurnBasis /></span>
          <strong className="data-num">{fmt(m.row.turns)}</strong>
          <p>{periodLabel}</p>
        </div>
        <dl className="dhd-counts">
          <Count label={t('ui:docs-health.detail.count.called')} value={m.row.turns} />
          <InterruptCount value={m.row.interrupts} since={data.overview?.interrupts_since ?? null} />
          <Count label={t('ui:docs-health.detail.count.failures')} value={m.row.failures} />
        </dl>
        {data.rules_unread
          ? <State tone="info" title={t('ui:docs-health.detail.no-rule.unread-title')} body={t('ui:docs-health.detail.no-rule.unread-body')} />
          : <State tone="info" title={t('ui:docs-health.detail.no-rule.title')} body={t('ui:docs-health.detail.no-rule.body', { name: m.row.name })} />}
      </section>
    );
  }
  const h = m.hit;
  return (
    <section className="dhd-sec">
      <div className="dhd-verdict">
        <span>{t('ui:docs-health.detail.rate-label')} <TurnBasis /></span>
        {/* 본 화면 표와 같은 비율 글자 — 분모 10 미만 '사례 n/10', 이상 'n%'(기획 K5). */}
        <strong className="dhd-big"><RuleRatioText rule={h} /></strong>
        {/* 분모 0(사례 없음, K5 보강)이면 아래 줄은 기간 글. */}
        <p>{h.called_turns + h.manual_turns === 0
          ? periodLabel
          : h.manual_turns === 0
          ? t('ui:docs-health.detail.line.no-miss')
          : t('ui:docs-health.detail.line.called-of', { total: h.called_turns + h.manual_turns, called: h.called_turns })}</p>
      </div>
      <dl className="dhd-counts">
        <div>
          <dt>{t('ui:docs-health.detail.count.called')}</dt>
          <dd className="data-num">{fmt(h.called_turns)}</dd>
          {h.guided_turns > 0 ? (
            <dd className="dhd-subline" data-tip={t('ui:docs-health.detail.count.guided-tip')}>
              {t('ui:docs-health.detail.count.guided', { count: h.guided_turns })}
            </dd>
          ) : null}
        </div>
        <Count label={t('ui:docs-health.detail.count.manual')} tip={t('ui:docs-health.detail.count.manual-tip')} value={h.manual_turns} />
        <Count label={t('ui:docs-health.detail.count.direct')} tip={t('ui:docs-health.detail.count.direct-tip')} value={h.direct_turns} />
        <Count label={t('ui:docs-health.detail.count.held')} tip={t('ui:docs-health.detail.count.held-tip')} value={h.held_turns} />
        <InterruptCount value={m.row.interrupts} since={data.overview?.interrupts_since ?? null} />
      </dl>
      {m.noAuto ? <p className="dhd-note">{t('ui:docs-health.detail.no-auto-note')}</p> : null}
      <p className="dhd-scope">
        {m.repoRoots.length > 1
          ? t('ui:docs-health.detail.scope.repos', { count: m.repoRoots.length })
          : m.repoRoots[0]
            ? <>{t('ui:docs-health.detail.scope.repo')} <span className={DH_MASK_CLASS}>{masked ? projectAlias(rootProjectName(m.repoRoots[0])) : shortenPath(m.repoRoots[0])}</span></>
            : t('ui:docs-health.detail.scope.all')}
      </p>
    </section>
  );
}

/** 근거 턴 — 손으로 한 턴(서버 evidence, 최근 순 최대 20). 묶음의 사람 턴으로 세션 상세를 연다. */
function Evidence({ m, showAll, onToggle }: { m: DocDetailModel; showAll: boolean; onToggle: () => void }): ReactElement | null {
  const { t } = useTranslation();
  if (!m.hit) return null;
  const all = m.hit.evidence;
  const rows = showAll ? all : all.slice(0, FIRST_TURNS);
  return (
    <section className="dhd-sec">
      <h3>{t('ui:docs-health.detail.evidence.title')}<small>{t('ui:docs-health.detail.evidence.hint')}</small></h3>
      {all.length === 0 ? (
        <State tone="neutral" title={t('ui:docs-health.detail.evidence.none')} body={t('ui:docs-health.detail.evidence.none-body')} />
      ) : (
        <ol className="dhd-turns">{rows.map((e) => <EvidenceRow key={`${e.session_id}:${e.turn_id}`} e={e} />)}</ol>
      )}
      {all.length > FIRST_TURNS ? (
        // 펼친 뒤에는 [접기] — 단추가 사라지면 다시 줄일 방법이 없었다(디자이너 3 직접 대조 #13).
        showAll ? (
          <button type="button" className="dhd-more" data-action="collapse" aria-expanded="true" onClick={onToggle}>
            <ShellIcon name="chevron-down" className="dhd-icon dhd-flip" />{t('ui:docs-health.detail.evidence.collapse')}
          </button>
        ) : (
          <button type="button" className="dhd-more" data-action="all" aria-expanded="false" onClick={onToggle}>
            <ShellIcon name="chevron-down" className="dhd-icon" />{t('ui:docs-health.detail.evidence.show-all', { count: all.length })}
          </button>
        )
      ) : null}
      {m.hit.manual_turns > all.length && (showAll || all.length <= FIRST_TURNS) ? (
        <p className="dhd-note">{t('ui:docs-health.detail.evidence.recent-only', { shown: all.length, total: m.hit.manual_turns })}</p>
      ) : null}
    </section>
  );
}

function EvidenceRow({ e }: { e: RuleEvidence }): ReactElement {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  return (
    <li data-dhd-turn {...copyTarget({ id: e.turn_id }, masked)}>
      <Link className="dhd-turn" to={sessionTurnPath(e.session_id, e.turn_id)} data-tip={t('ui:docs-health.detail.evidence.open-tip')}>
        <span className="dhd-turn-meta data-num">{fmtDayTime(e.at)}</span>
        <span className={`dhd-turn-cmd ${DH_MASK_CLASS}`}><PrivacyGuard kind="input">{e.command_excerpt}</PrivacyGuard></span>
        <span className="dhd-turn-side" data-tip={e.session_id} aria-description={masked ? undefined : e.session_id} {...copyTarget({ id: e.session_id }, masked)}>{e.session_id.slice(0, 8)}<ShellIcon name="chevron-right" className="dhd-icon" /></span>
      </Link>
    </li>
  );
}

/** 규칙 출처 — 규칙 문장(원문)·근거 파일·찾는 명령. 같은 문장에 걸린 다른 문서는 상세로 옮겨 갈 수 있다. */
function RuleSource({ m, data, onOpenDoc }: { m: DocDetailModel; data: DocsHealth; onOpenDoc: (id: number) => void }): ReactElement | null {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  if (m.rules.length === 0) return null;
  const sigs = [...new Set(m.rules.flatMap((r) => r.signatures))];
  return (
    <section className="dhd-sec">
      <h3>{t('ui:docs-health.detail.rules.title')}<small>{t('ui:docs-health.detail.rules.count', { count: m.rules.length })}</small></h3>
      {/* 가리는 중에는 규칙 출처 문장(사용자가 쓴 글)을 숨기고 안내 한 줄만(5.0.1 기획 결정 C). 출처 경로는 가림. */}
      {masked ? <p className="dhd-rule-masked">{t('ui:docs-health.detail.rules.masked-note')}</p> : null}
      {m.rules.map((r) => {
        const others = data.rules
          .filter((o) => o.doc !== r.doc && o.sentence === r.sentence && o.source_file === r.source_file)
          .map((o) => data.overview?.docs.find((d) => d.kind === 'skill' && d.name === o.doc))
          .filter((d): d is DocHealthRow => !!d);
        return (
          <figure key={`${r.source_file}:${r.sentence}`} className="dhd-rule">
            {masked ? null : <p className={DH_MASK_CLASS}>{withCode(r.sentence)}</p>}
            <small className={DH_MASK_CLASS} {...copyTarget({ path: r.source_file }, masked)}><PrivacyGuard kind="path">{shortenPath(r.source_file)}</PrivacyGuard></small>
            {others.length && !masked ? (
              <span className="dhd-rule-others">
                {t('ui:docs-health.detail.rules.same-sentence')}
                {others.map((d) => (
                  <button key={d.id} type="button" className="dhd-link" data-action="open-doc" onClick={() => onOpenDoc(d.id)}>{d.name}</button>
                ))}
              </span>
            ) : null}
          </figure>
        );
      })}
      <div className="dhd-scope">
        <span>{t('ui:docs-health.detail.rules.signatures')}</span>
        {/* 찾는 명령은 규칙에서 뽑은 일반 명령(git push 등)이라 가리는 중에도 보인다(기획 결정 C). */}
        {sigs.map((s) => <code key={s} className="dhd-code">{s}</code>)}
      </div>
    </section>
  );
}

/**
 * 문서 정보(접힘) — 호출 수·걸린 프로젝트·경로·토큰·실제 모델·마지막 호출.
 * 경로·토큰은 문서 표에서 옮겨 왔다(5.0.1 대조 #2). 경로는 같은 파일이 링크된 곳을 모두 보이고 가리기 대상이다.
 * 걸린 프로젝트는 가리는 중이면 '프로젝트 n' 별칭(5.0.1 E5).
 */
function Facts({ row, merged, tokens, data }: { row: DocHealthRow; merged: number; tokens: DocsHealthDetailProps['tokens']; data: DocsHealth }): ReactElement {
  const { t } = useTranslation();
  const masked = usePrivacyAlias().masked;
  const projectAlias = useProjectAliasOf(data);
  const model = row.actual_models[0]?.model ?? null;
  const paths = [...new Set([row.real_path, ...row.locations.map((l) => l.file_path)].filter((p): p is string => !!p))];
  return (
    <section className="dhd-sec">
      <details className="dhd-fold">
        <summary><ShellIcon name="chevron-down" className="dhd-icon" /> {t('ui:docs-health.detail.facts.title')}</summary>
        <dl className="dhd-facts">
          <dt>{t('ui:docs-health.detail.facts.calls')}</dt><dd className="data-num">{t('ui:docs-health.detail.facts.calls-value', { count: row.calls })}</dd>
          <dt>{t('ui:docs-health.detail.facts.projects')}</dt>
          <dd>
            <span className={DH_MASK_CLASS}>{row.projects.length ? row.projects.map(projectAlias).join(', ') : '—'}</span>
            {merged > 1 ? <span className="dhd-faint"> {t('ui:docs-health.detail.facts.merged', { count: merged })}</span> : null}
          </dd>
          <dt>{t('ui:docs-health.detail.facts.path')}</dt>
          <dd className="dhd-facts-paths">
            {paths.length
              ? paths.map((p) => <span key={p} className={DH_MASK_CLASS} {...copyTarget({ path: p }, masked)}><PrivacyGuard kind="path">{shortenPath(p)}</PrivacyGuard></span>)
              : '—'}
          </dd>
          {tokens ? (
            <>
              <dt>{t('ui:docs-health.detail.facts.tokens')}</dt>
              <dd className="data-num" data-tip={t('ui:meta-docs-view.col-total-tokens-tip')}>
                {formatTokens(tokens.total)}
                {tokens.agentRun ? (
                  <span
                    className="dhd-faint"
                    data-tip={t('ui:meta-docs-view.agent-run-tokens-tip', {
                      total: formatTokens(tokens.agentRun.total),
                      input: formatTokens(tokens.agentRun.input),
                      output: formatTokens(tokens.agentRun.output),
                      cacheWrite: formatTokens(tokens.agentRun.cacheWrite),
                      cacheRead: formatTokens(tokens.agentRun.cacheRead),
                      runs: tokens.agentRun.runs,
                    })}
                  >
                    {' '}{t('ui:meta-docs-view.agent-run-tokens', { tokens: formatTokens(tokens.agentRun.total) })}
                  </span>
                ) : null}
              </dd>
            </>
          ) : null}
          <dt>{t('ui:docs-health.detail.facts.model')}</dt><dd>{model ?? <span className="dhd-faint">{t('ui:docs-health.detail.facts.model-session')}</span>}</dd>
          <dt>{t('ui:docs-health.detail.facts.last-called')}</dt><dd className="data-num">{row.last_called_at ? fmtDayTime(row.last_called_at) : '—'}</dd>
        </dl>
      </details>
    </section>
  );
}

/**
 * '턴 기준' 표지(5.0.1 기획 확인 #4) — 판정 숫자는 호출 횟수가 아니라 사람 턴 수라는 것을 숫자 옆에 밝힌다.
 * 툴팁은 용어 도움말과 같은 사람 턴 문장(help.glossary.person-turn 제목·뜻) 다음 줄에 표의 '호출(번)' 과 단위가 다르다는 것(5.1 C9).
 */
function TurnBasis(): ReactElement {
  const { t } = useTranslation();
  return (
    <small
      className="dhd-basis"
      data-tip-title={t('ui:help.glossary.person-turn.term')}
      data-tip={`${t('ui:help.glossary.person-turn.desc')}\n${t('ui:docs-health.detail.turn-basis-tip')}`}
    >
      {t('ui:docs-health.detail.turn-basis')}
    </small>
  );
}

function Count({ label, value, tip }: { label: string; value: number; tip?: string }): ReactElement {
  return (
    <div>
      <dt data-tip={tip}>{label}</dt>
      <dd className={`data-num${value ? '' : ' dhd-faint'}`}>{fmt(value)}</dd>
    </div>
  );
}

function State({ tone, title, body }: { tone: 'neutral' | 'info'; title: string; body: string }): ReactElement {
  return (
    <div className="dhd-state" data-tone={tone}>
      <ShellIcon name="info" className="dhd-icon" />
      <div><b>{title}</b><p>{body}</p></div>
    </div>
  );
}


/** 규칙 문장 안 백틱(`git push`)을 code 로 — 문서 원문은 마크다운이라 백틱이 그대로 온다(시안 대조 #15). */
function withCode(sentence: string): ReactNode[] {
  return sentence.split(/`([^`]+)`/).map((part, i) => (i % 2 === 1 ? <code key={i} className="dhd-code">{part}</code> : part));
}

/** 탭 이름 키 — 키를 통째로 적어 미사용 키 검사가 읽게 한다. */
const TAB_KEY: Record<Tab, string> = {
  evidence: 'ui:docs-health.detail.tab.evidence',
  flow: 'ui:docs-health.detail.tab.flow',
};
