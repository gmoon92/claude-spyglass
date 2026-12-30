/**
 * features/session-detail/SessionDetailHead.tsx — 세션 상세 머리 (5.2 4c-2 · 컨펌 시안 `sessionDetail` 머리)
 *
 * 위에서 아래로:
 *  1) 빵부스러기 「← 모든 세션  프로젝트」(S11). 「← 모든 세션」 은 Esc 와 같은 동작 — /sessions(D1).
 *  2) 제목 줄 — 세션 제목(첫 사람 입력, S12) · 「진행 중」/「끝남」 · 마찰 배지(누르면 처방 카드, S14).
 *  3) 사실 줄 6칸(S13) — 모델 · 시작 · 턴 · 사용량 · 캐시 적중률 · ID 앞부분(누르면 복사).
 *     캐시 적중률은 세션 화면에서 이 칸 하나(D3 — 예전 상세 캐시 패널은 없다). 모르는 값은 「—」(가짜 0 금지).
 *
 * 가리기(E5): 제목 「세션 n」, 프로젝트 「프로젝트 n」. 세션 ID 는 그대로(S27).
 * 의존성: session-detail(SessionTitleText·FrictionBadges·session-title), lib(formatters·privacy-alias·session-summary-api),
 *   components/render/model(ModelChip), app/shell/ShellIcon.
 * 호출 흐름: SessionsLayout(#chartSection 머리) → <SessionDetailHead/>
 */
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtTimestamp, fmtToken } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { copyTarget } from '../../lib/copy-target';
import type { SessionSummaryFacts } from '../../lib/session-summary-api';
import { ModelChip } from '../../components/render/model';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { SessionTitleText } from './SessionTitleText';
import { FrictionBadges } from './FrictionBadges';
import type { SessionAlias, SessionTitle } from './session-title';

const K = 'ui:session-head';
/** 복사했다는 표시를 두는 시간(ms). */
const COPIED_MS = 1500;

export interface SessionDetailHeadProps {
  sessionId: string;
  title: SessionTitle;
  alias: SessionAlias;
  projectName: string | null;
  /** 서버 live_state(live·stale·ended). 모르면 null — 상태 꼬리표를 그리지 않는다. */
  liveState: string | null;
  /** 턴 수 — 받은 턴(사람·자동 모두). 아직 모르면 null. */
  turnCount: number | null;
  facts: SessionSummaryFacts | null;
  onBack: () => void;
  /** 마찰 카드 [오류 요청] → [요청] 탭. */
  onShowRequests: () => void;
}

function Fact({ label, children, tip }: { label: string; children: ReactElement | string; tip?: string }): ReactElement {
  return (
    <div className="fact" data-tip={tip}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function SessionDetailHead({
  sessionId,
  title,
  alias,
  projectName,
  liveState,
  turnCount,
  facts,
  onBack,
  onShowRequests,
}: SessionDetailHeadProps): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);
  const copyId = useCallback(() => {
    void globalThis.navigator?.clipboard?.writeText(sessionId).then(
      () => setCopied(true),
      () => undefined,
    );
  }, [sessionId]);

  const project = projectName ? pa.project(alias.project, projectName) : '';
  const none = <span className="fact-none">—</span>;
  const live = liveState === 'live' || liveState === 'stale';

  return (
    <header className="session-head">
      <nav className="session-crumb" aria-label={t(`${K}.crumb-aria`)}>
        <button type="button" className="session-back" onClick={onBack} data-tip={t(`${K}.back-tip`)}>
          <ShellIcon name="chevron-right" className="session-back-icon" />
          <span>{t(`${K}.back`)}</span>
        </button>
        {project ? <span className="session-crumb-project" data-tip={project}>{project}</span> : null}
      </nav>

      <div className="session-title-line">
        <h2 className="session-title">
          <SessionTitleText title={title} aliasNo={alias.session} className="detail-session-title" />
          {title.state === 'unknown' ? <span className="detail-session-title">{`${sessionId.slice(0, 8)}…`}</span> : null}
        </h2>
        {liveState ? (
          <span className="session-status ds-badge" data-tone={live ? 'success' : 'neutral'}>
            {live ? t(`${K}.status-live`) : t(`${K}.status-ended`)}
          </span>
        ) : null}
        <FrictionBadges sessionId={sessionId} onShowRequests={onShowRequests} />
      </div>

      <dl className="fact-strip" aria-label={t(`${K}.facts-aria`)}>
        <Fact label={t(`${K}.fact-model`)}>{facts?.model ? <ModelChip r={{ model: facts.model }} mini /> : none}</Fact>
        <Fact label={t(`${K}.fact-started`)}>{facts?.startedAt ? <span className="num">{fmtTimestamp(facts.startedAt)}</span> : none}</Fact>
        <Fact label={t(`${K}.fact-turns`)}>{turnCount != null ? <span className="num">{turnCount.toLocaleString()}</span> : none}</Fact>
        <Fact label={t(`${K}.fact-usage`)} tip={t('session:rows.usage-tip')}>
          {facts?.usageWeight != null ? <span className="num">{fmtToken(facts.usageWeight)}</span> : none}
        </Fact>
        <Fact label={t(`${K}.fact-cache`)} tip={t(`${K}.fact-cache-tip`)}>
          {facts?.cacheHitRate != null ? <span className="num">{`${(facts.cacheHitRate * 100).toFixed(1)}%`}</span> : none}
        </Fact>
        <Fact label={t(`${K}.fact-id`)}>
          <button type="button" className="id-copy num" {...copyTarget({ id: sessionId }, pa.masked)} onClick={copyId} data-tip={sessionId} aria-label={t(`${K}.copy-id`)}>
            <span>{`${sessionId.slice(0, 8)}…`}</span>
            <ShellIcon name="copy" />
            {copied ? <span className="id-copied" role="status">{t(`${K}.copied`)}</span> : null}
          </button>
        </Fact>
      </dl>
    </header>
  );
}
