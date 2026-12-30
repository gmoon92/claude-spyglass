/**
 * features/docs-health/flow/DocsFlowView.tsx — 연계 흐름 그리기(5.1 HR4, 시안 docs-flow.js)
 *
 * 1차 상위 흐름 문장(본 화면은 기간 전체 상위 3, 패널은 가운데 문서가 낀 상위 3), 2차 가운데 문서 앞·뒤 그래프(선 네 종류,
 * 굵기 = 호출 턴), 범례, 3차 선을 누르면 근거 턴 목록. 원인처럼 쓰지 않는다 — child 만 "불림", 나머지는 "이어짐".
 * 손으로 한 실행은 규칙이 있는 문서가 낀 흐름만 숫자(K11 적용 뒤 놓침), 지침 적용 중은 턴 칸 아래 보조 줄.
 * 가리기: 근거 발췌는 PrivacyGuard input, 프로젝트는 project 별칭. 문서 이름은 가리지 않는다(문서 표와 같다).
 *
 * 상태(데이터 읽기·가운데·고른 선)는 DocsHealthFlowSection 이 갖고 이 파일은 그리기만 한다.
 * 의존성: flow-model, lib/docs-health-flow-api(타입), ShellIcon, PrivacyGuard, browse-route sessionTurnPath.
 */
import type { ReactElement, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { DocsFlow, FlowDocRef, FlowEdge, FlowEvidence, FlowRel } from '../../../lib/docs-health-flow-api';
import { PrivacyGuard } from '../../../components/PrivacyGuard';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { copyTarget } from '../../../lib/copy-target';
import { sessionTurnPath } from '../../../app/browse-route';
import { fmtDayTime } from '../../../lib/formatters';
import { ShellIcon, type ShellIconName } from '../../../app/shell/ShellIcon';
import { DH_MASK_CLASS } from '../parts';
import { SkText } from '../SkText';
import { EVIDENCE_FIRST } from './use-docs-flow';
import { linesAround, sameDoc, strokeWidth, type FlowLine } from './flow-model';

/** 앞·뒤 칸에 그리는 문서 수(본 화면) — 나머지는 "외 n개". 패널은 2. */
const SIDE_MAX = 6;
const SIDE_MAX_COMPACT = 2;
const TOP_COMPACT = 3;

const REL_KEYS: Record<FlowRel, string> = {
  child: 'ui:docs-health.flow.rel.child',
  same: 'ui:docs-health.flow.rel.same',
  next: 'ui:docs-health.flow.rel.next',
  co: 'ui:docs-health.flow.rel.co',
};
const SENT_KEYS: Record<FlowRel, string> = {
  child: 'ui:docs-health.flow.sent.child',
  same: 'ui:docs-health.flow.sent.same',
  next: 'ui:docs-health.flow.sent.next',
  co: 'ui:docs-health.flow.sent.co',
};
const WHAT_KEYS = {
  skill: 'ui:docs-health.flow.what.skill',
  guided: 'ui:docs-health.flow.what.guided',
  manual: 'ui:docs-health.flow.what.manual',
} as const;
const kindIcon = (k: string): ShellIconName => (k === 'agent' ? 'agent' : k === 'command' ? 'terminal' : 'skill');
const trim = (s: string, n: number): string => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);
const A = '\u0001a\u0001';
const B = '\u0001b\u0001';

export interface DocsFlowViewProps {
  flow: DocsFlow;
  center: FlowDocRef;
  compact?: boolean;
  selectedKey: string | null;
  onSelect: (key: string | null, center?: FlowDocRef) => void;
  onRecenter: (doc: FlowDocRef) => void;
  evidence: { status: 'idle' | 'loading' | 'ready' | 'unreadable'; data: FlowEvidence | null };
  onMoreEvidence: () => void;
  projectAliasNo?: Record<string, number>;
}

/** 문장 — 번역문의 {{a}}·{{b}} 자리에 굵은 문서 이름을 넣는다. */
function Sentence({ rel, from, to }: { rel: FlowRel; from: string; to: string }): ReactElement {
  const { t } = useTranslation();
  const parts = t(SENT_KEYS[rel], { a: A, b: B }).split('\u0001');
  return (
    <span className="fl-sent">
      {parts.map((p, i) => (p === 'a' ? <b key={i}>{from}</b> : p === 'b' ? <b key={i}>{to}</b> : <span key={i}>{p}</span>))}
    </span>
  );
}

