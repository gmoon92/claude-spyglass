/**
 * features/session-detail/SessionTitleText.tsx — 세션 제목 한 칸 (4.17 F31, dev-plan 6-4)
 *
 * 상세 머리(app/BrowseLayout.tsx)와 세션 목록 행(components/render/SessionRow.tsx)이 같은 칸을 쓴다.
 *  - text   : 첫 사람 입력. 넘치면 말줄임, 툴팁에 전체.
 *  - none   : "자동 입력만 있는 세션"(흐린 글씨). ID 는 호출처가 옆에 그대로 둔다.
 *  - unknown: 아무것도 그리지 않는다 — 호출처가 지금 표시(ID·옛 첫 입력)를 유지한다.
 * 가리기 대상이다(className 이 state.css 가리기 목록에 있다).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionTitle } from './session-title';

export function SessionTitleText({ title, className }: { title: SessionTitle; className: string }): ReactElement | null {
  const { t } = useTranslation();
  if (title.state === 'text') return <span className={className} data-tip={title.text}>{title.text}</span>;
  if (title.state === 'none') return <span className={`${className} is-auto`}>{t('ui:detail-view.auto-only-title')}</span>;
  return null;
}
