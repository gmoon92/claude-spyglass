/**
 * components/settings/index.ts — settings 공용 leaf 컴포넌트 barrel
 *
 * 설정 한 장으로 바뀌며 행·배지·옵션 카드·코드 복사 같은 leaf 는 지웠다. 복사 알림 Toast 만 남는다.
 *
 * @module components/settings
 */
export {
  Toast,
  type ToastProps,
  TOAST_SHOW_DELAY_MS,
  TOAST_DURATION_MS,
  TOAST_LEAVE_MS,
} from './Toast';