function TopRows({ edges, compact, selectedKey, onSelect }: { edges: FlowEdge[]; compact?: boolean; selectedKey: string | null; onSelect: DocsFlowViewProps['onSelect'] }): ReactElement | null {
  const { t } = useTranslation();
  if (edges.length === 0) return null;
  return (
    <div className={`fl-top${compact ? ' compact' : ''}`} role="list">
      {compact ? null : (
        <div className="fl-top-row fl-top-head" aria-hidden="true">
          <span />
          <span>{t('ui:docs-health.flow.col-flow')}</span>
          <span data-tip={t('ui:docs-health.flow.col-turns-tip')}>{t('ui:docs-health.flow.col-turns')}</span>
          <span data-tip={t('ui:docs-health.flow.col-manual-tip')}>{t('ui:docs-health.flow.col-manual')}</span>
          <span>{t('ui:docs-health.flow.col-rel')}</span>
        </div>
      )}
      {edges.map((e) => (
        <button
          key={e.key}
          type="button"
          role="listitem"
          className={`fl-top-row${selectedKey === e.key ? ' is-selected' : ''}`}
          onClick={() => onSelect(selectedKey === e.key ? null : e.key, compact ? undefined : e.from)}
        >
          <span className={`dh-fix-mark${e.manual > 0 ? '' : ' is-empty'}`} aria-hidden="true" />
          <Sentence rel={e.rel} from={e.from.name} to={e.to.name} />
          <span className="fl-count">
            <span className="data-num">{e.turns}</span>
            {e.guided > 0 ? <small className="fl-subline" data-tip={t('ui:docs-health.flow.guided-tip')}>{t('ui:docs-health.flow.guided-sub', { count: e.guided })}</small> : null}
          </span>
          {e.ruled ? <span className={`data-num${e.manual > 0 ? '' : ' faint'}`}>{e.manual}</span> : <span data-tip={t('ui:docs-health.flow.no-rule')} />}
          <span className="fl-rel">{t(REL_KEYS[e.rel])}<ShellIcon name="chevron-right" /></span>
        </button>
      ))}
    </div>
  );
}

interface GraphProps {
  lines: FlowLine[];
  center: FlowDocRef;
  compact?: boolean;
  selectedKey: string | null;
  onSelect: DocsFlowViewProps['onSelect'];
  onRecenter: DocsFlowViewProps['onRecenter'];
}

