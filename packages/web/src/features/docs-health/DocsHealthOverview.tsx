/**
 * features/docs-health/DocsHealthOverview.tsx — 문서 건강 본 화면 1차 (5.0)
 *
 * 책임:
 *  - 상태: 읽는 중(aria-busy) · 읽지 못함(없음과 구분, 다시 시도, CON-019) · 데이터 없음 · 다시 계산 중.
 *  - 요약 띠 네 칸(손볼 문서·불린 문서·안 불린 문서·헛도는 호출) + 기준 줄(기간·사람 입력·자동 입력 제외·판정 보류·규칙 범위).
 *  - 손볼 문서 목록: 규칙 놓침(manual_turns) 많은 순. 넓은 규칙(broad)·자동 호출 대상 아님은 손볼 수에서 빼고(K9·K2)
 *    넓은 규칙은 따로 '넓은 규칙' 묶음에 색 없이 둔다(행동 글자 '규칙 확인'). 이름이 바뀐 문서(ghost) 묶음.
 *  - 불린 턴과 지침 적용 중(guided_turns)은 가운데점 없이 두 칸으로 나눈다.
 *  - 서버가 규칙 파일을 다 읽지 못했으면(rules_unread) 기준 줄에 밝히고, 「규칙이 없습니다」·「모든 규칙이 지켜졌습니다」 라고 하지 않는다.
 *  - 규칙이 없으면(①) 손볼 칸은 빈 값과 안내, 놓침 0(②)이면 '모든 규칙이 지켜졌습니다', 판정 보류(④)는 따로 센다(CON-030).
 *
 * 숫자 색: 히트율에는 문턱 색을 칠하지 않는다(K10). 주의 색은 손볼 문서 표식(.dh-fix-mark)에만.
 * 가리기: 명령 서명·규칙 범위(저장소 경로)는 DH_MASK_CLASS.
 * 의존성: lib/docs-health-api(DocsHealthState·deriveDocsHealthState), ./parts. CSS: meta-docs.css "문서 건강" 절.
 * 호출 흐름: MetaDocsLayout [문서] 탭 → useDocsHealth → <DocsHealthOverview health onOpenDoc>.
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { fmt } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { StableFrame } from '../../components/StableFrame';
import { PrivacyGuard } from '../../components/PrivacyGuard';
import { useTranslation } from 'react-i18next';
import {
  docPathOf,
  type DocHealthRow,
  deriveDocsHealthState,
  distinctRules,
  rateRatio,
  type DocRate,
  type DocsHealth,
  type DocsHealthState,
  type RuleHit,
} from '../../lib/docs-health-api';
import { BroadRuleTag, DH_MASK_CLASS, DocKindTag, RatioText, RuleRatioText, rootProjectName, useProjectAliasOf } from './parts';
import { useDocsHealthPeriodLabel } from './period-label';
import { SkText } from './SkText';
import { ReadNote } from './ReadNote';

/** 문서 행을 열 때 넘기는 값 — id 가 없으면(카탈로그에 없는 문서) 그래프 재중심만 한다. */
export interface OpenDocTarget {
  id: number | null;
  kind: string;
  name: string;
}

interface Props {
  health: DocsHealthState;
  onOpenDoc: (doc: OpenDocTarget) => void;
  /** 높이를 기억하는 이름(프로젝트·기간) — 창을 새로 열어도 읽는 동안의 틀이 지난번과 같은 크기다. */
  frameName?: string;
}

const DAY_MS = 86_400_000;
/** 이름이 바뀐 문서 묶음에서 처음 보이는 줄 수 — 나머지는 [n개 더 보기]. */
const GHOST_PREVIEW = 3;
/** 스켈레톤 행 수 — 손볼 문서 칸(.dh-fix-box, 높이는 CSS)을 채울 만큼. 넘친 행은 칸이 자른다. */
const SKELETON_ROWS = 10;

