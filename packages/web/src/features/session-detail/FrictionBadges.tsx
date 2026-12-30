/**
 * features/session-detail/FrictionBadges.tsx — 세션 상세 머리의 마찰 신호 배지 (ux-clarity F2)
 *
 *   `Bash 4번 연속 실패` `Edit 3번 연속 실패` `권한 거부 2번`
 *
 * 책임:
 *  - 세션이 같은 도구 실패를 반복하며 헛돌았는지, 권한 거부로 막혔는지를 세션 상세 머리에서 바로 보이게 한다.
 *  - 신호가 없으면 아무것도 그리지 않는다. 연속 실패는 도구마다 하나(묶음이 여럿이면 ×N), 많은 순 최대 2개, 권한 거부는 1개.
 *  - 마지막 오류문은 경로가 섞일 수 있어 툴팁에만 넣고, 가리기(E4)가 켜져 있으면 툴팁에서도 뺀다.
 *
 *  - 배지를 누르면 카드가 열린다. 흔한 까닭을 알면 처방(FrictionRemedy), 모르면 마지막 오류문만 보인다.
 *
 * 의존성: lib/friction-api.ts(useSessionFriction — 집계는 서버 /api/friction), lib/privacy-mask.ts(usePrivacyMask),
 *   react-i18next(session:session-detail.friction.*). 배지 모양은 design-system .ds-badge[data-tone].
 *
 * 호출 흐름: BrowseLayout .chart-detail-meta(#detailBadges 다음) → <FrictionBadges sessionId/>
 *   → useSessionFriction → <FrictionBadgesView/>.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useSessionFriction, type SessionFriction } from '../../lib/friction-api';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { FrictionRemedy } from './FrictionRemedy';

const K = 'session:session-detail.friction';
/** 머리 한 줄에 보일 연속 실패 배지 수 — 나머지는 많지 않은 쪽이라 뺀다. */
const MAX_REPEATS = 2;

export interface FrictionBadgesViewProps {
  friction: SessionFriction;
  /** 가리기 켜짐 — 오류문을 툴팁에서 뺀다. */
  masked: boolean;
  /**
   * 배지를 누르면 열리는 카드의 [오류 요청] — 세션 [요청] 탭으로(5.2 4c-2 · S14). 없으면 배지는 누를 수 없는 표시만.
   */
  onShowRequests?: () => void;
}

/** 배지 나열(순수 뷰). 보일 것이 없으면 null. */
export function FrictionBadgesView({ friction, masked, onShowRequests }: FrictionBadgesViewProps): ReactElement | null {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const repeats = friction.repeats.slice(0, MAX_REPEATS);
  if (repeats.length === 0 && friction.permissionDenied <= 0) return null;
  const clickable = !!onShowRequests;
  const badgeProps = clickable
    ? { role: 'button', tabIndex: 0, 'aria-expanded': open, onClick: () => setOpen((v) => !v), onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen((v) => !v); } } }
    : {};
  return (
    <>
    <div className="detail-friction" role="group" aria-label={t(`${K}.aria`)}>
      {repeats.map((r) => {
        const tip = [
          r.lastError && !masked
            ? t(`${K}.repeat-tip-error`, { tool: r.tool, count: r.streak, error: r.lastError })
            : t(`${K}.repeat-tip`, { tool: r.tool, count: r.streak }),
          ...(r.runs > 1 ? [t(`${K}.repeat-runs-tip`, { count: r.runs })] : []),
          ...(r.cause && clickable ? [t(`${K}.remedy.open-tip`)] : []),
        ].join('\n');
        return (
          <span
            key={r.tool}
            className="detail-friction-badge ds-badge"
            data-tone="warn"
            data-friction="repeat"
            data-tip={tip}
            {...badgeProps}
          >
            {t(`${K}.repeat`, { tool: r.tool, count: r.streak })}
            {/* 같은 도구 연속 실패 묶음이 여럿 — 배지를 나란히 세우지 않고 수로(5.0.0 S6). */}
            {r.runs > 1 ? <span className="detail-friction-runs">×{r.runs}</span> : null}
          </span>
        );
      })}
      {friction.permissionDenied > 0 ? (
        <span
          className="detail-friction-badge ds-badge"
          data-tone="warn"
          data-friction="denied"
          data-tip={t(`${K}.denied-tip`, { count: friction.permissionDenied })}
          {...badgeProps}
        >
          {t(`${K}.denied`, { count: friction.permissionDenied })}
        </span>
      ) : null}
    </div>
    {open && clickable ? (
      <div className="detail-friction-card" role="region" aria-label={t(`${K}.aria`)}>
        <ul>
          {repeats.map((r) => (
            <li key={r.tool}>
              <b>{t(`${K}.repeat`, { tool: r.tool, count: r.streak })}</b>
              {r.cause ? <FrictionRemedy cause={r.cause} streak={r.streak} masked={masked} /> : null}
              {!r.cause && r.lastError && !masked ? <span className="detail-friction-error">{t(`${K}.last-error`, { error: r.lastError })}</span> : null}
            </li>
          ))}
          {friction.permissionDenied > 0 ? <li><b>{t(`${K}.denied`, { count: friction.permissionDenied })}</b></li> : null}
        </ul>
        <button type="button" className="detail-friction-go" onClick={onShowRequests}>{t(`${K}.show-requests`)}</button>
      </div>
    ) : null}
    </>
  );
}

/** 세션 상세 머리의 마찰 신호 — 읽기 전이거나 실패하면 아무것도 그리지 않는다. */
export function FrictionBadges({ sessionId, onShowRequests }: { sessionId: string | null | undefined; onShowRequests?: () => void }): ReactElement | null {
  const friction = useSessionFriction(sessionId);
  const [masked] = usePrivacyMask();
  return friction ? <FrictionBadgesView friction={friction} masked={masked} onShowRequests={onShowRequests} /> : null;
}
