/**
 * features/meta-docs/MetaDocsBlockedCard.tsx — 도구 탭 맨 위 '막힌 곳' 카드 (5.2 C8)
 *
 * 시안: 허브 .claude/docs/design/spyglass-layout/docs-health.js toolsTab() — "Bash 4번 연속 실패 · 세션 1 의 T44부터 T47까지 · [그 세션 보기]".
 * 네 상태가 서로 다르게 보인다(가짜 0 금지):
 *  - 프로젝트를 고르지 않음 → "프로젝트를 고르세요" (읽지도 않는다)
 *  - 읽는 중              → 스켈레톤
 *  - 읽지 못함            → 불러오기 실패 + [다시 시도]. 지난 값이 있으면 줄은 두고 머리에 센 시각과 함께 보인다
 *  - 0건                  → "막힌 곳 없음"
 * 줄을 누르면 그 세션 상세의 첫 실패 턴으로 열린다(browse-route sessionTurnPath, 턴을 모르면 세션만).
 *
 * 데이터·기준은 blocked-runs.ts(홈 막힌 곳과 같은 repeated_failures·같은 창).
 */
import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useSSEStore } from '../../stores/sse-store';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { sessionTitleOf, type SessionTitle } from '../session-detail/session-title';
import { Link } from 'react-router-dom';
import { sessionPath, sessionTurnPath } from '../../app/browse-route';
import { AsOf } from '../../components/AsOf';
import { LoadFailed } from '../../components/LoadFailed';
import { SkeletonText } from '../../components/Skeleton';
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

/** 줄 안에 넣는 제목 최대 글자 — 넘으면 말줄임(턴 범위가 잘리지 않게). */
const TITLE_MAX = 40;

/** 목록 캐시에 없는 세션(문서 건강으로 바로 들어옴) 제목 — 세션마다 한 번만 읽는다. 카드는 최대 BLOCKED_MAX_ROWS 줄. */
const titleCache = new Map<string, Promise<SessionTitle>>();
function fetchSessionTitle(id: string): Promise<SessionTitle> {
  let p = titleCache.get(id);
  if (!p) {
    p = fetch(`/api/sessions/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(20_000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { success?: boolean; data?: unknown } | null) => (j?.success ? sessionTitleOf(j.data) : { state: 'unknown' as const }))
      .catch(() => ({ state: 'unknown' as const }));
    titleCache.set(id, p);
  }
  return p;
}

/** 세션 제목 — 세션 목록 캐시(sse-store)에서 찾고, 없으면 GET /api/sessions/:id 의 first_human_prompt. */
function useSessionTitle(id: string): SessionTitle {
  // 원시값(문자열)만 구독 — 객체를 돌려주면 매번 새 값이라 다시 그리기가 끝나지 않는다. '' = 목록에 없음·모름.
  const key = useSSEStore((st) => {
    const row = st.sessions.find((x) => (x as { id?: unknown }).id === id);
    const v = row ? sessionTitleOf(row) : null;
    return v?.state === 'text' ? `t:${v.text}` : v?.state === 'none' ? 'n:' : '';
  });
  const cached: SessionTitle | null = key.startsWith('t:') ? { state: 'text', text: key.slice(2) } : key === 'n:' ? { state: 'none' } : null;
  const [fetched, setFetched] = useState<SessionTitle | null>(null);
  const known = cached !== null;
  useEffect(() => {
    if (known) return;
    let live = true;
    void fetchSessionTitle(id).then((v) => { if (live) setFetched(v); });
    return () => { live = false; };
  }, [id, known]);
  return cached ?? fetched ?? { state: 'unknown' };
}

/**
 * "<세션 제목> 의 T44부터 T47까지" — 턴을 모르면 세션만, 한 턴이면 그 턴만.
 * 세션 이름 규칙은 세션 화면과 같다(5.2 DF-9 · B4·S27): 제목(첫 사람 입력), 가리기일 때만 「세션 n」,
 *   제목을 모르면 ID 앞부분, 자동 입력만 있는 세션은 그 문구.
 */
function WhereText({ run }: { run: BlockedRun }): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const title = useSessionTitle(run.sessionId);
  const short = run.sessionId.slice(0, 8);
  const text = title.state === 'text'
    ? (title.text.length > TITLE_MAX ? `${title.text.slice(0, TITLE_MAX)}…` : title.text)
    : title.state === 'none' ? t('ui:detail-view.auto-only-title') : short;
  // 가리기: 별칭 「세션 n」, 별칭이 없으면 ID 앞부분(가려도 ID 는 그대로 — S27).
  const session = pa.masked ? (run.aliasNo !== null ? t('ui:privacy.session', { n: run.aliasNo }) : short) : text;
  const { firstTurn: from, lastTurn: to } = run;
  if (from === null) return <>{session}</>;
  if (to === null || to === from) return <>{t(`${K}.blocked-where-one`, { session, turn: from })}</>;
  return <>{t(`${K}.blocked-where-range`, { session, from, to })}</>;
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
            <li key={`${run.sessionId}-${run.tool}-${i}`} className="blocked-row">
              <div className="blocked-row-text">
                <span className="blocked-row-what">
                  <b>{t(`${K}.blocked-row`, { tool: run.tool, count: run.streak })}</b>
                  {run.cause ? <span className="blocked-row-cause">{t(`session:session-detail.friction.remedy.${run.cause}.label`)}</span> : null}
                </span>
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
