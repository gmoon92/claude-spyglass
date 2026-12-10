/**
 * features/session-detail/SessionTitleText.tsx — 세션 제목 한 칸 (4.17 F31, dev-plan 6-4)
 *
 * 상세 머리(app/BrowseLayout.tsx)와 세션 목록 행(components/render/SessionRow.tsx)이 같은 칸을 쓴다.
 *  - text   : 첫 사람 입력. 넘치면 말줄임, 툴팁에 전체.
 *  - none   : "자동 입력만 있는 세션"(흐린 글씨). ID 는 호출처가 옆에 그대로 둔다.
 *  - unknown: 아무것도 그리지 않는다 — 호출처가 지금 표시(ID·옛 첫 입력)를 유지한다.
 * 가리기(4.17 E5): 켜져 있으면 제목 대신 '세션 n'(aliasNo = 서버 alias_no).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionTitle } from './session-title';
import { usePrivacyAlias } from '../../lib/privacy-alias';

export function SessionTitleText({ title, className, aliasNo = null }: { title: SessionTitle; className: string; aliasNo?: number | null }): ReactElement | null {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  // 가리기(4.17 E5): 제목은 '세션 n'(서버 고정 번호). 툴팁에도 원문을 두지 않는다.
  if (pa.masked && title.state !== 'unknown') return <span className={className}>{pa.session(aliasNo, '')}</span>;
  if (title.state === 'text') return <span className={className} data-tip={title.text}>{title.text}</span>;
  if (title.state === 'none') return <span className={`${className} is-auto`}>{t('ui:detail-view.auto-only-title')}</span>;
  return null;
}
