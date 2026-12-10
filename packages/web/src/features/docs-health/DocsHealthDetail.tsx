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
 * 공용 부품(종류 표지·넓은 규칙 꼬리표·비율 글자)은 웹 조수 parts.tsx 가 나오면 그것으로 바꾼다(5.0.1 공용화 — 개발 대장 결정).
 *   그때까지는 이 파일 아래쪽 작은 함수로 둔다. 판정 자체는 서버 몫이고 여기서는 doc-detail-model 이 고른 값을 그린다.
 *
 * 의존성: react-router-dom(Link), react-i18next, lib/docs-health-api(타입), ./doc-detail-model, app/browse-route(sessionPath).
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { DocHealthRow, DocsHealth, RuleEvidence } from '../../lib/docs-health-api';
import { sessionPath } from '../../app/browse-route';
import { fmt, fmtDate } from '../../lib/formatters';
import { Chevron, Info, Warn } from '../../components/design-system/icons';
import { buildDocDetail, type DocDetailModel } from './doc-detail-model';

/** 가리기 대상 원문에 붙이는 클래스(웹 조수 parts.tsx DH_MASK_CLASS 와 같은 값 — state.css 가리기 목록). */
export const DH_MASK_CLASS = 'dh-masked';
/** 근거 턴을 처음에 몇 개 보일지(시안: 5개, [n개 모두 보기]). */
const FIRST_TURNS = 5;

type Tab = 'evidence' | 'flow';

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
}

export function DocsHealthDetail({ data, docId, onClose, onOpenDoc, renderFlow }: DocsHealthDetailProps): ReactElement {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('evidence');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // 다른 문서로 옮기면 탭·펼침을 처음으로.
  useEffect(() => { setTab('evidence'); setShowAll(false); }, [docId]);

  const closeBtn = (
    <button type="button" className="dhd-close" data-action="close" aria-label={t('ui:docs-health.detail.close')} onClick={onClose}>×</button>
  );

  if (!data) {
    return (
      <aside className="dhd-panel" aria-busy="true" aria-label={t('ui:docs-health.detail.loading')}>
        <header className="dhd-head">{closeBtn}</header>
        <div className="dhd-skel"><span /><span /><span /><span /></div>
      </aside>
    );
  }
  const m = buildDocDetail(data, docId);
  if (!m) {
    return (
      <aside className="dhd-panel">
        <header className="dhd-head"><div className="dhd-title"><h2>#{docId}</h2></div>{closeBtn}</header>
        <State tone="neutral" title={t('ui:docs-health.detail.not-found.title')} body={t('ui:docs-health.detail.not-found.body')} />
      </aside>
    );
  }
  const flow = renderFlow ? renderFlow(m.row) : null;
  const path = m.row.real_path ?? m.row.locations.find((l) => l.file_path)?.file_path ?? null;

  return (
    <aside className="dhd-panel" aria-label={m.row.name}>
      <header className="dhd-head">
        <div className="dhd-title">
          <h2 title={m.row.name}>{m.row.name}</h2>
          <span className="dhd-tag">{t(KIND_KEY[m.row.kind] ?? KIND_KEY.other)}</span>
          {m.noAuto ? <span className="dhd-tag" data-tip={t('ui:docs-health.detail.tag.no-auto-tip')}>{t('ui:docs-health.detail.tag.no-auto')}</span> : null}
          {m.broad ? <span className="dhd-tag" data-tip={t('ui:docs-health.detail.tag.broad-tip')}>{t('ui:docs-health.detail.tag.broad')}</span> : null}
          {m.needsFix ? <span className="dhd-fix" data-tip={t('ui:docs-health.detail.needs-fix-tip')}><Warn size={12} />{t('ui:docs-health.detail.needs-fix')}</span> : null}
        </div>
        {closeBtn}
        {path ? <div className={`dhd-path ${DH_MASK_CLASS}`} title={path}>{path}</div> : null}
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
      <div className="dhd-body" role={flow ? 'tabpanel' : undefined}>
        {flow && tab === 'flow' ? flow : (
          <>
            <Verdict m={m} data={data} />
            <Evidence m={m} showAll={showAll} onShowAll={() => setShowAll(true)} />
            <RuleSource m={m} data={data} onOpenDoc={onOpenDoc} />
            <Facts row={m.row} merged={m.mergedLocations} />
          </>
        )}
      </div>
    </aside>
  );
}

