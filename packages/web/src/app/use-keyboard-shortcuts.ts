// app/use-keyboard-shortcuts.ts — 전역 키보드 단축키 훅 (keyboard-shortcuts 복원)
//
// 원본: views/default/keyboard.js#wireKeyboard — 사용자 키 입력 → 액션 디스패치.
//   ESC 우선순위 정책, /·⌘F·?·1-7 단축키 정의는 모두 여기 한 곳에 있다(판단 로직 단일 소유).
//
// 레거시 대비 결선 변경(스토어 controlled 전환):
//   - 필터 트리거: 레거시는 필터바 버튼 DOM .click() — React 에선 FilterBar 가 controlled 라
//     app-store action(setFeedFilter/setDetailFilter)을 직접 호출한다(같은 onChange 경로).
//   - 검색 클리어: SearchBox 도 controlled — setSearchQuery('') (input 이벤트 디스패치 불요).
//   - 검색 포커스: 레거시는 getElementById('feedSearchContainer').querySelector('.feed-search-input')
//     로 DOM 을 직접 잡아 focus() 했다(id 셀렉터 의존). 이를 store action 으로 전환 —
//     requestSearchFocus() 가 searchFocusSignal 을 증가시키면 input 을 소유한 SearchBox(feed)가
//     자기 ref 로 focus/select 한다. detail 뷰는 검색박스가 미결선 슬롯이라 신호를 안 보낸다(레거시 no-op 동치).
//   - 확장 패널(ESC): 레거시 expandRow.remove()/querySelector('[data-expand-for]').click() 는 DOM 우회였다.
//     expand-store.collapseTopExpanded() 로 전환 — 펼친 RequestRow 가 등록한 collapse 콜백을 호출해
//     자기 useState 를 닫는다(펼침 SSoT 는 그대로 RequestRow useState, DOM 클릭 시뮬레이션 제거).
//     닫을 행이 있었는지 boolean 으로 받아 ESC 우선순위 분기를 판단한다.
//
// 스토어 읽기는 핸들러 안 getState() — stale closure 없이 리스너 1회 등록 유지.

import { useEffect } from 'react';
import { useAppStore } from '../stores/app-store';
import { useExpandStore } from '../stores/expand-store';
import { FILTER_GROUPS } from '../components/FilterBar';
import { screenKeys } from '../lib/screen-keys';
import { isCommand } from './keys';

/**
 * 1–7 키 → 필터 키 매핑 SSoT — FilterBar 그룹 토폴로지(FILTER_GROUPS)를 평탄화.
 */
export const KEYBOARD_FILTER_KEYS: readonly string[] = FILTER_GROUPS.flatMap((g) =>
  g.items.map((i) => i.key),
);

/** 타이핑 대상 판정(레거시 isTypingTarget 1:1) — input/textarea/contentEditable 에선 문자 단축키 무시. */
function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
}

/** 누르면 제 할 일이 있는 요소 — Enter·Space 를 빼앗지 않는다. 목록의 줄은 단추지만 고르는 것이라 으뜸 단추로 넘긴다. */
function actsOnItsOwn(el: EventTarget | null): boolean {
  return el instanceof Element && !el.closest('[data-list-row]')
    && el.closest('button, a[href], summary, select, [role="button"], [role="tab"], [role="option"], [role="menuitem"]') !== null;
}

const isIn = (el: EventTarget | null, selector: string): boolean => el instanceof Element && el.closest(selector) !== null;

/** 확인 창이 떠 있으면 뒤의 화면은 키를 받지 않는다. */
const dialogOpen = (): boolean => document.querySelector('[aria-modal="true"]') !== null;

/**
 * 검색 포커스가 가능한 뷰인지 — 레거시 activeSearchInput 의 "표면 존재" 판정 1:1.
 *   레거시는 detail 뷰면 detailSearchContainer(미결선 슬롯)를 조회해 null → no-op, 그 외 feed 검색 input 을
 *   반환했다. detail 검색박스는 결선되지 않았으므로 feed(=non-detail)에서만 포커스 대상이 존재한다.
 */
