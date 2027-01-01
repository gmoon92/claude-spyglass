/**
 * features/dashboard/HomeDetail.tsx — 홈 「자세히」 펼침 세 칸 (5.2 4b-3, 시안 home() detail-body · 기획 H14~H17)
 *
 * 책임:
 *  - 「요청」 최근 30분(H16): 분 단위 막대 + 요청 수 · 도구 실행 P95 · 오류율. 숫자는 서버(/api/home/summary),
 *    막대는 이 화면을 연 뒤 SSE 로 들어온 라이브 행과 끊긴 동안의 요청(분 단위 서버 조회가 없다).
 *  - 「토큰」 오늘(H14·H15): 입력 · 출력 · 캐시 쓰기 · 캐시 읽기 · 합계 · 캐시 적중률. 원 토큰·캐시 적중률이 보이는
 *    곳은 여기와 접힘 요약 줄뿐(D3).
 *  - 「토큰 많이 쓴 요청」 기간 단추를 따른다(B1·H17 3건): 토큰 · 도구 · 세션 제목, 누르면 그 요청이 든 턴을 연다.
 *  - 칸 머리에 제 기간. 숫자가 없으면 '기록 없음', 첫 응답 전에는 '…'.
 *
 * 의존성: app/browse/use-home-data(모양), components/TimelineMeta(formatP95·formatErrorRate),
 *   features/dashboard/UsageInsights(titleOf — 세션 제목 단일 출처), cache-stats, lib/privacy-alias.
 * 호출 흐름: HomeLayout 「자세히」(#chartSection) → <HomeDetail .../>
 */
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fmt, fmtToken } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { formatErrorRate, formatP95 } from '../../components/TimelineMeta';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { computeHitRateView, hasCacheRecords, type CacheStats } from './cache-stats';
import { titleOf, type UsageSessionLike } from './UsageInsights';
import { TOP_REQUESTS_LIMIT, homeViews, type RecentSummary, type TodayTokens, type TopRequest } from '../../app/browse/use-home-data';
import { AsOf } from '../../components/AsOf';
import { Skeleton } from '../../components/Skeleton';

const K = 'ui:home-detail';
/** 막대 칸 수 — 1분에 한 칸. */
const SPARK_MINUTES = 30;
const MIN_MS = 60_000;

/** 라이브 행 시각 → 최근 30분 분 단위 건수(오래된 순). */
export function sparkCounts(timestamps: ReadonlyArray<number>, now: number): number[] {
  const counts = new Array<number>(SPARK_MINUTES).fill(0);
  for (const ts of timestamps) {
    const age = now - ts;
    if (age < 0 || age >= SPARK_MINUTES * MIN_MS) continue;
    counts[SPARK_MINUTES - 1 - Math.floor(age / MIN_MS)] += 1;
  }
  return counts;
}

export interface HomeDetailProps {
  recent: RecentSummary | null | undefined;
  todayTokens: TodayTokens | null | undefined;
  todayCache: CacheStats | null | undefined;
  topRequests: TopRequest[] | null | undefined;
  /** 막대에 셀 요청 시각(ms). 끊긴 동안을 아직 메우지 않았으면 undefined(자리 표시). */
  liveTimestamps: ReadonlyArray<number> | undefined;
  /** 기간 단추의 지금 기간 이름(토큰 많이 쓴 요청 머리). */
  periodLabel: string;
  /** 토큰 많이 쓴 요청을 센 시각. */
  topRequestsAsOf?: ReactNode;
  sessions: ReadonlyArray<UsageSessionLike>;
  /** 세션 목록을 아직 받는 중(제목 자리만 둔다). */
  titlesLoading?: boolean;
  /** turnId 가 null 이면 세션만 연다. */
  onOpenRequest: (sessionId: string, turnId: string | null) => void;
  /** 막대 기준 시각 — 보던 막대를 그대로 둘 때는 그것을 센 시각. */
  now?: number;
}

type Row = [label: string, value: ReactNode, tone?: string];

