/**
 * features/session-detail/CleanedNotice.tsx — 원본 기록이 정리된 세션의 상세
 *
 * 정리(보관 기간)로 대화·요청이 지워진 세션은 시간 합계만 남는다. 홈 「비싼 세션」에는 그대로 나오므로, 눌러 들어온 사람에게
 * 빈 상세 대신 까닭과 남은 것(기간·모델 호출 수·사용량)을 보인다.
 *
 * 호출 흐름: SessionsLayout → useSessionSummary(404 의 cleaned) → 상세 칸에 이 컴포넌트.
 */
import { useEffect, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { fmt, fmtDayTime, fmtToken } from '../../lib/formatters';
import type { SessionCleaned } from '../../lib/session-summary-api';
import { useAppStore } from '../../stores/app-store';

const K = 'session:session-detail.cleaned';

export function CleanedNotice({ cleaned }: { cleaned: SessionCleaned }): ReactElement {
  const { t } = useTranslation();
  const setTurnFocus = useAppStore((s) => s.setTurnFocus);
  // 홈 「비싼 세션」은 가장 큰 턴을 고르라는 표지를 남기고 온다. 고를 턴이 없으니 지운다 — 남으면 다음에 여는 세션에 걸린다.
  useEffect(() => setTurnFocus(null), [setTurnFocus]);
  return (
    <div className="state-empty" data-session-cleaned>
      <span className="state-empty-title">{t(`${K}.title`)}</span>
      <span className="state-empty-hint">
        {t(`${K}.kept`, {
          from: fmtDayTime(cleaned.firstAt),
          to: fmtDayTime(cleaned.lastAt + 3_600_000), // 합계는 시간 단위(lastAt 은 그 시간의 시작)라 끝은 다음 정시
          calls: fmt(cleaned.calls),
          usage: fmtToken(cleaned.usageWeight),
        })}
      </span>
    </div>
  );
}
