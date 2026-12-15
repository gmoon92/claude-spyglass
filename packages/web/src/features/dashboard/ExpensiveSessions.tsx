/**
 * features/dashboard/ExpensiveSessions.tsx — 홈 「비싼 세션」 카드: 기간 단추를 따르는 사용량 큰 세션 (5.2 4b-2, 컨펌 K3·B2)
 *
 * 책임:
 *  - 기간(오늘·7일·30일·전체·직접 지정) 안 사용량(비용 무게)이 큰 세션 세 줄, 큰 것이 위(B2).
 *    계산은 서버 한 곳(GET /api/usage/top-sessions → storage getTopUsageSessions) — 여기서는 그리기만.
 *  - 머리에 기간 이름(기간 단추를 따른다 — B1·D2). 행은 UsageTopList(오늘 카드에 있던 것과 같은 마크업·가리기).
 *  - 첫 응답 전에는 자리만, 없거나 실패면 '기록 없음' 한 줄.
 *
 * 의존성: UsageInsights(UsageTopList), react-i18next.
 * 호출 흐름: HomeLayout → useTopUsageSessions(activeRange) → <ExpensiveSessions top sessions periodLabel onOpenSession/>
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { UsageTopSession } from '../../lib/usage-insights-api';
import { UsageTopList, type UsageSessionLike } from './UsageInsights';

export interface ExpensiveSessionsProps {
  /** 첫 응답 전 undefined, 실패 null. */
  top: ReadonlyArray<UsageTopSession> | null | undefined;
  /** 제목·프로젝트를 찾는 세션 목록. */
  sessions: ReadonlyArray<UsageSessionLike>;
  /** 기간 단추의 지금 기간 이름(머리 표시). */
  periodLabel: string;
  onOpenSession: (sessionId: string) => void;
}

export function ExpensiveSessions({ top, sessions, periodLabel, onOpenSession }: ExpensiveSessionsProps): ReactElement {
  const { t } = useTranslation();
  const loading = top === undefined;
  const rows = top ? top.filter((s) => s.weight > 0) : [];
  const list = rows.length > 0 ? <UsageTopList top={rows} sessions={sessions} onOpenSession={onOpenSession} /> : null;
  return (
    <section className="home-card home-expensive" data-home-expensive aria-label={t('ui:usage-insights.top-label')} aria-busy={loading || undefined}>
      <header className="home-card-head">
        <span className="cache-panel-label" data-tip={t('ui:usage-insights.top-tip')}>{t('ui:usage-insights.top-label')}</span>
        <span className="home-card-period" data-tip={t('ui:home-models.period-tip')}>{periodLabel}</span>
      </header>
      {list ?? (loading ? null : <p className="home-card-empty">{t('ui:empty-state.no-records')}</p>)}
    </section>
  );
}
