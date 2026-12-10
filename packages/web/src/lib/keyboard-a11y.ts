/**
 * lib/keyboard-a11y.ts — 클릭으로만 쓰던 행·정렬 머리·턴 마커를 키보드로도 쓰게 하는 공용 키 처리
 * (ux-clarity ops #29, 4.16.2)
 *
 * 책임:
 *  - Enter·Space → 클릭과 같은 동작(펼치기·고르기·정렬).
 *  - 행: 위·아래 화살표·Home·End 로 같은 묶음(부모 요소) 안의 다음 행으로 포커스를 옮긴다.
 *    `data-kb-row` 가 붙은 형제만 센다 — 펼친 본문 행·스켈레톤 행은 건너뛴다.
 *  - 탭(턴 마커): 좌·우 화살표·Home·End 로 같은 tablist 안의 탭으로 포커스를 옮긴다(고르기는 Enter·Space).
 *
 * 키 처리는 행·머리·마커 **컴포넌트 안**에서 이 함수들을 불러 붙인다 — 레이아웃 파일이 바뀌어도
 * 그대로 따라간다(4.16.2 화면 배치 재설계 대비).
 *
 * 안쪽 요소(행 안의 링크·버튼·입력)에서 올라온 키는 처리하지 않는다 — 그 요소가 자기 키를 쓴다.
 */
import type { KeyboardEvent } from 'react';

/** 행에 붙이는 표지 — 화살표 이동이 이 표지가 있는 형제만 오간다. */
export const KB_ROW_ATTR = 'data-kb-row';

function isActivation(e: KeyboardEvent): boolean {
  return e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar';
}

/** 이벤트가 이 요소 자신에서 났는가(안쪽 링크·버튼에서 올라온 키는 제외). */
function fromSelf(e: KeyboardEvent): boolean {
  return e.target === e.currentTarget;
}

function focusAt(list: HTMLElement[], current: HTMLElement, key: string, prev: string, next: string): boolean {
  const i = list.indexOf(current);
  if (i < 0 || list.length === 0) return false;
  let to = -1;
  if (key === next) to = Math.min(i + 1, list.length - 1);
  else if (key === prev) to = Math.max(i - 1, 0);
  else if (key === 'Home') to = 0;
  else if (key === 'End') to = list.length - 1;
  if (to < 0) return false;
  list[to].focus();
  return true;
}

/**
 * Enter·Space 만 처리하는 keydown — 정렬 머리·링크처럼 이동이 필요 없는 요소용.
 * Space 의 기본 동작(페이지 스크롤)은 막는다.
 */
export function onActivateKey<E extends HTMLElement>(activate: () => void): (e: KeyboardEvent<E>) => void {
  return (e) => {
    if (!fromSelf(e) || !isActivation(e)) return;
    e.preventDefault();
    e.stopPropagation();
    activate();
  };
}

/** 행 keydown — Enter·Space 로 activate, 위·아래·Home·End 로 같은 묶음의 행 이동. */
export function onRowKey<E extends HTMLElement>(activate?: () => void): (e: KeyboardEvent<E>) => void {
  return (e) => {
    if (!fromSelf(e)) return;
    if (isActivation(e)) {
      if (!activate) return;
      e.preventDefault();
      activate();
      return;
    }
    const self = e.currentTarget as HTMLElement;
    const parent = self.parentElement;
    if (!parent) return;
    const rows = Array.from(parent.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute(KB_ROW_ATTR) && !c.hidden,
    );
    if (focusAt(rows, self, e.key, 'ArrowUp', 'ArrowDown')) e.preventDefault();
  };
}

/**
 * 키보드로 쓰는 행의 공통 속성 — tabIndex·표지·keydown.
 * 선택·펼침 상태(aria-selected·aria-expanded)는 행마다 뜻이 달라 호출처가 붙인다.
 */
export function rowKeyProps<E extends HTMLElement>(activate?: () => void): {
  tabIndex: number;
  [KB_ROW_ATTR]: string;
  onKeyDown: (e: KeyboardEvent<E>) => void;
} {
  return { tabIndex: 0, [KB_ROW_ATTR]: '', onKeyDown: onRowKey<E>(activate) };
}

/**
 * 탭 keydown(턴 마커) — Enter·Space 로 activate, 좌·우·Home·End 로 같은 tablist 의 탭 이동.
 * 이동만 하고 고르지는 않는다(고르면 턴 상세를 새로 불러와 화살표로 훑기가 무거워진다).
 */
export function onTabKey<E extends HTMLElement>(activate?: () => void): (e: KeyboardEvent<E>) => void {
  return (e) => {
    if (!fromSelf(e)) return;
    if (isActivation(e)) {
      e.preventDefault();
      activate?.();
      return;
    }
    const self = e.currentTarget as HTMLElement;
    const list = self.closest('[role="tablist"]');
    if (!list) return;
    const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
    if (focusAt(tabs, self, e.key, 'ArrowLeft', 'ArrowRight')) e.preventDefault();
  };
}
