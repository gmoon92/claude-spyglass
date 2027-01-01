/**
 * keyboard-shortcuts.test.tsx — 전역 키보드 단축키 + 도움말 모달 복원 회귀 가드
 *
 * 원본: views/default/keyboard.js#wireKeyboard + main.js#renderKbdHelpModal.
 *   React 마이그레이션에서 누락(AppShell onHelp no-op)됐던 표면의 복원 검증.
 *
 * 전략:
 *  - 모달 마크업: renderToStaticMarkup(무 DOM) — 레거시 #kbdHelpBackdrop 셀렉터 계약 + 단축키 표(keys.ts).
 *  - 단축키 훅: createRoot + act 라이브 마운트(update-badge-i18n 선례) 후 document 에 실 keydown
 *    디스패치 — controlled action(setFeedFilter/setSearchQuery/setRightView) 결과를 app-store 로 단정.
 *
 * DOM 우회 제거(감사 보고서 권장안) 전환:
 *  - 검색 포커스(`/`·⌘F): 레거시 getElementById('feedSearchContainer').querySelector(...).focus() 우회
 *    제거 → app-store.requestSearchFocus() 호출(searchFocusSignal 증가)로 검증. DOM activeElement 검증 폐기.
 *  - ESC 확장 닫기: 레거시 querySelector('[data-expand-for]').click() 우회 제거 →
 *    expand-store.collapseTopExpanded() 가 등록된 collapse 콜백을 호출하는지로 검증. DOM .click() 검증 폐기.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { KeyboardHelpModal } from '../KeyboardHelpModal';
import { useKeyboardShortcuts, KEYBOARD_FILTER_KEYS } from '../use-keyboard-shortcuts';
import { useAppStore } from '../../stores/app-store';
import { useExpandStore } from '../../stores/expand-store';
import { isCommand, keyRows } from '../keys';
import { LANGS, msg } from '../../test-support/locales';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// KeyboardHelpModal 은 react-i18next useTranslation 직접 구독 → vitest.setup 기본 passthrough t(키 그대로).

describe('KeyboardHelpModal — 레거시 renderKbdHelpModal 마크업 동치', () => {
  it('open=true 면 창과, 설정과 같은 단축키 표를 그린다', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal open onClose={() => {}} />);
    expect(html).toContain('id="kbdHelpBackdrop"');
    expect(html).toContain('kbd-help-backdrop visible');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('id="kbdHelpClose"');
    const keys = [...html.matchAll(/class="kbd-key">([^<]+)<\/span><span class="kbd-help-desc">([^<]+)</g)].map(([, key, name]) => ({ key, name }));
    expect(keys).toEqual(keyRows());
  });

  it('open=false 면 아무것도 렌더하지 않는다(레거시 .visible 제거 동치)', () => {
    const html = renderToStaticMarkup(<KeyboardHelpModal open={false} onClose={() => {}} />);
    expect(html).toBe('');
  });

  it('KEYBOARD_FILTER_KEYS 순서는 레거시 1-7 매핑(filter-bar 토폴로지)과 일치한다', () => {
    expect([...KEYBOARD_FILTER_KEYS]).toEqual([
      'all', 'prompt', 'system', 'tool_call', 'agent', 'skill', 'mcp',
    ]);
  });
});

describe('단축키 표와 명령 키', () => {
  const on = (platform: string): void => { vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform as typeof navigator.platform); };
  afterEach(() => { vi.restoreAllMocks(); });

  it('맥에서는 ⌘ 만 받고 Ctrl 은 입력칸에 둔다. 다른 곳에서는 Ctrl 을 받는다', () => {
    const [ctrl, meta] = [{ ctrlKey: true, metaKey: false }, { ctrlKey: false, metaKey: true }];
    on('MacIntel');
    expect([isCommand(ctrl), isCommand(meta)]).toEqual([false, true]);
    expect(keyRows().map((r) => r.key)).toContain('⌘B');
    on('Win32');
    expect(isCommand(ctrl)).toBe(true);
    expect(keyRows().map((r) => r.key)).toContain('Ctrl+B');
  });
  it.each(LANGS)('%s — 표의 이름이 모두 있다', (lang) => {
    for (const { name } of keyRows()) expect(msg(lang, name), name).toBeTruthy();
  });
});

/** 훅 단독 마운트 하네스 — AppShell 결선(helpOpen 로컬 상태 + 토글/닫기 콜백)의 최소 동치. */
function Harness({
  helpOpen,
  onToggleHelp,
  onCloseHelp,
  feedSearch,
  onFind,
}: {
  helpOpen: boolean;
  feedSearch?: boolean;
  onFind?: () => void;
  onToggleHelp: () => void;
  onCloseHelp: () => void;
}): null {
  useKeyboardShortcuts({ helpOpen, onToggleHelp, onCloseHelp, feedSearch, onFind });
  return null;
}

