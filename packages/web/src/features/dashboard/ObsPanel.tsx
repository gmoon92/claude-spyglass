/**
 * features/dashboard/ObsPanel.tsx — Observability 좌측 사이드바 4 카드 + Anomaly Badge (P3-09)
 *
 * 원본: assets/js/obs-panel.js renderBurnRate/renderCacheHealth/renderLivePulse/
 *       renderToolCategoriesCard/renderAnomalyBadge (ADR-005/008).
 *  - 원본은 document.getElementById(card) + el.innerHTML 로 그렸다(innerHTML 12 사이트).
 *  - 본 컴포넌트는 동일 마크업(클래스/구조)을 JSX 로 렌더. 분기/산술은 obs-card-data.ts(순수).
 *
 * 신규 계약(데이터 역전 — P3-01/P3-03 동형):
 *  - payload 만 prop 으로 주입(원본 호출처 main.js 가 dispatch). 무전역·무스토어 leaf.
 *  - delta 트렌드 아이콘은 P2-01 Chevron 컴포넌트 재사용(원본 svgChevron).
 *  - sparkline 은 P3-09 Sparkline.tsx 재사용(원본 sparklineBars/Line).
 *  - i18n: useTranslation 직접 구독(각 카드 self-subscribe). 키 미스 전역 폴백은
 *    lib/i18n.ts parseMissingKeyHandler 가 담당(window.I18n 직접참조 제거 — D-1).
 *  - 토큰/숫자/상대시각 포맷은 원본 formatters.js(병존) 재사용 — 표기 동치.
 *  - 셀렉터 계약 유지: 카드 id(cardBurnRate/cardCacheHealth/cardLivePulse/cardToolCategories),
 *    anomalyBadge, obs-card-* / obs-cat-* / anomaly-badge-* 클래스(향후 CSS/E2E 호환).
 *
 * @module features/dashboard/ObsPanel
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadFailed } from '../../components/LoadFailed';
import { Skeleton } from '../../components/Skeleton';
import { fmt, fmtToken, fmtRelative } from '../../lib/formatters';
import { Chevron } from '../../components/design-system/icons/Chevron';
import { SparklineBars, SparklineLine } from './Sparkline';
import {
  isBurnRateEmpty,
  burnRateSeries,
  classifyDelta,
  isCacheHealthEmpty,
  cacheHealthTrendCls,
  cacheHealthRate,
  isLivePulseEmpty,
  computeToolCategories,
  computeAnomalyBadge,
  type BurnRatePayload,
  type CacheHealthPayload,
  type LivePulsePayload,
  type ToolCategoriesPayload,
  type ToolCategoriesMode,
  type AnomalyPayload,
  type DeltaView,
} from './obs-card-data';

const SPARK_W = 76;
const SPARK_H = 24;

/** 트렌드 표지(deltaIconHtml 동치) — flat 이면 '—', 아니면 Chevron + 표기. */
function DeltaTrend({ delta }: { delta: DeltaView }): ReactElement {
  if (delta.tone === 'flat') {
    return <span className="obs-card-trend">—</span>;
  }
  return (
    <span className={`obs-card-trend ${delta.cls}`}>
      <span className="obs-card-trend-icon" aria-hidden="true">
        <Chevron dir={delta.dir ?? 'up'} size={10} />
      </span>
      {delta.text}
    </span>
  );
}

/**
 * 카드 제목 — 무엇을 센 숫자인지 한 줄로(ux-clarity D2). 예전엔 제목 없이 숫자만 있어 의미를 알 수 없었다.
 * 상세 정의는 카드 루트의 data-obs-tooltip 툴팁이 맡는다.
 */
function CardTitle({ text }: { text: string }): ReactElement {
  return <span className="obs-card-title">{text}</span>;
}

/** 빈 상태 — dim 텍스트 한 줄(원본 emptyCard). loading 이면 같은 자리에 스켈레톤(아직 모름 ≠ 없음, CON-019). */
function EmptyCard({ message, loading = false }: { message: string; loading?: boolean }): ReactElement {
  if (loading) return <span className="obs-card-empty obs-card-loading" aria-busy="true"><Skeleton variant="line" width="70%" /></span>;
  return <span className="obs-card-empty">{message}</span>;
}

