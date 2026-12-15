/**
 * features/meta-docs/MetaDocsBlockedCard.tsx — 도구 탭 맨 위 '막힌 곳' 카드 (5.2 C8)
 *
 * 시안: 허브 .claude/docs/design/spyglass-layout/docs-health.js toolsTab() — "Bash 4번 연속 실패 · 세션 1 의 T44부터 T47까지 · [그 세션 보기]".
 * 네 상태가 서로 다르게 보인다(가짜 0 금지):
 *  - 프로젝트를 고르지 않음 → "프로젝트를 고르세요" (읽지도 않는다)
 *  - 읽는 중              → 스켈레톤
 *  - 읽지 못함            → 불러오기 실패 + [다시 시도]
 *  - 0건                  → "막힌 곳 없음"
 * 줄을 누르면 그 세션 상세의 첫 실패 턴으로 열린다(browse-route sessionTurnPath, 턴을 모르면 세션만).
 *
 * 데이터·기준은 blocked-runs.ts(홈 막힌 곳과 같은 repeated_failures·같은 창).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { sessionPath, sessionTurnPath } from '../../app/browse-route';
import { LoadFailed } from '../../components/LoadFailed';
import { SkeletonRows } from '../../components/Skeleton';
import { BLOCKED_MAX_ROWS, blockedOfProject, hasProject, type BlockedRun } from './blocked-runs';

const K = 'ui:tool-stats';

export interface MetaDocsBlockedCardProps {
  /** 좌측에서 고른 프로젝트. 고르지 않았으면 null·전체 sentinel. */
  project: string | null;
  /** 최근 창의 묶음 — null 이면 아직 모르거나 읽지 못함(failed 로 가른다). */
  runs: BlockedRun[] | null;
  loading?: boolean;
  failed?: boolean;
  onRetry?: () => void;
}

/** "세션 n 의 T44부터 T47까지" — 턴을 모르면 세션만, 한 턴이면 그 턴만. */
function WhereText({ run }: { run: BlockedRun }): ReactElement {
  const { t } = useTranslation();
  const session = run.aliasNo !== null ? t('ui:privacy.session', { n: run.aliasNo }) : run.sessionId.slice(0, 8);
  const { firstTurn: from, lastTurn: to } = run;
  if (from === null) return <>{session}</>;
  if (to === null || to === from) return <>{t(`${K}.blocked-where-one`, { session, turn: from })}</>;
  return <>{t(`${K}.blocked-where-range`, { session, from, to })}</>;
}

export function MetaDocsBlockedCard({ project, runs, loading = false, failed = false, onRetry }: MetaDocsBlockedCardProps): ReactElement {
  const { t } = useTranslation();
  let body: ReactElement;
  if (!hasProject(project)) {
    body = (
      <div className="state-empty" data-blocked-state="pick">
        <span className="state-empty-title">{t(`${K}.blocked-pick`)}</span>
        <span className="state-empty-hint">{t(`${K}.blocked-pick-hint`)}</span>
      </div>
    );
  } else if (failed) {
    body = (
      <div className="state-empty" data-blocked-state="failed">
        <LoadFailed onRetry={onRetry} />
      </div>
    );
  } else if (loading || runs === null) {
    body = <SkeletonRows rows={2} className="ts-mx-skeleton" />;
  } else {
    const mine = blockedOfProject(runs, project);
    if (mine.length === 0) {
      body = (
        <div className="state-empty" data-blocked-state="none">
          <span className="state-empty-title">{t(`${K}.blocked-none`)}</span>
          <span className="state-empty-hint">{t(`${K}.blocked-none-hint`)}</span>
        </div>
      );
    } else {
      const shown = mine.slice(0, BLOCKED_MAX_ROWS);
      body = (
        <ul className="blocked-list" data-blocked-state="rows">
          {shown.map((run, i) => (
            <li key={`${run.sessionId}-${run.tool}-${i}`} className="blocked-row">
              <div className="blocked-row-text">
                <b>{t(`${K}.blocked-row`, { tool: run.tool, count: run.streak })}</b>
                <span className="blocked-row-where"><WhereText run={run} /></span>
              </div>
              <Link
                className="blocked-row-open"
                to={run.firstTurnId ? sessionTurnPath(run.sessionId, run.firstTurnId) : sessionPath(run.sessionId)}
              >
                {t(`${K}.blocked-open`)}
              </Link>
            </li>
          ))}
        </ul>
      );
    }
  }
  return (
    <section className="blocked-card" aria-label={t(`${K}.blocked-title`)}>
      <header className="blocked-card-head">
        <h2>{t(`${K}.blocked-title`)}</h2>
        <span>{t(`${K}.blocked-window`)}</span>
      </header>
      {body}
    </section>
  );
}
