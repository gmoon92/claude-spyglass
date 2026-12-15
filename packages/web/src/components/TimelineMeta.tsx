// components/TimelineMeta.tsx — 차트 헤더 timeline-meta 요약 통계 블록 (레거시 복원)
//
// 원본: spyglass-legacy-ref index.html(:443~477) #timelineMeta + api.js fetchDashboard(:187~214)
//   의 stat DOM 쓰기. 두 그룹:
//     품질(Quality)  — 평균(statAvgDuration) / P95(stat-p95) / 오류율(stat-error-rate)
//     누적(Volume)   — 세션(statSessions) / 요청(statRequests) / 토큰(statTokens)
//   값은 /api/dashboard 의 summary 블록(avgDurationMs/p95DurationMs/errorRate/totalSessions/
//   totalRequests/totalTokens). 호출처(BrowseLayout)가 fetchDashboard 결과의 summary 를 주입.
//
// 원본 대비 변경:
//   - getElementById + textContent 직접 변형 폐기 → summary prop 주입(컨트롤드, 무전역).
//   - p95/error-rate 포맷은 api.js 인라인 로직 1:1(p95 <1000ms→ms, else s / error → pct.toFixed(1)).
//   - error-rate 의 .is-error/.is-critical 토글도 api.js(:209~213) 1:1 — header-stat className 에 반영.
//   - 숫자/토큰/지속시간 포맷은 레거시 formatters.js(fmt/fmtToken/formatDuration) 재사용(SSoT 일치).
//
// 셀렉터 계약 유지(E2E/CSS): #timelineMeta, .timeline-meta-group, .header-stat, .header-stat-value,
//   .header-stat-label, id=statAvgDuration/stat-p95/stat-error-rate/statSessions/statRequests/statTokens.
//
// 레이어: components leaf. i18n 라벨은 react-i18next useTranslation 으로 직접 구독한다
//   (ui.html.timeline-meta.* 키 — 원본 index.html data-i18n 1:1). 언어 전환 시 자동 재렌더.

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmt, fmtToken, formatDuration } from '../lib/formatters';
import type { DashboardSummary } from '../schema/api-schema';

export interface TimelineMetaProps {
  /** /api/dashboard summary. null 이면 skeleton('--' / '…') 표시(원본 첫 paint 대응). */
  summary: DashboardSummary | null;
  /**
   * 숫자가 따르는 기간 필터의 표시 라벨(예: '오늘'). 주면 묶음 라벨이 '품질 · 오늘' 이 된다(ux-clarity D2).
   * 생략하면 예전 고정 문구('품질 · 전체 기간').
   */
  periodLabel?: string;
}