// ── W1. Burn Rate ─────────────────────────────────────────────────────────────
export function BurnRateCard({
  payload,
  failed = false,
  onRetry,
  loading = false,
}: {
  payload: BurnRatePayload | null;
  /** 불러오기 실패(ops #15) — 보여 줄 값이 없으면 "없음" 대신 불러오기 실패를 보인다. */
  failed?: boolean;
  onRetry?: () => void;
  /** 첫 응답 전(useObsCards loading) — 빈 문구 대신 스켈레톤. */
  loading?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  if (failed && isBurnRateEmpty(payload)) {
    return (
      <div className="obs-card obs-card--titled" id="cardBurnRate" data-obs-tooltip="token-24h">
        <CardTitle text={t('ui:obs-panel.title-tokens')} />
        <LoadFailed onRetry={onRetry} />
      </div>
    );
  }
  if (isBurnRateEmpty(payload)) {
    return (
      <div className="obs-card obs-card--titled" id="cardBurnRate" data-obs-tooltip="token-24h">
        <CardTitle text={t('ui:obs-panel.title-tokens')} />
        <EmptyCard message={t('ui:obs-panel.no-data')} loading={loading} />
      </div>
    );
  }
  const p = payload as BurnRatePayload;
  const values = burnRateSeries(p);
  const total = p.current_total || 0;
  const sub =
    (p.yesterday_same_window ?? 0) > 0
      ? t('ui:obs-panel.yesterday', { val: fmtToken(p.yesterday_same_window) })
      : '';
  // 정의(ux-clarity A6): 상단 '토큰'과 같은 캐시 포함 전체. 프록시 없는 세션의 훅 추정이 섞이면 '추정' 표시.
  const estimatedMark = p.estimated ? t('ui:obs-panel.estimated') : '';
  return (
    <div className="obs-card obs-card--titled" id="cardBurnRate" data-obs-tooltip="token-24h">
      <CardTitle text={t('ui:obs-panel.title-tokens')} />
      <span className="obs-card-value">{fmtToken(total)}</span>
      <DeltaTrend delta={classifyDelta(p.delta_pct)} />
      <span className="obs-card-sub">{[sub, estimatedMark].filter(Boolean).join(' · ')}</span>
      <span className="obs-card-spark">
        <SparklineBars values={values} width={SPARK_W} height={SPARK_H} />
      </span>
    </div>
  );
}

// ── W2. Cache Health ──────────────────────────────────────────────────────────
export function CacheHealthCard({
  payload,
  failed = false,
  onRetry,
  loading = false,
}: {
  payload: CacheHealthPayload | null;
  /** 불러오기 실패(ops #15) — 보여 줄 값이 없으면 "없음" 대신 불러오기 실패를 보인다. */
  failed?: boolean;
  onRetry?: () => void;
  /** 첫 응답 전(useObsCards loading) — 빈 문구 대신 스켈레톤. */
  loading?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  if (failed && isCacheHealthEmpty(payload)) {
    return (
      <div className="obs-card obs-card--titled" id="cardCacheHealth" data-obs-tooltip="cache-hit">
        <CardTitle text={t('ui:obs-panel.title-cache')} />
        <LoadFailed onRetry={onRetry} />
      </div>
    );
  }
  if (isCacheHealthEmpty(payload)) {
    return (
      <div className="obs-card obs-card--titled" id="cardCacheHealth" data-obs-tooltip="cache-hit">
        <CardTitle text={t('ui:obs-panel.title-cache')} />
        <EmptyCard message={t('ui:obs-panel.no-cache')} loading={loading} />
      </div>
    );
  }
  const p = payload as CacheHealthPayload;
  const rate = cacheHealthRate(p) as number; // 기간 전체 비율 — 오른쪽 캐시 패널과 같은 정의(X3)
  const hitPct = (rate * 100).toFixed(1);
  const series = (p.buckets ?? []).map((b) => b.hit_rate ?? null);
  const sub = [
    t('ui:obs-panel.savings', { val: fmtToken(p.savings_tokens_total || 0) }),
    p.estimated ? t('ui:obs-panel.estimated') : '',
  ].filter(Boolean).join(' · ');
  const trendCls = cacheHealthTrendCls(rate);
  return (
    <div className="obs-card obs-card--titled" id="cardCacheHealth" data-obs-tooltip="cache-hit">
      <CardTitle text={t('ui:obs-panel.title-cache')} />
      <span className="obs-card-value">{hitPct}%</span>
      <span className={`obs-card-trend ${trendCls}`}>
        <span className="obs-card-trend-icon">●</span>
      </span>
      <span className="obs-card-sub">{sub}</span>
      <span className="obs-card-spark">
        <SparklineLine values={series} width={SPARK_W} height={SPARK_H} />
      </span>
    </div>
  );
}

// ── W3. Live Pulse ────────────────────────────────────────────────────────────
export function LivePulseCard({
  payload,
  failed = false,
  onRetry,
  loading = false,
}: {
  payload: LivePulsePayload | null;
  /** 불러오기 실패(ops #15) — 보여 줄 값이 없으면 "없음" 대신 불러오기 실패를 보인다. */
  failed?: boolean;
  onRetry?: () => void;
  /** 첫 응답 전(useObsCards loading) — 빈 문구 대신 스켈레톤. */
  loading?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  if (failed && isLivePulseEmpty(payload)) {
    return (
      <div className="obs-card obs-card--titled" id="cardLivePulse" data-obs-tooltip="last-activity">
        <CardTitle text={t('ui:obs-panel.title-activity')} />
        <LoadFailed onRetry={onRetry} />
      </div>
    );
  }
  if (isLivePulseEmpty(payload)) {
    return (
      <div className="obs-card obs-card--titled" id="cardLivePulse" data-obs-tooltip="last-activity">
        <CardTitle text={t('ui:obs-panel.title-activity')} />
        <EmptyCard message={t('ui:obs-panel.no-activity')} loading={loading} />
      </div>
    );
  }
  const p = payload as LivePulsePayload;
  const lastTxt = p.last_event_ts ? fmtRelative(p.last_event_ts) : '—';
  const series = Array.isArray(p.recent_calls) ? p.recent_calls : [];
  return (
    <div className="obs-card obs-card--titled" id="cardLivePulse" data-obs-tooltip="last-activity">
      <CardTitle text={t('ui:obs-panel.title-activity')} />
      <span className="obs-card-value">{lastTxt}</span>
      <span className={`obs-card-trend ${(p.active_count ?? 0) > 0 ? 'is-up' : ''}`}>
        <span className="obs-card-trend-icon">●</span>
        {fmt(p.active_count || 0)}
      </span>
      <span className="obs-card-sub">{t('ui:obs-panel.recent-activity')}</span>
      <span className="obs-card-spark">
        <SparklineBars values={series} width={SPARK_W} height={SPARK_H} />
      </span>
    </div>
  );
}

// ── W4. Tool Categories ───────────────────────────────────────────────────────
export function ToolCategoriesCard({
  payload,
  mode = 'default',
}: {
  payload: ToolCategoriesPayload;
  mode?: ToolCategoriesMode;
}): ReactElement | null {
  const { t } = useTranslation();
  const view = computeToolCategories(payload, mode);
  // 'suppressed' — meta-docs 모드에서 배열 payload 도착 → 렌더 변경 없음(원본 early return).
  if (view.kind === 'suppressed') return null;
  if (view.kind === 'empty') {
    return (
      <div className="obs-card" id="cardToolCategories">
        <EmptyCard message={t(view.messageKey)} />
      </div>
    );
  }
  if (view.kind === 'meta-docs') {
    return (
      <div className="obs-card" id="cardToolCategories">
        <div className="obs-card-tools obs-card-meta-docs">
          {view.rows.map((r, i) => (
            <div className="obs-meta-row" key={i}>
              <span className="obs-meta-name" data-tip={r.name}>
                {r.name}
              </span>
              <div className="obs-cat-bar">
                <span
                  className="obs-cat-bar-fill obs-cat-bar-fill--agent ds-bar-fill"
                  data-tone="warn"
                  style={{ width: `${r.pct}%` }}
                />
              </div>
              <span className="obs-cat-pct">{r.invocations}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  // kind === 'default'
  return (
    <div className="obs-card" id="cardToolCategories">
      <div className="obs-card-tools">
        {view.rows.map((r, i) => (
          <div className="obs-cat-row" data-obs-tooltip={r.tooltipKey} key={i}>
            <span className="obs-cat-name">{r.category}</span>
            <div className="obs-cat-bar">
              <span
                className={`obs-cat-bar-fill obs-cat-bar-fill--${r.cls} ds-bar-fill`}
                data-tone={r.dsTone}
                style={{ width: `${r.pct}%` }}
              />
            </div>
            <span className="obs-cat-pct">{r.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Anomaly Badge ─────────────────────────────────────────────────────────────
export function AnomalyBadge({ payload }: { payload: AnomalyPayload | null }): ReactElement {
  const view = computeAnomalyBadge(payload);
  if (!view.visible) {
    return <div id="anomalyBadge" hidden />;
  }
  return (
    <div id="anomalyBadge" data-obs-tooltip="anomaly">
      <span
        className="anomaly-badge-dot ds-dot"
        data-tone="pulse"
        data-size="sm"
        aria-hidden="true"
      />
      <span className="anomaly-badge-count">{fmt(view.total)}</span>
    </div>
  );
}
