/**
 * help-tabs-arrow.test.tsx — 도움말 창 [용어]·[단축키] 탭의 화살표 키 (5.1 C9, 검증 판정 F09 경미 ①)
 *
 * 배경: 두 탭이 모두 tabIndex 0 이라 Tab 으로만 오갔고 화살표 키는 움직이지 않았다(WAI-ARIA tabs 패턴과 다름).
 * 지키는 것: 고른 탭만 Tab 순서에 있다(tabIndex 0, 나머지 -1). ←/→ 로 옆 탭을 고르고 초점도 옮긴다(끝에서 돌아감). Home/End 는 처음·끝.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { KeyboardHelpModal } from '../KeyboardHelpModal';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('도움말 탭 화살표 키', () => {
  let container: HTMLDivElement;
  let root: Root;
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    globalThis.fetch = realFetch;
  });

  const tab = (id: string) => container.querySelector<HTMLButtonElement>(`[data-help-tab="${id}"]`)!;
  const press = (el: HTMLElement, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

  it('고른 탭만 Tab 순서에 있고, ←/→·Home/End 로 탭과 초점이 함께 옮겨 간다', async () => {
    await act(async () => { root.render(<KeyboardHelpModal open onClose={() => {}} />); });
    expect(tab('glossary').tabIndex).toBe(0);
    expect(tab('keys').tabIndex).toBe(-1);

    act(() => tab('glossary').focus());
    press(tab('glossary'), 'ArrowRight');
    expect(tab('keys').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('keys'));
    expect(tab('keys').tabIndex).toBe(0);
    expect(tab('glossary').tabIndex).toBe(-1);

    press(tab('keys'), 'ArrowRight');
    expect(document.activeElement).toBe(tab('glossary'));
    press(tab('glossary'), 'ArrowLeft');
    expect(document.activeElement).toBe(tab('keys'));
    press(tab('keys'), 'Home');
    expect(tab('glossary').getAttribute('aria-selected')).toBe('true');
    press(tab('glossary'), 'End');
    expect(tab('keys').getAttribute('aria-selected')).toBe('true');
  });
});