/** p95(ms) → '519ms' / '1.2s'(api.js:201~202 1:1). null → '--'. */
export function formatP95(ms: number | null | undefined): string {
  if (ms == null) return '--';
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** error rate(0..1) → '0.2%'(api.js:208 1:1). null → '--'. */
export function formatErrorRate(rate: number | null | undefined): string {
  if (rate == null) return '--';
  return `${(Number(rate) * 100).toFixed(1)}%`;
}

/**
 * 차트 헤더 요약 통계 — 품질 3종 + 누적 3종. detail 모드 숨김은 CSS(.chart-mode-detail) 담당.
 */
export function TimelineMeta({ summary, periodLabel }: TimelineMetaProps): ReactElement {
  const { t } = useTranslation();
  // 분모가 0 이면 0 을 측정값처럼 보이지 않는다(5.0.0 빈 DB 대조 E2) — '0ms 도구 실행 P95'·'0.0% 오류율' 대신 '기록 없음'.
  //   평균·P95 의 분모는 시간이 기록된 도구 실행(서버가 없으면 avgDurationMs null), 오류율의 분모는 요청 수.
  const noTools = summary != null && summary.avgDurationMs == null;
  const noRequests = summary != null && (summary.totalRequests ?? 0) === 0;
  const noRecords = <>{t('ui:empty-state.no-records')}</>;
  const valueCls = (empty: boolean): string => (empty ? 'header-stat-value is-empty' : 'header-stat-value');
  // 묶음 라벨 — 기간 필터를 따르는 숫자이므로 실제 기간을 적는다. 타임라인 차트의 '최근 30분' 과 구분된다.
  const groupText = (kind: 'quality' | 'volume', part: 'label' | 'aria'): string =>
    periodLabel
      ? t(`ui:html.timeline-meta.${kind}-group-${part}-period`, { period: periodLabel })
      : t(`ui:html.timeline-meta.${kind}-group-${part === 'label' ? 'label' : 'aria'}`);
  const errorRate = summary?.errorRate ?? null;
  // ux-clarity A6: 요청 = 모델 API 호출 수, 토큰 = 캐시 포함 전체(프록시 실측 우선).
  // 프록시를 거치지 않은 세션의 훅 추정이 섞이면 두 라벨에 '추정' 을 붙인다.
  const estimatedSuffix = summary?.tokensEstimated === true ? ` · ${t('ui:html.timeline-meta.estimated')}` : '';
  // api.js:209~213 — errorRate>0 → is-error, >0.01 → is-critical. summary 없으면 토글 없음.
  const errCardCls = [
    'header-stat',
    !noRequests && errorRate != null && errorRate > 0 ? 'is-error' : '',
    !noRequests && errorRate != null && errorRate > 0.01 ? 'is-critical' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="timeline-meta" id="timelineMeta" role="group" aria-label={t('ui:html.timeline-meta.aria')}>
      {/* 그룹 1 — 품질(평균 / P95 / 오류율) */}
      <div className="timeline-meta-group" role="group" aria-label={groupText('quality', 'aria')}>
        <span className="timeline-meta-group-label">{groupText('quality', 'label')}</span>
        <div className="header-stat" data-stat-tooltip="avg-duration">
          <span className={valueCls(noTools)} id="statAvgDuration">
            {noTools ? noRecords : summary ? formatDuration(summary.avgDurationMs ?? null) : '…'}
          </span>
          <span className="header-stat-label">{t('ui:html.timeline-meta.avg-label')}</span>
        </div>
        <div className="header-stat" data-stat-tooltip="p95">
          <span className={valueCls(noTools)} id="stat-p95">
            {noTools ? noRecords : summary ? formatP95(summary.p95DurationMs) : '--'}
          </span>
          <span className="header-stat-label">{t('ui:html.timeline-meta.p95-label')}</span>
        </div>
        <div className={errCardCls} data-stat-tooltip="err">
          <span className={valueCls(noRequests)} id="stat-error-rate">
            {noRequests ? noRecords : summary ? formatErrorRate(errorRate) : '--'}
          </span>
          <span className="header-stat-label">{t('ui:html.timeline-meta.error-rate-label')}</span>
        </div>
      </div>

      {/* 그룹 2 — 누적(세션 / 요청 / 토큰) */}
      <div className="timeline-meta-group" role="group" aria-label={groupText('volume', 'aria')}>
        <span className="timeline-meta-group-label">{groupText('volume', 'label')}</span>
        <div className="header-stat" data-stat-tooltip="sessions">
          <span className="header-stat-value" id="statSessions">
            {summary ? fmt(summary.totalSessions ?? 0) : '…'}
          </span>
          <span className="header-stat-label">{t('ui:html.timeline-meta.sessions-label')}</span>
        </div>
        <div className="header-stat" data-stat-tooltip="api-requests">
          <span className="header-stat-value" id="statRequests">
            {summary ? fmt(summary.totalRequests ?? 0) : '…'}
          </span>
          <span className="header-stat-label">{t('ui:html.timeline-meta.requests-label')}{estimatedSuffix}</span>
        </div>
        <div className="header-stat" data-stat-tooltip="tokens-total">
          <span className="header-stat-value" id="statTokens">
            {/* 셈 0 은 사실이라 '0'(fmtToken 은 0 을 '—' 로 바꾼다). */}
            {summary ? (summary.totalTokens ? fmtToken(summary.totalTokens) : '0') : '…'}
          </span>
          <span className="header-stat-label">{t('ui:html.timeline-meta.tokens-label')}{estimatedSuffix}</span>
        </div>
      </div>
    </div>
  );
}
