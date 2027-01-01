/**
 * features/dashboard/ExpensiveSessions.tsx — 홈 「비싼 세션」 카드: 기간 단추를 따르는 사용량 큰 세션 (5.2 4b-2, 컨펌 K3·B2)
 *
 * 책임:
 *  - 기간(오늘·7일·30일·전체·직접 지정) 안 사용량(비용 무게)이 큰 세션 세 줄, 큰 것이 위(B2).
 *    계산은 서버 한 곳(GET /api/usage/top-sessions → storage getTopUsageSessions) — 여기서는 그리기만.
 *  - 머리에 기간 이름(기간 단추를 따른다 — B1·D2). 행은 UsageTopList(오늘 카드에 있던 것과 같은 마크업·가리기).
 *  - 첫 응답 전에는 같은 높이의 스켈레톤 세 줄. 줄이 셋보다 적거나 없어도 카드 높이는 같다(.home-expensive-body). 0건이면 '기록 없음', 불러오기 실패(null)면 공용 LoadFailed(「불러오지 못함」 + [다시 시도]) —
 *    서버 오류가 「그 기간에 쓴 세션 없음」 으로 읽히지 않게 둘을 가른다(K3 보정 1, 화면 문구 결정 S28).
 *
 * 의존성: UsageInsights(UsageTopList), react-i18next.
 * 호출 흐름: HomeLayout → useTopUsageSessions(activeRange) → <ExpensiveSessions top sessions periodLabel onOpenSession/>
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TOP_SESSIONS_LIMIT, type UsageTopSession } from '../../lib/usage-insights-api';
import { UsageTopList, type UsageSessionLike } from './UsageInsights';
import { LoadFailed } from '../../components/LoadFailed';
import { Skeleton } from '../../components/Skeleton';

export interface ExpensiveSessionsProps {
  /** 첫 응답 전 undefined, 실패 null. */
  top: ReadonlyArray<UsageTopSession> | null | undefined;
  /** 제목·프로젝트를 찾는 세션 목록. */
  sessions: ReadonlyArray<UsageSessionLike>;
  /** 기간 단추의 지금 기간 이름(머리 표시). */
  periodLabel: string;
  /** 값을 센 시각 — 오래됐을 때만 보인다(components/AsOf). */
  asOf?: ReactNode;
  onOpenSession: (sessionId: string) => void;
  /** 실패 때 [다시 시도]. */
  onRetry?: () => void;
  /** 세션 목록을 아직 받는 중(제목 자리만 둔다). */
  titlesLoading?: boolean;
}

export function ExpensiveSessions({ top, sessions, periodLabel, asOf, onOpenSession, onRetry, titlesLoading }: ExpensiveSessionsProps): ReactElement {
  const { t } = useTranslation();
  const loading = top === undefined;
  const rows = top ? top.filter((s) => s.weight > 0) : [];
  const list = rows.length > 0 ? <UsageTopList top={rows} sessions={sessions} onOpenSession={onOpenSession} titlesLoading={titlesLoading} /> : null;
  return (
    <section className="home-card home-expensive" data-home-expensive aria-label={t('ui:usage-insights.top-label')} aria-busy={loading || undefined}>
      <header className="home-card-head">
        <h2 className="home-card-title" data-tip={t('ui:usage-insights.top-tip')}>{t('ui:usage-insights.top-label')}</h2>
        <span className="home-card-period" data-tip={t('ui:usage-insights.top-period-tip')}>{periodLabel}{asOf}</span>
      </header>
      <div className="home-expensive-body">
        {list ?? (loading ? (
          <div className="usage-top-list" aria-hidden="true">
            {Array.from({ length: TOP_SESSIONS_LIMIT }, (_, i) => (
              <span className="usage-top-row" key={i}><Skeleton width={40} /><Skeleton width="60%" /></span>
            ))}
          </div>
        ) : top === null ? (
          <p className="home-card-empty" data-expensive-failed><LoadFailed onRetry={onRetry} /></p>
        ) : (
          <p className="home-card-empty" data-expensive-empty>{t('ui:empty-state.no-records')}</p>
        ))}
      </div>
    </section>
  );
}
