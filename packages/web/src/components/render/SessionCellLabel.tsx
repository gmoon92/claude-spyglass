/**
 * render/SessionCellLabel.tsx — 「모든 세션」 표 세션 열의 글 (5.2 4c-1 · 결정 8 변경 · S10·S27)
 *
 * 여러 세션 요청이 섞인 표에서 행이 어느 세션 것인지 바로 읽히게, ID 대신 세션 제목(첫 사람 입력)을 보인다.
 *  - 세션 목록 캐시(sse-store sessions)에서 그 세션을 찾는다. 행마다 원시값(제목·별칭 번호)만 구독해 다른 세션이
 *    바뀌어도 이 칸은 다시 그리지 않는다.
 *  - 가리기(E5)가 켜져 있으면 「세션 n」. 목록에 없는 세션(오래된 세션)·제목을 모르는 세션은 지금처럼 ID 앞부분.
 *  - 툴팁은 세션 ID(가려도 ID 는 그대로 — S27).
 * 호출 흐름: RequestRow(showSession) .sess-id-link → <SessionCellLabel id/>
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useSSEStore } from '../../stores/sse-store';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { sessionAliasOf, sessionTitleOf } from '../../features/session-detail/session-title';

/** 목록 캐시에서 세션 하나를 찾아 「제목 / 자동만 / 모름」 과 별칭 번호를 한 문자열로 — 원시값이라 구독이 싸다. */
function pick(sessions: readonly unknown[], id: string): string {
  const row = sessions.find((s) => (s as { id?: unknown }).id === id);
  if (!row) return '';
  const title = sessionTitleOf(row);
  const alias = sessionAliasOf(row).session;
  const head = title.state === 'text' ? `t:${title.text}` : title.state === 'none' ? 'n:' : 'u:';
  return `${alias ?? ''}|${head}`;
}

export function SessionCellLabel({ id }: { id: string }): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const key = useSSEStore((s) => pick(s.sessions, id));
  const short = `${id.slice(0, 12)}…`; // 예전 칸과 같은 길이(좁은 열은 CSS 말줄임)
  // 목록에 없는 세션 — 제목을 모르니 ID 앞부분(가려도 ID 는 그대로 보인다, S27).
  if (!key) return <>{short}</>;
  const bar = key.indexOf('|');
  const aliasNo = bar > 0 ? Number(key.slice(0, bar)) : null;
  const head = key.slice(bar + 1);
  const text = head.startsWith('t:') ? head.slice(2) : '';
  if (pa.masked) return <>{pa.session(aliasNo, text || short)}</>;
  if (text) return <>{text}</>;
  if (head.startsWith('n:')) return <>{t('ui:detail-view.auto-only-title')}</>;
  return <>{short}</>;
}