function Kv({ rows }: { rows: Row[] }): ReactElement {
  return (
    <dl className="home-kv">
      {rows.map(([k, v, tone]) => (
        <Fragment key={k}>
          <dt>{k}</dt>
          <dd className={tone ? `data-num ${tone}` : 'data-num'}>{v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

export function HomeDetail({
  recent, todayTokens, todayCache, topRequests, liveTimestamps, periodLabel, topRequestsAsOf, sessions, titlesLoading = false, onOpenRequest, now = Date.now(),
}: HomeDetailProps): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const none = t('ui:empty-state.no-records');
  const spark = sparkCounts(liveTimestamps ?? [], now);
  const sparkMax = Math.max(1, ...spark);
  const sparkTotal = spark.reduce((a, b) => a + b, 0);

  // 줄 수는 값과 상관없이 같다 — 기다리는 동안은 값 자리만 비우고, 값이 없으면 '기록 없음'.
  const cell = (loading: boolean, value: string | null): ReactNode => (loading ? <Skeleton variant="line-sm" width={44} /> : value ?? none);

  const seen = recent && recent.totalRequests > 0 ? recent : null;
  const recentRows: Row[] = [
    [t(`${K}.requests`), cell(recent === undefined, recent ? fmt(recent.totalRequests) : null)],
    [t('ui:html.timeline-meta.p95-label'), cell(recent === undefined, seen && formatP95(seen.p95DurationMs))],
    [t('ui:html.timeline-meta.error-rate-label'), cell(recent === undefined, seen && formatErrorRate(seen.errorRate)),
      recent?.errorRate != null && recent.errorRate > 0.01 ? 'is-danger' : undefined],
  ];

  const hit = todayCache && hasCacheRecords(todayCache) ? computeHitRateView(todayCache.hitRate).labelText : null;
  const used = todayTokens && todayTokens.total > 0 ? todayTokens : null;
  const tokenCell = (pick: (d: TodayTokens) => number): ReactNode => cell(todayTokens === undefined, used && fmtToken(pick(used)));
  const tokenRows: Row[] = [
    [t('ui:usage-insights.method-input'), tokenCell((d) => d.input)],
    [t('ui:usage-insights.method-output'), tokenCell((d) => d.output)],
    [t('ui:usage-insights.method-cache-write'), tokenCell((d) => d.cacheCreation)],
    [t('ui:usage-insights.method-cache-read'), tokenCell((d) => d.cacheRead)],
    [t(`${K}.total`), tokenCell((d) => d.total)],
    [t(`${K}.cache-hit`), cell(todayCache === undefined, hit)],
  ];

  const byId = new Map(sessions.map((s) => [s.id, s]));
  const auto = t('ui:detail-view.auto-only-title');

  return (
    <div className="home-detail-cols" data-home-detail-body>
      <section className="home-detail-col" data-home-detail-col="requests">
        <h3>{t(`${K}.requests`)} <small>{t(`${K}.period-recent`)}<AsOf view={homeViews.recent()} /></small></h3>
        {liveTimestamps === undefined ? (
          <div className="home-spark" aria-busy="true"><Skeleton variant="block" style={{ height: '100%' }} /></div>
        ) : (
          <div className="home-spark" role="img" aria-label={t(`${K}.spark-aria`, { count: sparkTotal })} data-tip={t(`${K}.spark-tip`)}>
            {spark.map((n, i) => (
              <span key={i} className="home-spark-bar" style={{ height: `${Math.round((n / sparkMax) * 100)}%` }} />
            ))}
          </div>
        )}
        <Kv rows={recentRows} />
      </section>
      <section className="home-detail-col" data-home-detail-col="tokens">
        <h3>{t(`${K}.tokens`)} <small>{t('ui:main.date-filter.today.label')}<AsOf view={homeViews.todayTokens()} /></small></h3>
        <Kv rows={tokenRows} />
      </section>
      <section className="home-detail-col" data-home-detail-col="top-requests">
        <h3>{t(`${K}.top-requests`)} <small className="home-card-period">{periodLabel}{topRequestsAsOf}</small></h3>
        <div className="home-top-req-body">
          {topRequests === undefined ? (
            <div className="home-top-req" aria-hidden="true">
              {Array.from({ length: TOP_REQUESTS_LIMIT }, (_, i) => (
                <span className="home-top-req-sk" key={i}><Skeleton width={40} /><Skeleton width="60%" /></span>
              ))}
            </div>
          ) : !topRequests || topRequests.length === 0 ? (
            <p className="home-card-empty">{none}</p>
          ) : (
            <ol className="home-top-req">
              {topRequests.map((r) => {
                const row = byId.get(r.sessionId);
                const title = titleOf(row, auto) ?? r.sessionId.slice(0, 8);
                return (
                  <li key={r.id} {...copyTarget({ id: r.id }, pa.masked)}>
                    <button type="button" data-top-request={r.id} onClick={() => onOpenRequest(r.sessionId, r.turnId)}>
                      <b className="data-num">{fmtToken(r.tokens)}</b>
                      <span className="home-top-req-tool">{r.toolName ?? r.type ?? '—'}</span>
                      {/* 가리기(4.17 E5) — 세션 제목은 '세션 n'. */}
                      {!row && titlesLoading
                        ? <Skeleton width="60%" />
                        : <small className="usage-top-text">{pa.session(row?.alias_no ?? null, title)}</small>}
                      <ShellIcon name="chevron-right" className="home-top-req-icon" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>
    </div>
  );
}
