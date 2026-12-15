/**
 * home-date-menu-onscreen.test.tsx — 홈 기간 선택 목록이 화면 안, 트리거 아래에 열린다 (검증팀장 확인 버그, main·운영 5.1.2)
 *
 * 재현한 문제: 홈 「자세히」 머리 오른쪽 [보관 기간 전체(30일) ⌃] 를 누르면 화살표만 열림이고 목록이 안 보였다
 *   (실측 .ds-dropdown-menu x=2805, 창 1671). default-view.css 가 `#chartSection #dateFilter .ds-dropdown-menu` 를
 *   position:absolute 로 덮어써, use-floating-menu-position 이 넣는 화면(fixed) 기준 left 가 부모 기준으로 한 번 더 밀렸다.
 *   문서 건강의 같은 드롭다운은 덮어쓰기가 없어 정상.
 *
 * 단정:
 *  - CSS: 차트 칸 기간 메뉴를 absolute 로 바꾸는 덮어쓰기 규칙이 없다(공용 dropdown.css 의 fixed 그대로).
 *  - 화면: 홈에서 기간 트리거를 누르면 메뉴 inline left/top 이 트리거 오른쪽 끝·아래에 맞고 창 안이다.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HomeLayout } from '../HomeLayout';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();

const css = (f: string): string => readFileSync(join(__dirname, '../../../assets/css', f), 'utf8');

describe('기간 메뉴 CSS — 차트 칸이 fixed 위치를 덮어쓰지 않는다', () => {
  it('#chartSection·#dateFilter 안의 .ds-dropdown-menu 를 absolute 로 두는 규칙이 없다', () => {
    const text = css('default-view.css');
    const rules = [...text.matchAll(/([^{}]*\.ds-dropdown-menu[^{}]*)\{([^}]*)\}/g)]
      .filter(([, sel]) => /#chartSection|#dateFilter/.test(sel));
    for (const [, sel, body] of rules) expect([sel.trim(), body]).not.toEqual([sel.trim(), expect.stringMatching(/position:\s*absolute/)]);
  });
  it('공용 메뉴는 fixed 다(dropdown.css)', () => {
    expect(css('design-system/primitives/dropdown.css')).toMatch(/\.ds-dropdown-menu\s*\{[^}]*position:\s*fixed/);
  });
});

const VW = 1671;
const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ success: true, data: [] }), { status: 200 })) as unknown as typeof fetch;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: VW });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

describe('홈 기간 메뉴 — 트리거 아래·창 안에 열린다', () => {
  it('트리거(창 오른쪽 끝)를 누르면 메뉴 오른쪽이 트리거 오른쪽에 맞고 창 안이다', async () => {
    await act(async () => { root.render(<MemoryRouter><HomeLayout /></MemoryRouter>); });
    const trigger = container.querySelector<HTMLElement>('#dateFilter .ds-dropdown-trigger')!;
    const menu = container.querySelector<HTMLElement>('#dateFilter .ds-dropdown-menu')!;
    // 트리거는 창 오른쪽 끝 근처(1440 화면의 「자세히」 머리 오른쪽), 메뉴 폭 220.
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ left: 1500, right: 1640, top: 300, bottom: 324, width: 140, height: 24, x: 1500, y: 300, toJSON: () => ({}) } as DOMRect);
    Object.defineProperty(menu, 'offsetWidth', { configurable: true, value: 220 });
    Object.defineProperty(menu, 'offsetHeight', { configurable: true, value: 200 });
    await act(async () => { trigger.click(); });
    expect(menu.hidden).toBe(false);
    const left = parseFloat(menu.style.left);
    const top = parseFloat(menu.style.top);
    expect(left).toBe(1640 - 220);
    expect(top).toBe(324 + 4);
    expect(left + 220).toBeLessThanOrEqual(VW);
  });
});