function hasFocusableSearch(rightView: string, feedSearch: boolean): boolean {
  return feedSearch && rightView !== 'detail';
}

export interface KeyboardShortcutOpts {
  /** 도움말 모달 열림(controlled — AppShell 소유). */
  helpOpen: boolean;
  /** `?` 키 → 도움말 토글. */
  onToggleHelp: () => void;
  /** ESC(모달 열림 시) → 도움말 닫기. */
  onCloseHelp: () => void;
  /**
   * 「모든 세션」 표(검색·종류 필터)가 있는 화면인가 — 세션 화면에서만 true(5.2 4a-1). 홈에는 표가 없어
   * Esc·`/`·1-7 이 보이지 않는 검색어·필터를 바꾸지 않게 한다(홈에서 Esc 는 아무 일 없음). 기본 true.
   */
  feedSearch?: boolean;
  /** ⌘B — 옆 메뉴를 접고 편다. */
  onToggleSide?: () => void;
  /** ⌘K · ⌘F · `/` — 대화의 찾는 칸을 연다. 없으면 ⌘F 와 `/` 는 이 화면의 검색 칸으로 간다. */
  onFind?: () => void;
  /** Esc — 다른 화면에서 넘어온 대화면 그 화면으로 돌아가고 true. */
  onReturn?: () => boolean;
}

/**
 * 전역 키보드 단축키 wiring — AppShell 에서 1회 마운트.
 *   `?` 도움말 토글 / `/` 검색 포커스 / 1-7 필터 / ESC 우선순위 체인 / ⌘B 옆 메뉴 / ⌘K·⌘F 찾기 /
 *   ↑↓·Enter·Space·⌫ 는 보이는 화면이 적어 둔 일(lib/screen-keys).
 */