/** 그래프 — 본 화면은 앞·가운데·뒤 세 칸(가로), 패널은 앞(위)·가운데·뒤(아래) 세로. 같은 턴 순서 모름은 가운데 옆·아래. */
function Graph({ lines, center, compact, selectedKey, onSelect, onRecenter }: GraphProps): ReactElement {
  const { t } = useTranslation();
  const max = compact ? SIDE_MAX_COMPACT : SIDE_MAX;
  const prev = lines.filter((l) => l.dir === 'prev');
  const next = lines.filter((l) => l.dir === 'next');
  const co = lines.filter((l) => l.dir === 'co').slice(0, compact ? 1 : 2);
  const L = prev.slice(0, max);
  const R = next.slice(0, max);
  const moreL = prev.length - L.length;
  const moreR = next.length - R.length;
  const maxTurns = Math.max(1, ...lines.map((l) => l.edge.turns));
  const nh = 28;

  const node = (x: number, y: number, w: number, l: FlowLine, cls = ''): ReactElement => {
    const chars = Math.floor((w - 46) / 6.6);
    const sel = selectedKey === l.edge.key ? ' is-path' : '';
    const tip = [
      t('ui:docs-health.flow.node-tip', { name: l.other.name, count: l.edge.turns }),
      l.edge.guided > 0 ? t('ui:docs-health.flow.guided-sub', { count: l.edge.guided }) : '',
      l.edge.manual > 0 ? t('ui:docs-health.flow.manual-mark', { count: l.edge.manual }) : '',
    ].filter(Boolean).join(', ');
    return (
      <g
        key={`n-${l.edge.key}`}
        className={`fl-node ${cls}${sel}`}
        tabIndex={0}
        role="button"
        aria-label={`${l.other.name} ${t(REL_KEYS[l.edge.rel])} ${l.edge.turns}`}
        data-tip={tip}
        aria-description={tip}
        onClick={() => onSelect(selectedKey === l.edge.key ? null : l.edge.key)}
        onDoubleClick={() => onRecenter(l.other)}
        onKeyDown={(ev) => {
          if (ev.key !== 'Enter') return;
          ev.preventDefault();
          if (ev.shiftKey) onRecenter(l.other);
          else onSelect(selectedKey === l.edge.key ? null : l.edge.key);
        }}
      >
        <rect x={x} y={y} width={w} height={nh} rx={4} />
        <ShellIcon name={kindIcon(l.other.kind)} className="kd" x={x + 8} y={y + 8} size={12} />
        <text className="nm" x={x + 26} y={y + 18}>{trim(l.other.name, l.edge.manual > 0 ? chars - 8 : chars)}</text>
        {l.edge.manual > 0 ? <text className="fl-manual" x={x + w - 26} y={y + 18}>{t('ui:docs-health.flow.manual-mark', { count: l.edge.manual })}</text> : null}
        <text className="ct" x={x + w - 8} y={y + 18}>{l.edge.turns}</text>
      </g>
    );
  };
  const edge = (d: string, l: FlowLine, end: [number, number] | null, vertical: boolean): ReactElement => {
    const w = strokeWidth(l.edge.turns, maxTurns);
    const a = 5 + w;
    const dash = l.edge.rel === 'same' ? `${(4 + w * 1.6).toFixed(1)} ${(3 + w * 1.2).toFixed(1)}`
      : l.edge.rel === 'next' ? `${(0.5 + w * 0.3).toFixed(1)} ${(3 + w * 1.4).toFixed(1)}` : undefined;
    const head = l.edge.rel === 'co' || !end ? null : vertical
      ? `M${end[0] - a * 0.6},${end[1] - a} L${end[0]},${end[1]} L${end[0] + a * 0.6},${end[1] - a} z`
      : `M${end[0] - a},${end[1] - a * 0.6} L${end[0]},${end[1]} L${end[0] - a},${end[1] + a * 0.6} z`;
    return (
      <g key={`e-${l.edge.key}`} className={`fl-edge ${l.edge.rel}${selectedKey === l.edge.key ? ' is-path' : ''}`} data-tip={`${l.edge.from.name} ${t(REL_KEYS[l.edge.rel])} ${l.edge.to.name} ${l.edge.turns}`} onClick={() => onSelect(selectedKey === l.edge.key ? null : l.edge.key)}>
        <path className="hit" d={d} />
        <path className="ln" d={d} strokeWidth={w} strokeDasharray={dash} />
        {head ? <path className="fl-head" d={head} /> : null}
      </g>
    );
  };
  const centerNode = (x: number, y: number, w: number): ReactElement => (
    <g className="fl-node center">
      <rect x={x} y={y} width={w} height={nh} rx={4} />
      <ShellIcon name={kindIcon(center.kind)} className="kd" x={x + 8} y={y + 8} size={12} />
      <text className="nm" x={x + 26} y={y + 18}>{trim(center.name, Math.floor((w - 30) / 6.6))}</text>
    </g>
  );
  const moreText = (n: number, x: number, y: number, anchorEnd = false): ReactElement => (
    <text className="fl-more-text" x={x} y={y} textAnchor={anchorEnd ? 'end' : 'start'}>{t('ui:docs-health.flow.more', { count: n })}</text>
  );

  if (compact) {
    const W = 340, gap = 12, nw = (W - gap) / 2, top = 18, cy = top + nh + 40, nTop = cy + nh + 40;
    const H = nTop + nh + (moreR > 0 ? 22 : 8);
    const cx = (W - nw) / 2;
    const cw = nw;
    // 순서 모름 선이 있으면 가운데 문서를 왼쪽에 두고 그 오른쪽에 순서 모름 문서를 둔다.
    const ccx = co.length ? 0 : cx;
    const pos = (i: number, n: number, y: number): [number, number] => [n === 1 ? cx : i * (nw + gap), y];
    const spread = (i: number, n: number): number => ccx + (cw * (i + 1)) / (n + 1);
    const vcurve = (x1: number, y1: number, x2: number, y2: number): string => { const m = (y1 + y2) / 2; return `M${x1},${y1} C${x1},${m} ${x2},${m} ${x2},${y2}`; };
    return (
      <svg className="fl-svg" viewBox={`0 0 ${W} ${Math.ceil(H)}`} role="img" aria-label={t('ui:docs-health.flow.graph-aria', { name: center.name })}>
        {L.length ? <text className="fl-col start" x={0} y={11}>{t('ui:docs-health.flow.col-prev')}</text> : null}
        <text className="fl-col start" x={0} y={nTop - 6}>{t('ui:docs-health.flow.col-next')}</text>
        {L.map((l, i) => { const [x, y] = pos(i, L.length, top); const tx = spread(i, L.length); return edge(vcurve(x + nw / 2, y + nh, tx, cy - 9), l, [tx, cy - 2], true); })}
        {R.map((l, i) => { const [x, y] = pos(i, R.length, nTop); const sx = spread(i, R.length); return edge(vcurve(sx, cy + nh, x + nw / 2, y - 9), l, [x + nw / 2, y - 2], true); })}
        {co.map((l) => edge(`M${ccx + cw},${cy + nh / 2} L${nw + gap},${cy + nh / 2}`, l, null, true))}
        {L.map((l, i) => { const [x, y] = pos(i, L.length, top); return node(x, y, nw, l); })}
        {R.map((l, i) => { const [x, y] = pos(i, R.length, nTop); return node(x, y, nw, l); })}
        {co.map((l) => node(nw + gap, cy, nw, l, 'co'))}
        {moreL > 0 ? moreText(moreL, W, top + nh + 14, true) : null}
        {moreR > 0 ? moreText(moreR, W, nTop + nh + 14, true) : null}
        {centerNode(ccx, cy, cw)}
      </svg>
    );
  }

  const W = 880, colW = 220, step = nh + 10, top = 24;
  const side = Math.max(L.length + (moreL ? 1 : 0), R.length + (moreR ? 1 : 0), 1);
  const cy = top + ((side - 1) * step) / 2;
  const H = Math.max(top + side * step, cy + (co.length + 1) * step + 6);
  const xL = 0, xC = Math.round((W - colW) / 2), xR = W - colW;
  const y = (i: number, n: number): number => top + ((side - n) * step) / 2 + i * step;
  const curve = (x1: number, y1: number, x2: number, y2: number): string => { const m = (x1 + x2) / 2; return `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`; };
  const mid = nh / 2;
  const nL = L.length + (moreL ? 1 : 0), nR = R.length + (moreR ? 1 : 0);
  return (
    <svg className="fl-svg" viewBox={`0 0 ${W} ${Math.ceil(H)}`} role="img" aria-label={t('ui:docs-health.flow.graph-aria', { name: center.name })}>
      <text className="fl-col" x={xL + colW / 2} y={12}>{t('ui:docs-health.flow.col-prev')}</text>
      <text className="fl-col" x={xC + colW / 2} y={12}>{t('ui:docs-health.flow.col-center')}</text>
      <text className="fl-col" x={xR + colW / 2} y={12}>{t('ui:docs-health.flow.col-next')}</text>
      {L.map((l, i) => edge(curve(xL + colW, y(i, nL) + mid, xC - 9, cy + mid), l, [xC - 2, cy + mid], false))}
      {R.map((l, i) => edge(curve(xC + colW, cy + mid, xR - 9, y(i, nR) + mid), l, [xR - 2, y(i, nR) + mid], false))}
      {co.map((l, i) => edge(`M${xC + colW / 2},${cy + nh + i * step} L${xC + colW / 2},${cy + (i + 1) * step}`, l, null, false))}
      {L.map((l, i) => node(xL, y(i, nL), colW, l))}
      {R.map((l, i) => node(xR, y(i, nR), colW, l))}
      {co.map((l, i) => node(xC, cy + (i + 1) * step, colW, l, 'co'))}
      {moreL > 0 ? moreText(moreL, xL + 10, y(L.length, nL) + 18) : null}
      {moreR > 0 ? moreText(moreR, xR + 10, y(R.length, nR) + 18) : null}
      {centerNode(xC, cy, colW)}
    </svg>
  );
}

