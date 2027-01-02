/** components/notice — 앱이 먼저 건네는 작은 카드. 놓는 곳은 app/window/SideMenu.tsx, 건네는 것은 features/update 와 features/star. */
export { NoticeCard, type Notice } from './NoticeCard';
export { NoticeView } from './NoticeView';
export { useNoticeFocus } from './use-notice-focus';
export { useNoticeFit, useUnfold } from './use-notice-place';