/** 판정 칸 — 시안 verdict(). 규칙 문서·규칙 없음·미사용 세 갈래. */
function Verdict({ m, data }: { m: DocDetailModel; data: DocsHealth }): ReactElement {
  const { t } = useTranslation();
  const days = Math.max(1, Math.round((data.range.to - data.range.from) / 86_400_000));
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
          <span>{t('ui:docs-health.detail.count.called')}</span>
          <strong className="data-num">{fmt(m.row.turns)}</strong>
          <p>{t('ui:docs-health.detail.period', { days })}</p>
        </div>
        <dl className="dhd-counts">
          <Count label={t('ui:docs-health.detail.count.called')} value={m.row.turns} />
          <Count label={t('ui:docs-health.detail.count.interrupts')} value={m.row.interrupts} />
          <Count label={t('ui:docs-health.detail.count.failures')} value={m.row.failures} />
        </dl>
        <State tone="info" title={t('ui:docs-health.detail.no-rule.title')} body={t('ui:docs-health.detail.no-rule.body', { name: m.row.name })} />
      </section>
    );
  }
  const h = m.hit;
  const r = m.ratio;
  return (
    <section className="dhd-sec">
      <div className="dhd-verdict">
        <span>{t('ui:docs-health.detail.rate-label')}</span>
        {r.kind === 'rate' ? (
          <strong data-dhd="rate" className="data-num">{Math.round(r.rate * 100)}<small>%</small></strong>
        ) : r.kind === 'count' ? (
          <strong data-dhd="count" data-tip={t('ui:docs-health.detail.ratio.cases-tip', { needed: r.needed })}>
            {t('ui:docs-health.detail.ratio.cases', { total: r.total, needed: r.needed })}
          </strong>
        ) : (
          <strong data-dhd="none">—</strong>
        )}
        <p>{h.manual_turns === 0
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
      </dl>
      {m.noAuto ? <p className="dhd-note">{t('ui:docs-health.detail.no-auto-note')}</p> : null}
      <p className="dhd-scope">
        {m.repoRoot
          ? <>{t('ui:docs-health.detail.scope.repo')} <span className={DH_MASK_CLASS}>{m.repoRoot}</span></>
          : t('ui:docs-health.detail.scope.all')}
      </p>
    </section>
  );
}

/** 근거 턴 — 손으로 한 턴(서버 evidence, 최근 순 최대 20). 묶음의 사람 턴으로 세션 상세를 연다. */
function Evidence({ m, showAll, onShowAll }: { m: DocDetailModel; showAll: boolean; onShowAll: () => void }): ReactElement | null {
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
      {!showAll && all.length > FIRST_TURNS ? (
        <button type="button" className="dhd-more" data-action="all" onClick={onShowAll}>
          <Chevron dir="down" />{t('ui:docs-health.detail.evidence.show-all', { count: all.length })}
        </button>
      ) : null}
      {m.hit.manual_turns > all.length && (showAll || all.length <= FIRST_TURNS) ? (
        <p className="dhd-note">{t('ui:docs-health.detail.evidence.recent-only', { shown: all.length, total: m.hit.manual_turns })}</p>
      ) : null}
    </section>
  );
}

function EvidenceRow({ e }: { e: RuleEvidence }): ReactElement {
  const { t } = useTranslation();
  return (
    <li data-dhd-turn>
      <Link className="dhd-turn" to={sessionPath(e.session_id)} data-tip={t('ui:docs-health.detail.evidence.open-tip')}>
        <span className="dhd-turn-meta data-num">{fmtDate(e.at)}</span>
        <span className={`dhd-turn-cmd ${DH_MASK_CLASS}`}>{e.command_excerpt}</span>
        <span className="dhd-turn-side" title={e.session_id}>{e.session_id.slice(0, 8)}<Chevron /></span>
      </Link>
    </li>
  );
}