export function useKeyboardShortcuts({ helpOpen, onToggleHelp, onCloseHelp, feedSearch = true, onToggleSide, onFind, onReturn }: KeyboardShortcutOpts): void {
  useEffect(() => {
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return;

    function focusActiveSearch(): void {
      const s = useAppStore.getState();
      // 포커스 대상 검색박스가 존재하는 뷰에서만 신호를 보낸다(detail 미결선 슬롯 → no-op, 레거시 동치).
      if (!hasFocusableSearch(s.rightView, feedSearch)) return;
      s.requestSearchFocus();
    }

    // 1-7 → 활성 뷰의 필터 갱신(레거시 triggerFilterByIndex — 버튼 click 대신 controlled action).
    function triggerFilterByIndex(idx: number): void {
      const key = KEYBOARD_FILTER_KEYS[idx];
      if (!key || !feedSearch) return;
      const s = useAppStore.getState();
      if (s.rightView === 'detail') s.setDetailFilter(key);
      else s.setFeedFilter(key);
    }

    // ESC 우선순위(레거시 handleEscape 1:1): 모달 → 확장 패널 → 검색 클리어 → detail 닫기.
    function handleEscape(): boolean {
      if (helpOpen) {
        onCloseHelp();
        return true;
      }
      // 펼침 행이 있으면 하나 닫고 멈춤(레거시 querySelector('[data-expand-for]').click() 우회 대체).
      //   collapseTopExpanded 가 등록된 collapse 콜백(RequestRow setExpanded(false))을 호출하고
      //   닫을 행이 있었는지 boolean 으로 반환한다(레거시 expandRow 존재 분기 1:1).
      if (useExpandStore.getState().collapseTopExpanded()) return true;
      if (screenKeys()?.back?.()) return true;
      if (onReturn?.()) return true;
      const s = useAppStore.getState();
      // 검색어가 있으면 클리어만 수행 — 레거시는 "검색 input 존재(=feed 뷰) && input.value" 였다.
      //   store 전환: 포커스 가능한 검색박스가 있는 뷰(hasFocusableSearch)에서만 searchQuery 클리어 분기.
      //   detail 뷰는 input 미존재라 이 분기를 건너뛰고 곧장 detail 닫기로 간다(레거시 1:1).
      if (hasFocusableSearch(s.rightView, feedSearch) && s.searchQuery) {
        s.setSearchQuery('');
        return true;
      }
      if (s.rightView !== 'detail') return false;
      s.setRightView('default');
      // 세션 선택도 푼다(X7) — 남기면 왼쪽 세션 행의 선택 표시가 상세를 닫은 뒤에도 남았다.
      s.setSelectedSession(null);
      return true;
    }

    /** 보이는 화면의 목록 키(lib/screen-keys). 받았으면 true. */
    function handleScreenKey(e: KeyboardEvent): boolean {
      const keys = screenKeys();
      if (!keys || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || dialogOpen()) return false;
      const typing = isTypingTarget(e.target);
      const searching = typing && isIn(e.target, '[data-pane-search]');
      if (e.key === 'Enter' && searching) { (e.target as HTMLElement).blur(); return true; }
      if (e.key === 'Enter' && keys.primary) {
        // 보낼 말의 빈칸을 채우고 바로 누를 수 있게 그 칸에서는 받는다.
        if (typing ? !isIn(e.target, '[data-enter-primary]') : actsOnItsOwn(e.target)) return false;
        // 누르고 있는 동안 다음 일의 단추까지 눌리지 않게 한다.
        if (!e.repeat) keys.primary();
        return true;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && keys.move && (searching || !typing) && !isIn(e.target, 'select')) {
        // 마우스로 누른 메뉴에 초점이 남아 있으면, 줄을 고른 뒤의 Enter 가 메뉴를 다시 누른다.
        if (actsOnItsOwn(e.target)) (e.target as HTMLElement).blur();
        keys.move(e.key === 'ArrowDown' ? 1 : -1);
        return true;
      }
      if (typing) return false;
      if (e.key === ' ' && keys.more && !actsOnItsOwn(e.target)) { if (!e.repeat) keys.more(); return true; }
      if (e.key === 'Backspace' && keys.remove) { if (!e.repeat) keys.remove(); return true; }
      return false;
    }

    const onKey = (e: KeyboardEvent): void => {
      // 한글을 치는 중의 Enter·Esc 는 글자를 마치는 키다. Safari 는 마치는 키의 isComposing 을 false 로 준다.
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        if (!helpOpen && !dialogOpen() && isIn(e.target, '[data-enter-primary], [data-pane-search]')) {
          (e.target as HTMLElement).blur();
          e.preventDefault();
          return;
        }
        // 앱의 뒤로 가기가 보낸 Esc 는 닫은 것이 없으면 그대로 돌려준다. 그래야 지나온 화면으로 간다(desktop preload.cjs).
        if (handleEscape() || e.isTrusted) e.preventDefault();
        return;
      }
      const command = isCommand(e) ? e.key.toLowerCase() : null;
      const run = command === 'b' ? onToggleSide : command === 'k' ? onFind : command === 'f' ? onFind ?? focusActiveSearch : undefined;
      if (run && !dialogOpen()) {
        e.preventDefault();
        run();
        return;
      }
      if (handleScreenKey(e)) {
        e.preventDefault();
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !dialogOpen()) {
        e.preventDefault();
        (onFind ?? focusActiveSearch)();
        return;
      }
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        onToggleHelp();
        return;
      }
      if (/^[1-7]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        triggerFilterByIndex(parseInt(e.key, 10) - 1);
      }
    };

    doc.addEventListener('keydown', onKey);
    return () => doc.removeEventListener('keydown', onKey);
  }, [helpOpen, onToggleHelp, onCloseHelp, feedSearch, onToggleSide, onFind, onReturn]);
}