function pressKey(init: KeyboardEventInit & { key: string }): void {
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  });
}

describe('useKeyboardShortcuts — 레거시 wireKeyboard 동작 동치', () => {
  let container: HTMLDivElement;
  let root: Root;
  const calls: string[] = [];

  function mount(helpOpen = false, screen: { feedSearch?: boolean; onFind?: () => void } = {}): void {
    act(() => {
      root.render(
        <Harness
          helpOpen={helpOpen}
          {...screen}
          onToggleHelp={() => calls.push('toggle')}
          onCloseHelp={() => calls.push('close')}
        />,
      );
    });
  }

  beforeEach(() => {
    calls.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    // app-store 기본값 복원 — 케이스 간 누출 차단(searchFocusSignal 포함).
    useAppStore.setState({ rightView: 'default', feedFilter: 'all', detailFilter: 'all', searchQuery: '', searchFocusSignal: 0 });
    // expand-store 레지스트리 초기화 — 케이스 간 등록 콜백 누출 차단.
    useExpandStore.setState({ collapsers: new Map() });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('`?` 키 → 도움말 토글(footer 버튼과 동일 경로)', () => {
    mount();
    pressKey({ key: '?', shiftKey: true });
    expect(calls).toEqual(['toggle']);
  });

  it('1-7 키 → feedFilter 갱신(default 뷰) — 매핑 SSoT 순서', () => {
    mount();
    pressKey({ key: '4' });
    expect(useAppStore.getState().feedFilter).toBe('tool_call');
    pressKey({ key: '7' });
    expect(useAppStore.getState().feedFilter).toBe('mcp');
  });

  it('detail 뷰의 1-7 키는 detailFilter 를 갱신한다(feedFilter 불변)', () => {
    mount();
    useAppStore.setState({ rightView: 'detail' });
    pressKey({ key: '2' });
    expect(useAppStore.getState().detailFilter).toBe('prompt');
    expect(useAppStore.getState().feedFilter).toBe('all');
  });

  it('타이핑 중(input target)에는 /·?·1-7 단축키를 무시한다(레거시 isTypingTarget)', () => {
    mount();
    const input = document.createElement('input');
    document.body.appendChild(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true, cancelable: true }));
    });
    expect(useAppStore.getState().feedFilter).toBe('all');
    expect(calls).toEqual([]);
    input.remove();
  });

  it('`/` 키 → 검색 포커스 요청(requestSearchFocus → searchFocusSignal 증가)', () => {
    mount();
    const before = useAppStore.getState().searchFocusSignal;
    pressKey({ key: '/' });
    // DOM getElementById 우회 폐기 — store 신호 증가로 SearchBox(구독자)가 focus 하도록 위임.
    expect(useAppStore.getState().searchFocusSignal).toBe(before + 1);
  });

  it('찾는 칸을 여는 화면에서 `/` 는 그 칸을 연다', () => {
    const onFind = vi.fn();
    mount(false, { onFind });
    pressKey({ key: '/' });
    expect(onFind).toHaveBeenCalledTimes(1);
  });

  it('⌘F 키 → 검색 포커스 요청(타이핑 타깃과 무관, 동일 신호 경로)', () => {
    mount();
    const before = useAppStore.getState().searchFocusSignal;
    pressKey({ key: 'f', metaKey: true });
    expect(useAppStore.getState().searchFocusSignal).toBe(before + 1);
  });

  it('detail 뷰에서 `/`·⌘F 는 포커스 신호를 보내지 않는다(검색박스 미결선 슬롯 → no-op)', () => {
    mount();
    useAppStore.setState({ rightView: 'detail' });
    const before = useAppStore.getState().searchFocusSignal;
    pressKey({ key: '/' });
    pressKey({ key: 'f', metaKey: true });
    expect(useAppStore.getState().searchFocusSignal).toBe(before);
  });

  it('검색 칸이 없는 화면에서 Esc·1-7 은 세션 화면의 검색어와 거르기를 바꾸지 않는다', () => {
    mount(false, { feedSearch: false });
    useAppStore.setState({ searchQuery: 'abc' });
    pressKey({ key: '4' });
    pressKey({ key: 'Escape' });
    expect(useAppStore.getState().feedFilter).toBe('all');
    expect(useAppStore.getState().detailFilter).toBe('all');
    expect(useAppStore.getState().searchQuery).toBe('abc');
  });

  it('검색 칸이 없는 화면(홈·설정·주간)에서 `/`·⌘F 는 아무 일도 하지 않는다', () => {
    mount(false, { feedSearch: false });
    pressKey({ key: '/' });
    pressKey({ key: 'f', metaKey: true });
    expect(useAppStore.getState().searchFocusSignal).toBe(0);
  });

  it('ESC 우선순위 1 — 도움말 모달 열림 시 닫기만 수행(detail 유지)', () => {
    mount(true);
    useAppStore.setState({ rightView: 'detail' });
    pressKey({ key: 'Escape' });
    expect(calls).toEqual(['close']);
    expect(useAppStore.getState().rightView).toBe('detail');
  });

  it('ESC 우선순위 2 — 펼친 행 있으면 collapse 콜백 호출만 수행(detail 유지)', () => {
    mount(); // helpOpen=false
    useAppStore.setState({ rightView: 'detail' });
    let collapsed = 0;
    // 펼친 RequestRow 가 등록하는 것과 동일하게 collapse 콜백 등록(DOM .click() 우회 폐기).
    useExpandStore.getState().register('req-1', () => { collapsed++; });
    pressKey({ key: 'Escape' });
    expect(collapsed).toBe(1);
    // 확장 닫기에서 멈춤 — detail 유지, searchQuery 미변경(우선순위 2 가 3·4 를 가린다).
    expect(useAppStore.getState().rightView).toBe('detail');
  });

  it('ESC 우선순위 2 — 다중 펼침 시 가장 최근 등록(LIFO) 행만 닫는다', () => {
    mount();
    const hits: string[] = [];
    useExpandStore.getState().register('req-1', () => hits.push('req-1'));
    useExpandStore.getState().register('req-2', () => hits.push('req-2'));
    pressKey({ key: 'Escape' });
    expect(hits).toEqual(['req-2']);
  });

  it('ESC 우선순위 3 — 검색어 있으면 클리어만 수행(detail 유지)', () => {
    mount();
    useAppStore.setState({ searchQuery: 'abc' });
    pressKey({ key: 'Escape' });
    expect(useAppStore.getState().searchQuery).toBe('');
    expect(useAppStore.getState().rightView).toBe('default');
  });

  // X7(디자인 워커): Esc 로 세션 상세에서 돌아와도 왼쪽 세션 행의 선택 표시가 남았다(selectedSession 유지).
  it('ESC 로 상세에서 돌아오면 세션 선택도 풀린다(왼쪽 행 선택 표시 제거)', () => {
    mount();
    useAppStore.setState({ rightView: 'detail', selectedSession: 'sess-1' });
    pressKey({ key: 'Escape' });
    expect(useAppStore.getState().rightView).toBe('default');
    expect(useAppStore.getState().selectedSession).toBeNull();
  });

  it('스크립트가 보낸 Esc 는 닫은 것이 있을 때만 막는다 — 앱의 뒤로 가기가 이것으로 지나온 화면에 갈지 정한다', () => {
    mount();
    const press = (): boolean => {
      const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => { document.dispatchEvent(key); });
      return key.defaultPrevented;
    };
    useAppStore.setState({ rightView: 'detail' });
    expect(press()).toBe(true);
    expect(press()).toBe(false);
  });

  it('ESC 우선순위 4 — detail 뷰면 default 로 복귀(레거시 onCloseDetail)', () => {
    mount();
    useAppStore.setState({ rightView: 'detail' });
    pressKey({ key: 'Escape' });
    expect(useAppStore.getState().rightView).toBe('default');
  });
});