function Legend({ lines }: { lines: FlowLine[] }): ReactElement {
  const { t } = useTranslation();
  const rels: FlowRel[] = ['child', 'same', 'next', 'co'];
  return (
    <div className="fl-legend" aria-label={t('ui:docs-health.flow.legend-aria')}>
      {rels.map((r) => {
        const has = lines.some((l) => l.edge.rel === r);
        return (
          <span key={r} className={has ? undefined : 'is-none'}>
            <svg viewBox="0 0 26 8" aria-hidden="true">
              <line className={`ln ${r}`} x1={1} y1={4} x2={r === 'co' ? 25 : 21} y2={4} />
              {r === 'co' ? null : <path className="fl-arrow" d="M20,1 L25,4 L20,7 z" />}
            </svg>
            {t(REL_KEYS[r])}
            {has ? null : <small>{t('ui:docs-health.flow.legend-none')}</small>}
          </span>
        );
      })}
      <span className="fl-legend-w">
        <svg viewBox="0 0 26 8" aria-hidden="true"><line className="ln" x1={1} y1={4} x2={25} y2={4} strokeWidth={1} /></svg>
        <svg viewBox="0 0 26 8" aria-hidden="true"><line className="ln" x1={1} y1={4} x2={25} y2={4} strokeWidth={5} /></svg>
        {t('ui:docs-health.flow.legend-width')}
      </span>
    </div>
  );
}