/** 규칙 출처 — 규칙 문장(원문)·근거 파일·찾는 명령. 같은 문장에 걸린 다른 문서는 상세로 옮겨 갈 수 있다. */
function RuleSource({ m, data, onOpenDoc }: { m: DocDetailModel; data: DocsHealth; onOpenDoc: (id: number) => void }): ReactElement | null {
  const { t } = useTranslation();
  if (m.rules.length === 0) return null;
  const sigs = [...new Set(m.rules.flatMap((r) => r.signatures))];
  return (
    <section className="dhd-sec">
      <h3>{t('ui:docs-health.detail.rules.title')}<small>{t('ui:docs-health.detail.rules.count', { count: m.rules.length })}</small></h3>
      {m.rules.map((r) => {
        const others = data.rules
          .filter((o) => o.doc !== r.doc && o.sentence === r.sentence && o.source_file === r.source_file)
          .map((o) => data.overview?.docs.find((d) => d.kind === 'skill' && d.name === o.doc))
          .filter((d): d is DocHealthRow => !!d);
        return (
          <figure key={`${r.source_file}:${r.sentence}`} className="dhd-rule">
            <p className={DH_MASK_CLASS}>{r.sentence}</p>
            <small className={DH_MASK_CLASS}>{r.source_file}</small>
            {others.length ? (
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
        {sigs.map((s) => <code key={s} className={`dhd-code ${DH_MASK_CLASS}`}>{s}</code>)}
      </div>
    </section>
  );
}

/** 문서 정보(접힘) — 호출 수·걸린 프로젝트·실제 모델·마지막 호출. */
function Facts({ row, merged }: { row: DocHealthRow; merged: number }): ReactElement {
  const { t } = useTranslation();
  const model = row.actual_models[0]?.model ?? null;
  return (
    <section className="dhd-sec">
      <details className="dhd-fold">
        <summary><Chevron dir="down" /> {t('ui:docs-health.detail.facts.title')}</summary>
        <dl className="dhd-facts">
          <dt>{t('ui:docs-health.detail.facts.calls')}</dt><dd className="data-num">{t('ui:docs-health.detail.facts.calls-value', { count: row.calls })}</dd>
          <dt>{t('ui:docs-health.detail.facts.projects')}</dt>
          <dd>
            <span className={DH_MASK_CLASS}>{row.projects.join(', ') || '—'}</span>
            {merged > 1 ? <span className="dhd-faint"> {t('ui:docs-health.detail.facts.merged', { count: merged })}</span> : null}
          </dd>
          <dt>{t('ui:docs-health.detail.facts.model')}</dt><dd>{model ?? <span className="dhd-faint">{t('ui:docs-health.detail.facts.model-session')}</span>}</dd>
          <dt>{t('ui:docs-health.detail.facts.last-called')}</dt><dd className="data-num">{row.last_called_at ? fmtDate(row.last_called_at) : '—'}</dd>
        </dl>
      </details>
    </section>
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
      <Info size={14} />
      <div><b>{title}</b><p>{body}</p></div>
    </div>
  );
}

/** 문서 종류 → 언어리소스 키. 모르는 종류(옛 이름 등)는 other. 키를 통째로 적어 미사용 키 검사가 읽게 한다. */
const KIND_KEY: Record<string, string> = {
  skill: 'ui:docs-health.detail.kind.skill',
  agent: 'ui:docs-health.detail.kind.agent',
  command: 'ui:docs-health.detail.kind.command',
  other: 'ui:docs-health.detail.kind.other',
};
const TAB_KEY: Record<Tab, string> = {
  evidence: 'ui:docs-health.detail.tab.evidence',
  flow: 'ui:docs-health.detail.tab.flow',
};