export function DocsHealthOverview({ health, onOpenDoc, frameName = '' }: Props): ReactElement {
  const { t } = useTranslation();
  const loading = health.status === 'loading' || (health.status === 'ready' && !health.data);
  const failed = !loading && (health.status === 'unreadable' || !health.data);
  let kind = '';
  let body: ReactNode;
  if (loading) {
    body = <OverviewSkeleton />;
  } else if (failed || !health.data) {
    kind = ' dh-state';
    body = (
      <>
        <p className="dh-state-title">{t('ui:docs-health.state.failed-title')}</p>
        <p className="dh-faint">{t('ui:docs-health.state.failed-body')}</p>
        <button type="button" className="control quiet" onClick={health.refresh}>{t('ui:docs-health.state.retry')}</button>
      </>
    );
  } else if (deriveDocsHealthState(health.data).noData) {
    kind = ' dh-state';
    body = (
      <>
        <p className="dh-state-title">{t('ui:docs-health.state.empty-title')}</p>
        <p className="dh-faint">{t('ui:docs-health.state.empty-body')}</p>
      </>
    );
  } else {
    body = (
      <>
        <SummaryStrip data={health.data} health={health} />
        <FixSection data={health.data} onOpenDoc={onOpenDoc} />
      </>
    );
  }
  // 상태가 바뀌어도 상자(section)는 하나고, 기다리던 자리보다 줄지 않는다(StableFrame). guess 0 = 스켈레톤의 높이가 곧 자리다.
  return (
    <StableFrame id={`docs-overview|${frameName}`} pending={loading} guess={0} remember={!failed}>
      <section className={`dh-overview${kind}`} aria-label={t('ui:docs-health.section.aria')} aria-busy={loading || undefined} role={failed ? 'alert' : undefined}>
        {body}
      </section>
    </StableFrame>
  );
}

