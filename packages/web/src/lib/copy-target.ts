/**
 * lib/copy-target.ts — 맥 앱의 오른쪽 누르기 메뉴가 읽는 복사 속성.
 *
 * 앱은 누른 자리에서 가장 가까운 data-copy-id(번호)·data-copy-path(경로)를 찾아 복사 메뉴를 띄운다.
 * 화면에는 줄여 보여도 값은 전체를 넣는다. 가리는 중에는 원문이 DOM 에 남지 않게 붙이지 않는다.
 */
export interface CopyTargetProps {
  'data-copy-id'?: string;
  'data-copy-path'?: string;
}

export interface CopyValue { id?: string | null; path?: string | null }

export function copyTarget({ id, path }: CopyValue, masked: boolean): CopyTargetProps {
  if (masked) return {};
  return { ...(id ? { 'data-copy-id': id } : {}), ...(path ? { 'data-copy-path': path } : {}) };
}