function EvidenceList({ edge, other, compact, evidence, onClose, onRecenter, onMore, projectAliasNo }: {
  edge: FlowEdge;
  /** 선의 가운데가 아닌 쪽 문서 — [가운데로] 대상. */
  other: FlowDocRef;
  compact?: boolean;
  evidence: DocsFlowViewProps['evidence'];
  onClose: () => void;
  onRecenter: (doc: FlowDocRef) => void;
  onMore: () => void;
  projectAliasNo?: Record<string, number>;
}): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const data = evidence.data?.key === edge.key ? evidence.data : null;
  const total = data?.total ?? edge.turns + edge.guided + edge.manual;
  const summary: ReactNode[] = [t('ui:docs-health.flow.ev-turns', { count: edge.turns })];
  if (edge.guided > 0) summary.push(t('ui:docs-health.flow.ev-guided', { count: edge.guided }));
  if (edge.manual > 0) summary.push(t('ui:docs-health.flow.ev-manual', { count: edge.manual }));
  return (
    <section className="fl-evidence" aria-label={t('ui:docs-health.flow.ev-aria')}>
      <header>
        <div>
          <Sentence rel={edge.rel} from={edge.from.name} to={edge.to.name} />
          <small>{summary.join(', ')}</small>
        </div>
        <span className="fl-evidence-tools">
          <button type="button" className="control quiet small" onClick={() => onRecenter(other)}>
            <span>{t('ui:docs-health.flow.ev-center', { name: trim(other.name, 16) })}</span>
          </button>
          <button type="button" className="control quiet small" aria-label={t('ui:docs-health.flow.ev-close')} onClick={onClose}>
            <ShellIcon name="close" />
          </button>
        </span>
      </header>
      {data ? (
        <ol className={`fl-turns${compact ? ' compact' : ''}`}>
          {data.turns.map((r) => (
            <li key={`${r.session_id}-${r.turn_id}-${r.kind}`} {...copyTarget({ id: r.turn_id }, pa.masked)}>
              <Link to={sessionTurnPath(r.session_id, r.turn_id)} data-tip={t('ui:docs-health.detail.evidence.open-tip')}>
                <span className="fl-turn-meta">
                  <span className="data-num">{fmtDayTime(r.at)}</span>
                  {r.project ? <span>{pa.project(projectAliasNo?.[r.project] ?? null, r.project)}</span> : null}
                  {r.kind === 'guided' ? <span className="fl-tag" data-tip={t('ui:docs-health.flow.guided-tip')}>{t('ui:docs-health.flow.tag-guided')}</span> : null}
                  {r.kind === 'manual' ? <span className="fl-tag">{t('ui:docs-health.flow.tag-manual')}</span> : null}
                </span>
                <span className={`fl-turn-ask ${DH_MASK_CLASS}`}>
                  {r.excerpt ? <PrivacyGuard kind="input">{r.excerpt}</PrivacyGuard> : <span className="faint">{t('ui:docs-health.flow.excerpt-none')}</span>}
                </span>
                <span className="fl-turn-what">{t(WHAT_KEYS[r.kind], { a: edge.from.name, b: edge.to.name })}</span>
                <span className="fl-turn-go data-num" data-tip={r.session_id} aria-description={pa.masked ? undefined : r.session_id} {...copyTarget({ id: r.session_id }, pa.masked)}>{r.session_id.slice(0, 8)}<ShellIcon name="chevron-right" /></span>
              </Link>
            </li>
          ))}
        </ol>
      ) : evidence.status === 'unreadable' ? (
        <p className="fl-hint"><ShellIcon name="error" />{t('ui:docs-health.flow.ev-fail')}</p>
      ) : (
        <ol className={`fl-turns${compact ? ' compact' : ''}`} aria-busy="true">
          {Array.from({ length: Math.min(EVIDENCE_FIRST, Math.max(1, edge.turns + edge.guided + edge.manual)) }, (_, i) => (
            <li key={i}><span className="fl-turn-skel"><SkText chars={24} /></span></li>
          ))}
        </ol>
      )}
      {data && total > data.turns.length ? (
        <footer className="fl-more">
          <span className="data-num">{t('ui:docs-health.flow.ev-count', { shown: data.turns.length, total })}</span>
          {data.turns.length < 100 ? (
            <button type="button" className="control quiet small" onClick={onMore}><ShellIcon name="chevron-down" /><span>{t('ui:docs-health.flow.ev-more')}</span></button>
          ) : null}
        </footer>
      ) : null}
    </section>
  );
}