/** 읽는 동안의 요약 띠·손볼 문서 — 이름과 머리는 진짜 글자, 값 자리만 스켈레톤. 클래스가 같아 값이 와도 칸이 움직이지 않는다. */
function OverviewSkeleton(): ReactElement {
  const { t } = useTranslation();
  // 칸 이름(data-basis)은 값이 온 뒤와 같다 — 좁은 폭에서 같은 칸이 빠진다.
  const basis = [
    ['human', 'ui:docs-health.strip.basis', 32],
    ['auto', 'ui:docs-health.strip.excluded', 8],
    ['held', 'ui:docs-health.strip.held', 6],
    ['scope', 'ui:docs-health.strip.scope', 8],
  ] as const;
  const cells = ['ui:docs-health.strip.fix', 'ui:docs-health.strip.called', 'ui:docs-health.strip.unused', 'ui:docs-health.strip.ghost'];
  return (
    <>
      <div className="dh-strip-wrap">
        <div className="dh-strip">
          {cells.map((k) => (
            <div className="dh-cell" key={k}><span className="dh-cell-label">{t(k)}</span><b className="dh-num"><SkText chars={3} /></b></div>
          ))}
        </div>
        <dl className="dh-basis" aria-hidden="true">
          <div data-basis="period"><dd><SkText chars={10} /></dd></div>
          {basis.map(([id, k, chars]) => <div key={id} data-basis={id}><dt>{t(k)}</dt><dd><SkText chars={chars} /></dd></div>)}
        </dl>
        <ReadNote><span role="status">{t('ui:docs-health.state.loading')}</span></ReadNote>
      </div>
      <div className="dh-fix">
        <div className="dh-section-head"><h3>{t('ui:docs-health.fix.title')}</h3><span className="dh-faint">{t('ui:docs-health.fix.order')}</span></div>
        <div className="dh-fix-box">
          <div className="dh-table" aria-hidden="true">
            <FixHead serverRate />
            {Array.from({ length: SKELETON_ROWS }, (_, i) => (
              <div className="dh-row" key={i}>
                <span className="dh-row-main">
                  <span className="dh-name-line"><span className="dh-doc-name"><SkText chars={18} /></span></span>
                  <span className="dh-sentence-line"><span className="dh-sentence"><SkText chars={44} /></span></span>
                </span>
                <span className="dh-called-cell"><SkText chars={12} /></span>
                <span className="dh-col-num" data-col="guided"><SkText chars={3} /></span>
                <span className="dh-col-num" data-col="rate"><SkText chars={4} /></span>
                <span className="dh-col-num" data-col="manual"><SkText chars={3} /></span>
                <span className="dh-go"><SkText chars={6} /></span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

// ── 요약 띠 ────────────────────────────────────────────────────────────────

function SummaryStrip({ data, health }: { data: DocsHealth; health: DocsHealthState }): ReactElement {
  const { t } = useTranslation();
  const view = deriveDocsHealthState(data);
  const ov = data.overview;
  const held = view.heldTotal;
  const days = Math.max(1, Math.round((data.range.to - data.range.from) / DAY_MS));
  const periodLabel = useDocsHealthPeriodLabel(days, 'ui:docs-health.strip.period');
  return (
    <div className="dh-strip-wrap">
      <div className="dh-strip" role="list" aria-label={t('ui:docs-health.strip.aria')}>
        <StripCell
          id="fix"
          label={t('ui:docs-health.strip.fix')}
          value={view.noRules ? null : view.needsFix}
          tip={!view.noRules ? t('ui:docs-health.strip.fix-tip') : data.rules_unread ? t('ui:docs-health.strip.rules-unread-tip') : t('ui:docs-health.strip.fix-none-tip')}
          alert={!view.noRules && view.needsFix > 0}
        />
        <StripCell id="called" label={t('ui:docs-health.strip.called')} value={ov ? ov.summary.called : null} tip={t('ui:docs-health.strip.called-tip')} />
        <StripCell id="unused" label={t('ui:docs-health.strip.unused')} value={ov ? ov.summary.unused : null} tip={t('ui:docs-health.strip.unused-tip')} />
        <StripCell id="ghost" label={t('ui:docs-health.strip.ghost')} value={ov ? view.ghostCalls : null} tip={t('ui:docs-health.strip.ghost-tip')} />
      </div>
      <dl className="dh-basis">
        <div data-basis="period" data-count={days} data-tip={t('ui:docs-health.strip.period-tip')}>
          <dd>{periodLabel}</dd>
        </div>
        <div data-basis="human" data-count={data.rule_summary.human_turns} data-tip={t('ui:help.glossary.person-turn.desc')}>
          <dt>{t('ui:docs-health.strip.basis')}</dt>
          <dd>
            {data.rule_summary.instructed_turns > 0
              ? t('ui:docs-health.strip.basis-value-instructed', { human: fmt(data.rule_summary.human_turns), instructed: fmt(data.rule_summary.instructed_turns) })
              : t('ui:docs-health.strip.basis-value', { count: data.rule_summary.human_turns })}
          </dd>
        </div>
        <div data-basis="auto" data-count={data.rule_summary.auto_only_turns} data-tip={t('ui:docs-health.strip.excluded-tip')}>
          <dt>{t('ui:docs-health.strip.excluded')}</dt>
          <dd>{t('ui:docs-health.strip.excluded-value', { count: data.rule_summary.auto_only_turns })}</dd>
        </div>
        {held > 0 ? (
          <div data-basis="held" data-count={held} data-tip={t('ui:docs-health.strip.held-tip')}>
            <dt>{t('ui:docs-health.strip.held')}</dt>
            <dd>{t('ui:docs-health.strip.held-value', { count: held })}</dd>
          </div>
        ) : null}
        <ScopeItem data={data} />
        {data.rules_unread ? (
          <div data-basis="rules-unread" data-tip={t('ui:docs-health.strip.rules-unread-tip')}>
            <dt>{t('ui:docs-health.strip.rules-unread')}</dt>
            <dd>{t('ui:docs-health.strip.rules-unread-value')}</dd>
          </div>
        ) : null}
      </dl>
      <ReadNote view={health.view} failed={health.failed} onRetry={health.refresh}>
        {/* 자리는 늘 잡아 두고 보이기만 바꾼다 — 화면을 다시 열 때마다 줄이 늘었다 줄지 않게. */}
        <span className="dh-refreshing" role="status" data-on={health.refreshing ? 'true' : 'false'}>{t('ui:docs-health.strip.refreshing')}</span>
      </ReadNote>
    </div>
  );
}

function StripCell({ id, label, value, tip, alert = false }: { id: string; label: string; value: number | null; tip: string; alert?: boolean }): ReactElement {
  return (
    <div className={alert ? 'dh-cell dh-cell-alert' : 'dh-cell'} role="listitem" data-cell={id} data-tip={tip}>
      <span className="dh-cell-label">{label}</span>
      <b className="dh-num">{value === null ? '-' : value}</b>
    </div>
  );
}

/** 규칙 범위 — 규칙 파일이 있는 저장소. 저장소를 모르는 규칙이 하나라도 있으면 '모든 저장소'. */
function ScopeItem({ data }: { data: DocsHealth }): ReactElement | null {
  const { t } = useTranslation();
  const projectAlias = useProjectAliasOf(data);
  if (data.rules.length === 0) return null;
  const roots = data.rules.map((r) => r.repo_root);
  const all = roots.some((r) => !r);
  // 규칙 범위 = 저장소 루트의 프로젝트 이름들. 가리는 중이면 '프로젝트 n' 별칭(5.0.1 E5).
  const names = [...new Set(roots.filter((r): r is string => !!r).map(rootProjectName))].map(projectAlias);
  return (
    <div data-basis="scope" data-tip={t('ui:docs-health.strip.scope-tip')}>
      <dt>{t('ui:docs-health.strip.scope')}</dt>
      {/* 이름이 많으면 한 줄에서 잘린다(.dh-basis) — 전체는 툴팁. 가리는 중이면 이름이 이미 별칭이다. */}
      <dd className={all ? undefined : DH_MASK_CLASS} data-tip={all ? undefined : names.join(', ')}>{all ? t('ui:docs-health.strip.scope-all') : names.join(', ')}</dd>
    </div>
  );
}

// ── 손볼 문서 ──────────────────────────────────────────────────────────────

function FixSection({ data, onOpenDoc }: { data: DocsHealth; onOpenDoc: (doc: OpenDocTarget) => void }): ReactElement {
  const { t } = useTranslation();
  const view = deriveDocsHealthState(data);
  const ov = data.overview;
  const idOf = (h: RuleHit): number | null => {
    const docs = ov?.docs ?? [];
    return (docs.find((d) => d.name === h.doc && d.kind === h.kind) ?? docs.find((d) => d.name === h.doc))?.id ?? null;
  };
  const missed = data.rule_hits.filter((h) => h.manual_turns > 0).sort((a, b) => b.manual_turns - a.manual_turns || a.doc.localeCompare(b.doc));
  const fix = missed.filter((h) => !h.broad && h.auto_invocable);
  const broad = missed.filter((h) => h.broad);
  const ghost = ov?.ghost ?? [];
  const ruleCount = distinctRules(data.rules).length;
  const open = (h: RuleHit) => onOpenDoc({ id: idOf(h), kind: h.kind, name: h.doc });
  // 서버가 제때 불림 구성(docs[].rate)을 주면 비율 칸을 그것으로 바꾼다(기획 결정 2 — 한 줄에 비율 둘 금지).
  //   옛 서버(rate 없음)는 5.0 규칙 기반 비율 그대로. 머리도 같은 기준으로 고른다.
  const docOf = (h: RuleHit): DocHealthRow | null => {
    const id = idOf(h);
    return (id != null ? ov?.docs.find((d) => d.id === id) : null) ?? null;
  };
  const rateOf = (h: RuleHit): DocRate | null => docOf(h)?.rate ?? null;
  const pathOf = (h: RuleHit): string | null => { const doc = docOf(h); return doc && docPathOf(doc); };
  const serverRate = missed.some((h) => rateOf(h) !== null);

  let body: ReactNode;
  if (view.noRules && data.rules_unread) {
    body = (
      <div className="dh-note">
        <p className="dh-state-title">{t('ui:docs-health.fix.unread-title')}</p>
        <p className="dh-faint">{t('ui:docs-health.fix.unread-body')}</p>
      </div>
    );
  } else if (view.noRules) {
    body = (
      <div className="dh-note">
        <p className="dh-state-title">{t('ui:docs-health.fix.no-rule-title')}</p>
        <p className="dh-faint">{t('ui:docs-health.fix.no-rule-body')}</p>
        <p className="dh-faint">{t('ui:docs-health.fix.no-rule-note')}</p>
      </div>
    );
  } else {
    body = (
      <>
        {/* 판정할 턴(사람 입력·새 지시)이 0이면 '지켜졌다'가 아니라 판정할 턴이 없다(없음과 지켜짐을 나눈다, 직접 대조 #5). */}
        {fix.length === 0 ? (
          <p className="dh-note dh-faint" data-group="fix">
            {data.rule_summary.human_turns + data.rule_summary.instructed_turns === 0 ? t('ui:docs-health.fix.no-human') : data.rules_unread ? t('ui:docs-health.fix.zero-unread') : t('ui:docs-health.fix.zero')}
          </p>
        ) : null}
        {fix.length > 0 ? (
          <div className="dh-table" role="table" data-group="fix">
            <FixHead serverRate={serverRate} />
            {fix.map((h) => <FixRow key={`${h.kind}:${h.doc}`} hit={h} rate={rateOf(h)} path={pathOf(h)} onOpen={() => open(h)} />)}
          </div>
        ) : null}
        {broad.length > 0 ? (
          <div className="dh-table dh-group" role="table" data-group="broad">
            <p className="dh-group-title">{t('ui:docs-health.fix.broad-group')}</p>
            {broad.map((h) => <FixRow key={`${h.kind}:${h.doc}`} hit={h} rate={rateOf(h)} path={pathOf(h)} broad onOpen={() => open(h)} />)}
          </div>
        ) : null}
      </>
    );
  }
  return (
    <div className="dh-fix">
      <div className="dh-section-head">
        <h3>{t('ui:docs-health.fix.title')}</h3>
        {view.noRules ? null : <span className="dh-faint">{t('ui:docs-health.fix.order')}</span>}
        {/* 손볼 문서 수는 위 요약 칸에 있다. 같은 칸에 함께 두지만 손볼 문서로 세지 않는 두 묶음은 이름과 수를 따로 적는다. */}
        {!view.noRules && broad.length > 0 ? <span className="dh-faint" data-broad-count={broad.length}>{t('ui:docs-health.fix.broad-count', { count: broad.length })}</span> : null}
        {ghost.length > 0 ? <span className="dh-faint" data-ghost-count={ghost.length}>{t('ui:docs-health.fix.ghost-count', { count: ghost.length })}</span> : null}
        {ruleCount > 0 ? <span className="dh-faint" data-rule-count={ruleCount}>{t('ui:docs-health.fix.rules-count', { count: ruleCount })}</span> : null}
      </div>
      {/* 줄 수와 상관없이 높이가 같은 칸 — 넘치면 안에서 내려 본다. 아래 목록이 값에 밀리지 않는다. */}
      <div className="dh-fix-box">
        {body}
        {ghost.length > 0 ? <GhostGroup ghost={ghost} /> : null}
      </div>
    </div>
  );
}

function GhostGroup({ ghost }: { ghost: NonNullable<DocsHealth['overview']>['ghost'] }): ReactElement {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = all ? ghost : ghost.slice(0, GHOST_PREVIEW);
  const rest = ghost.length - GHOST_PREVIEW;
  return (
    <div className="dh-table dh-group" role="table" data-group="ghost">
      <p className="dh-group-title">{t('ui:docs-health.fix.ghost-group')}</p>
      {shown.map((g) => (
        <div className="dh-row dh-row-static" role="row" key={`${g.kind}:${g.name}`} data-doc={g.name}>
          <span className="dh-row-main" role="cell">
            <span className="dh-name-line">
              <DocKindTag kind="ghost" iconOnly />
              <span className="dh-doc-name">{g.name}</span>
            </span>
            <span className="dh-sentence-line">
              <span className="dh-sentence">{t('ui:docs-health.fix.ghost-sentence', { count: g.calls })}</span>
            </span>
          </span>
          <span className="dh-faint" role="cell">{t('ui:docs-health.fix.ghost-unregistered')}</span>
          <span className="dh-go" role="cell">{t('ui:docs-health.fix.ghost-go')}</span>
        </div>
      ))}
      {rest > 0 ? (
        <button type="button" className="dh-more" data-action="more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? t('ui:docs-health.fix.ghost-less') : t('ui:docs-health.fix.ghost-more', { count: rest })}
        </button>
      ) : null}
    </div>
  );
}

function FixHead({ serverRate }: { serverRate: boolean }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="dh-row dh-row-head" role="row">
      <span role="columnheader">{t('ui:docs-health.fix.col-doc')}</span>
      <span role="columnheader" className="dh-col-num">{t('ui:docs-health.fix.col-called')}</span>
      <span role="columnheader" className="dh-col-num" data-tip={t('ui:docs-health.fix.col-guided-tip')}>{t('ui:docs-health.fix.col-guided')}</span>
      {serverRate ? (
        <span role="columnheader" className="dh-col-num" data-tip={t('ui:docs-health.judge.rate.label-tip')}>{t('ui:docs-health.judge.rate.label')}</span>
      ) : (
        <span role="columnheader" className="dh-col-num">{t('ui:docs-health.fix.col-rate')}</span>
      )}
      <span role="columnheader" className="dh-col-num" data-tip={t('ui:docs-health.fix.col-manual-tip')}>{t('ui:docs-health.fix.col-manual')}</span>
      <span role="columnheader" />
    </div>
  );
}

function FixRow({ hit, rate, path, broad = false, onOpen }: { hit: RuleHit; rate: DocRate | null; path: string | null; broad?: boolean; onOpen: () => void }): ReactElement {
  const privacyMasked = usePrivacyAlias().masked;
  const { t } = useTranslation();
  const total = hit.called_turns + hit.manual_turns;
  const pct = total > 0 ? Math.round((hit.called_turns / total) * 100) : 0;
  return (
    <div className={broad ? 'dh-row dh-row-broad' : 'dh-row'} role="row" data-doc={hit.doc} {...copyTarget({ path }, privacyMasked)}>
      <button type="button" className="dh-row-main" role="cell" onClick={onOpen}>
        <span className="dh-name-line">
          {broad ? null : <span className="dh-fix-mark" aria-hidden="true" />}
          <DocKindTag kind={hit.kind} iconOnly />
          <span className="dh-doc-name">{hit.doc}</span>
          {broad ? <BroadRuleTag /> : null}
        </span>
        <span className="dh-sentence-line">
          <span className="dh-sentence" data-called={hit.called_turns} data-total={total}>
            {t('ui:docs-health.fix.sentence', { total, called: hit.called_turns })}
          </span>
          <span className="dh-sigs">
            {/* 찾는 명령은 규칙에서 뽑은 일반 명령이라 가리는 중에도 보인다(기획 결정 C). 전체는 툴팁. */}
            {hit.signatures.map((s) => <code key={s} className="dh-sig" data-tip={s}>{s}</code>)}
          </span>
        </span>
      </button>
      <span role="cell" className="dh-called-cell">
        {/* 분모 0(사례 없음, K5 보강)이면 막대 칸을 비운다. */}
        {total > 0 ? <span className="dh-meter" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span> : <span className="dh-meter-empty" aria-hidden="true" />}
        <span className="dh-col-num" data-col="called">{hit.called_turns}</span>
        <small className="dh-faint">/ {total}</small>
      </span>
      <span role="cell" className="dh-col-num dh-faint" data-col="guided">{hit.guided_turns}</span>
      <span role="cell" className="dh-col-num" data-col="rate">{rate ? <RatioText r={rateRatio(rate)} /> : <RuleRatioText rule={hit} />}</span>
      <span role="cell" className="dh-col-num" data-col="manual">{hit.manual_turns}</span>
      {/* 화살표가 있어 단추로 보인다 — 이름 단추와 같은 문서를 연다(bug-02 가벼운 것). */}
      <button type="button" role="cell" className="dh-go" onClick={onOpen}>{broad ? t('ui:docs-health.fix.broad-go') : t('ui:docs-health.fix.go')}</button>
    </div>
  );
}
