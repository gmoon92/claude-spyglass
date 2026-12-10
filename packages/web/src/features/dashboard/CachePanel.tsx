/**
 * features/dashboard/CachePanel.tsx — Cache Intelligence Panel (Hit Rate + Creation/Read 비율) (P3-09)
 *
 * 원본: assets/js/cache-panel.js renderCachePanel.
 *  - 원본은 #cacheHitFill/#cacheHitPct/#cacheRatioCreate/#cacheRatioRead/#cacheRatioLabel 를
 *    getElementById 로 찾아 style.width/className/textContent 를 직접 변형하고, skeleton 표지를
 *    제거(dismissCachePanelSkeleton)했다.
 *  - 본 컴포넌트는 동일 바 구조를 JSX 로 렌더(컨트롤드). 산술/경계/톤은 cache-stats.ts(순수).
 *    skeleton dismiss(초기 깜빡임 제거)는 React 마운트가 곧 실제 값으로 렌더하므로 불요.
 *
 * 신규 계약: data prop 주입(무전역). i18n 정밀 툴팁은 useTranslation 직접 구독.
 * 셀렉터 계약 유지: id(cachePanel/cachePanelOverall/cacheHitFill/cacheHitPct/cacheRatioCreate/
 *   cacheRatioRead/cacheRatioLabel), cache-panel/cache-panel-overall/cache-section/cache-panel-label/
 *   cache-bar-wrap/cache-bar-fill/cache-bar-pct/cache-ratio-wrap/cache-ratio-creation/read/cache-ratio-label.
 *
 * DOM 구조는 cache-panel.css 와 1:1 — index.html 레거시 마크업(.cache-panel > .cache-panel-overall >
 *   .cache-section > .cache-panel-label + .cache-bar-wrap > .cache-bar-fill + .cache-bar-pct)을 그대로
 *   복원한다. (이전 평면 span 구조는 .cache-bar-wrap 트랙·.cache-section 보더가 없어 CSS 가 적용되지 않았다.)
 *   skeleton(data-skeleton) 표지는 React 마운트가 곧 실제 값으로 렌더하므로 불요(원본 dismiss 동치).
 *
 * @module features/dashboard/CachePanel
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import {
  computeHitRateView,
  computeRatioView,
  hasCacheRecords,
  type CacheStats,
} from './cache-stats';

export interface CachePanelProps {
  data: CacheStats | null;
}

/**
 * Cache 패널 — hit-rate 바 + creation/read 비율 바.
 * data=null 이면 미렌더(원본 renderCachePanel `if (!data) return`).
 */
export function CachePanel({ data }: CachePanelProps): ReactElement | null {
  const { t } = useTranslation();
  if (!data) return null;
  const hr = computeHitRateView(data.hitRate);
  // 적중률의 분모가 0 이면 — '0%' 대신 '기록 없음'(5.0.0 빈 DB 대조 E2).
  const noCache = !hasCacheRecords(data);
  const ratio = computeRatioView(data.cacheCreationTokens, data.cacheReadTokens);
  const precisionTip = t('ui:cache-panel.precision-tooltip', { pct: hr.pctExact.toFixed(2) });

  return (
    <div className="cache-panel" id="cachePanel">
      <div className="cache-panel-overall" id="cachePanelOverall">
        {/* 캐시 적중률 섹션 — 라벨·상태 문구는 언어리소스(ux-clarity D5, 예전 'Hit Rate' 영문 고정) */}
        <div className="cache-section" data-cache-panel-tooltip="hit-rate">
          <span className="cache-panel-label">{t('ui:cache-panel.hit-rate.title')}</span>
          <div className="cache-bar-wrap">
            <div
              id="cacheHitFill"
              className={`cache-bar-fill ${hr.legacyToneCls} ds-bar-fill`}
              data-tone={hr.dsTone}
              style={{ width: `${noCache ? 0 : hr.pct}%` }}
              data-tip={noCache ? undefined : precisionTip}
            />
          </div>
          <span className={noCache ? 'cache-bar-pct is-empty' : 'cache-bar-pct'} id="cacheHitPct" data-tip={noCache ? undefined : precisionTip}>
            {noCache ? t('ui:empty-state.no-records') : hr.labelText}
          </span>
        </div>

        {/* 캐시 쓰기 / 읽기 비율 섹션 */}
        <div className="cache-section" data-cache-panel-tooltip="ratio">
          <span className="cache-panel-label">{t('ui:cache-panel.ratio.label')}</span>
          <div className="cache-ratio-wrap">
            <div
              id="cacheRatioCreate"
              className="cache-ratio-creation ds-bar-fill"
              data-tone="creation"
              style={{ width: `${ratio.createPct}%` }}
            />
            <div
              id="cacheRatioRead"
              className="cache-ratio-read ds-bar-fill"
              data-tone="read"
              style={{ width: `${ratio.readPct}%` }}
            />
          </div>
          {/* 캐시 쓰기·읽기가 모두 0 이면 판정할 근거가 없어 라벨을 그리지 않는다(4-6). */}
          {ratio.ratioLabel ? (
            <span className="cache-ratio-label" id="cacheRatioLabel">
              {t(`ui:cache-panel.ratio.${ratio.ratioLabel}`)}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