export function DocsFlowView({ flow, center, compact, selectedKey, onSelect, onRecenter, evidence, onMoreEvidence, projectAliasNo }: DocsFlowViewProps): ReactElement {
  const { t } = useTranslation();
  const lines = linesAround(flow, center);
  const node = flow.nodes.find((n) => sameDoc(n, center));
  const topEdges = compact
    ? lines.slice().sort((a, b) => (b.edge.turns + b.edge.guided + b.edge.manual) - (a.edge.turns + a.edge.guided + a.edge.manual)).slice(0, TOP_COMPACT).map((l) => l.edge)
    : flow.top.map((k) => flow.edges.find((e) => e.key === k)).filter((e): e is FlowEdge => !!e);
  const selected = selectedKey ? flow.edges.find((e) => e.key === selectedKey) ?? null : null;

  if (lines.length === 0) {
    return (
      <div className="fl-state">
        <ShellIcon name="info" />
        <div>
          <b>{t('ui:docs-health.flow.state.empty-title', { name: center.name })}</b>
          <p>{t('ui:docs-health.flow.state.empty-body')}</p>
        </div>
      </div>
    );
  }
  return (
    <>
      <TopRows edges={topEdges} compact={compact} selectedKey={selectedKey} onSelect={onSelect} />
      <div className="fl-graph-head">
        <h3>
          {compact ? t('ui:docs-health.flow.graph-title-compact') : <span>{t('ui:docs-health.flow.graph-title', { name: center.name })}</span>}
          {node ? (
            <small>
              {t('ui:docs-health.flow.calls', { count: node.calls })}
              {node.self > 0 ? t('ui:docs-health.flow.self', { count: node.self }) : ''}
            </small>
          ) : null}
        </h3>
      </div>
      <figure className="fl-figure">
        <Graph lines={lines} center={center} compact={compact} selectedKey={selectedKey} onSelect={onSelect} onRecenter={onRecenter} />
      </figure>
      <Legend lines={lines} />
      {selected ? (
        <EvidenceList
          edge={selected}
          other={sameDoc(selected.from, center) ? selected.to : selected.from}
          compact={compact}
          evidence={evidence}
          onClose={() => onSelect(null)}
          onRecenter={onRecenter}
          onMore={onMoreEvidence}
          projectAliasNo={projectAliasNo}
        />
      ) : (
        <p className="fl-hint"><ShellIcon name="info" />{t('ui:docs-health.flow.pick-hint')}</p>
      )}
    </>
  );
}
