/**
 * features/meta-docs/MetaDocsBlockedCard.tsx — 도구 탭 맨 위 '막힌 곳' 카드 (5.2 C8)
 *
 * 시안: 허브 .claude/docs/design/spyglass-layout/docs-health.js toolsTab() — "Bash 4번 연속 실패 · 세션 1 의 T44부터 T47까지 · [그 세션 보기]".
 * 네 상태가 서로 다르게 보인다(가짜 0 금지):
 *  - 프로젝트를 고르지 않음 → "프로젝트를 고르세요" (읽지도 않는다)
 *  - 읽는 중              → 스켈레톤
 *  - 읽지 못함            → 불러오기 실패 + [다시 시도]. 지난 값이 있으면 줄은 두고 머리에 센 시각과 함께 보인다
 *  - 0건                  → "막힌 곳 없음"
 * 줄은 BlockedRow(주간 요약과 같은 부품)가 그린다.
 *
 * 데이터·기준은 blocked-runs.ts(홈 막힌 곳과 같은 repeated_failures·같은 창).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { AsOf } from '../../components/AsOf';
import { LoadFailed } from '../../components/LoadFailed';
import { SkeletonText } from '../../components/Skeleton';
import { BlockedRow } from './BlockedRow';
import { BLOCKED_MAX_ROWS, BLOCKED_VIEW, blockedOfProject, hasProject, type BlockedRun } from './blocked-runs';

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

export function MetaDocsBlockedCard({ project, runs, loading = false, failed = false, onRetry }: MetaDocsBlockedCardProps): ReactElement {
  const { t } = useTranslation();
  const waiting = hasProject(project) && !failed && (loading || runs === null);
  const keptOnFail = hasProject(project) && failed && runs !== null;
  let body: ReactElement;
  if (!hasProject(project)) {
    body = (
      <div className="state-empty" data-blocked-state="pick">
        <span className="state-empty-title">{t(`${K}.blocked-pick`)}</span>
        <span className="state-empty-hint">{t(`${K}.blocked-pick-hint`)}</span>
      </div>
    );
  } else if (failed && runs === null) {
    body = (
      <div className="state-empty" data-blocked-state="failed">
        <LoadFailed onRetry={onRetry} />
      </div>
    );
  } else if (waiting || runs === null) {
    body = (
      <ul className="blocked-list" aria-hidden="true">
        {[0, 1].map((i) => (
          <li key={i} className="blocked-row">
            <div className="blocked-row-text">
              <b><SkeletonText width={180} /></b>
              <span className="blocked-row-where"><SkeletonText width={260} /></span>
            </div>
          </li>
        ))}
      </ul>
    );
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
            <BlockedRow key={`${run.sessionId}-${run.tool}-${i}`} run={run} />
          ))}
        </ul>
      );
    }
  }
  return (
    <section className="blocked-card" aria-label={t(`${K}.blocked-title`)}>
      <header className="blocked-card-head">
        <h2>{t(`${K}.blocked-title`)}</h2>
        <span>
          {t(`${K}.blocked-window`)}
          {hasProject(project) ? <AsOf view={BLOCKED_VIEW} /> : null}
          {keptOnFail ? <LoadFailed onRetry={onRetry} /> : null}
        </span>
      </header>
      {/* 높이가 늘 같다(tool-stats.css) — 상태나 줄 수가 바뀌어도 아래 도구 표가 움직이지 않는다. */}
      <div className="blocked-card-body" aria-busy={waiting}>{body}</div>
    </section>
  );
}
