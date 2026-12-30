/**
 * features/meta-docs/BlockedRow.tsx — 막힌 곳 한 줄: "Bash 4번 연속 실패 · 까닭" / "세션 1 의 T44부터 T47까지" / [그 세션 보기]
 *
 * 누르면 그 세션 상세의 첫 실패 턴으로 열린다(browse-route sessionTurnPath, 턴을 모르면 세션만).
 *
 * 호출 흐름: 도구 탭 MetaDocsBlockedCard · 주간 요약 features/weekly/WeeklyView → <BlockedRow run/>
 */
import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { sessionPath, sessionTurnPath } from '../../app/browse-route';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import { useSSEStore } from '../../stores/sse-store';
import { sessionTitleOf, type SessionTitle } from '../session-detail/session-title';
import type { BlockedRun } from './blocked-runs';

const K = 'ui:tool-stats';

/** 줄 안에 넣는 제목 최대 글자 — 넘으면 말줄임(턴 범위가 잘리지 않게). */
const TITLE_MAX = 40;

/** 목록 캐시에 없는 세션(문서 건강으로 바로 들어옴) 제목 — 세션마다 한 번만 읽는다. */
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

/** children — 글 아래에 덧붙일 것(주간 요약의 까닭과 할 일). */
export function BlockedRow({ run, children }: { run: BlockedRun; children?: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const { masked } = usePrivacyAlias();
  return (
    <li className="blocked-row" {...copyTarget({ id: run.sessionId }, masked)}>
      <div className="blocked-row-text">
        <span className="blocked-row-what">
          <b>{t(`${K}.blocked-row`, { tool: run.tool, count: run.streak })}</b>
          {run.cause ? <span className="blocked-row-cause">{t(`session:session-detail.friction.remedy.${run.cause.kind}.label`)}</span> : null}
        </span>
        <span className="blocked-row-where"><WhereText run={run} /></span>
        {children}
      </div>
      <Link
        className="blocked-row-open"
        to={run.firstTurnId ? sessionTurnPath(run.sessionId, run.firstTurnId) : sessionPath(run.sessionId)}
      >
        {t(`${K}.blocked-open`)}
      </Link>
    </li>
  );
}
