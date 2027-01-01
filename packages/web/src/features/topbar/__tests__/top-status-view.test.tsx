/**
 * top-status-view.test.tsx — 상단 줄 전체 상태·조건 칸·"외 n건" 화면(주 화면 v4 T-1)
 *
 * 단정:
 *  - 조건 칸은 보일 수만큼(넓은 창 2, 1280 아래 1), 나머지는 "외 n건" — 숨긴 칸도 숫자에 든다.
 *  - "외 n건" 을 누르면 전체 목록, 항목을 누르면 그 경로로 가고 목록이 닫힌다.
 *  - 목록은 바깥을 누르거나 Esc 로 닫힌다. Esc 는 다른 Esc 동작(document 에 단 상세 닫기 등)으로 새지 않는다.
 *  - 전체 상태: 점 색(tone) + 굵은 이름 + 회색 보조(있을 때만).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { ensureDom } from '../../../test-support/ensure-dom';
import { TopStatusView } from '../TopStatus';
import type { Condition, TopStatusView as View } from '../top-status';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cond = (id: string, tone: 'danger' | 'warning' = 'warning'): Condition => ({ id, tone, label: `L-${id}`, todo: '', tip: `T-${id}`, path: `/settings#${id}` });
const view = (chips: Condition[], all = chips): View => ({ overall: { tone: 'warning', label: 'OVERALL', sub: 'SUB' }, chips, all });

describe('TopStatusView — 마크업', () => {
  it('전체 상태: 점·이름·보조, 보조가 없으면 small 없음', () => {
    const html = renderToStaticMarkup(<TopStatusView view={view([])} onGo={() => {}} />);
    expect(html).toContain('class="overall warning"');
    expect(html).toContain('class="signal signal--warning"');
    expect(html).toMatch(/<b>OVERALL<\/b><small>SUB<\/small>/);
    const none = renderToStaticMarkup(<TopStatusView view={{ overall: { tone: 'good', label: 'OK', sub: null }, chips: [], all: [] }} onGo={() => {}} />);
    expect(none).not.toContain('<small>');
    expect(none).not.toContain('data-cond-more');
  });

  it('넓은 창 2칸 + 외 n건, 좁은 창 1칸 + 숨긴 칸까지 센 외 n건', () => {
    const v = view([cond('a', 'danger'), cond('b'), cond('c')]);
    const wide = renderToStaticMarkup(<TopStatusView view={v} maxChips={2} onGo={() => {}} />);
    expect(wide.match(/data-cond="/g)).toHaveLength(2);
    expect(wide).toContain('ui:top.more');
    expect(wide).toContain('data-count="1"');
    const narrow = renderToStaticMarkup(<TopStatusView view={v} maxChips={1} onGo={() => {}} />);
    expect(narrow.match(/data-cond="/g)).toHaveLength(1);
    expect(narrow).toContain('data-count="2"');
  });
});

describe('TopStatusView — 목록 열고 닫기', () => {
  let container: HTMLElement;
  let root: Root;
  const goes: string[] = [];
  beforeEach(() => {
    goes.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<TopStatusView view={view([cond('a', 'danger'), cond('b'), cond('c')], [cond('x', 'danger'), cond('a', 'danger'), cond('b'), cond('c')])} maxChips={1} onGo={(p) => goes.push(p)} />));
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
  const more = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>('[data-cond-more]')!;
  const pop = (): Element | null => container.querySelector('.issues-pop');

  it('외 n건 → 전체 목록(전체 상태로 올라간 첫 이유 포함), 항목 누르면 이동하고 닫힘', () => {
    act(() => more().click());
    expect(more().getAttribute('aria-expanded')).toBe('true');
    expect(pop()!.querySelectorAll('[data-cond]')).toHaveLength(4);
    act(() => pop()!.querySelector<HTMLElement>('[data-cond="b"]')!.click());
    expect(goes).toEqual(['/settings#b']);
    expect(pop()).toBeNull();
  });

  it('바깥을 누르면 닫힌다', () => {
    act(() => more().click());
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(pop()).toBeNull();
  });

  it('Esc 는 목록만 닫고 document 의 다른 Esc 처리로 새지 않는다', () => {
    let leaked = 0;
    const other = (e: KeyboardEvent): void => { if (e.key === 'Escape') leaked += 1; };
    document.addEventListener('keydown', other);
    act(() => more().click());
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(pop()).toBeNull();
    expect(leaked).toBe(0);
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(leaked).toBe(1);
    document.removeEventListener('keydown', other);
  });

  it('칸을 누르면 그 경로로', () => {
    act(() => container.querySelector<HTMLElement>('.conditions [data-cond="a"]')!.click());
    expect(goes).toEqual(['/settings#a']);
  });
});

describe('전체 상태의 이유는 누를 수 있다(디자이너 4 대조 1 — 문제가 하나면 조건 칸이 비어 갈 곳이 없었다)', () => {
  it('subPath 가 있으면 이유가 단추, 누르면 그 경로', () => {
    const goes: string[] = [];
    const c = document.createElement('div');
    document.body.appendChild(c);
    const r = createRoot(c);
    act(() => r.render(<TopStatusView view={{ overall: { tone: 'danger', label: 'BAD', sub: 'REASON', subPath: '/settings#hooks' }, chips: [], all: [] }} onGo={(p) => goes.push(p)} />));
    const btn = c.querySelector<HTMLButtonElement>('button[data-overall-reason]')!;
    expect(btn.textContent).toBe('REASON');
    act(() => btn.click());
    expect(goes).toEqual(['/settings#hooks']);
    act(() => r.unmount());
    c.remove();
  });
});

describe('확인 중 모양(#3) — 빈 회색 점 대신 작은 진행 표시 + 글자', () => {
  it('busy 면 점 대신 진행 표시', () => {
    const html = renderToStaticMarkup(<TopStatusView view={{ overall: { tone: 'neutral', label: 'CHECKING', sub: null, busy: true }, chips: [], all: [] }} onGo={() => {}} />);
    expect(html).toContain('class="icon top-spin"');
    expect(html).not.toContain('signal--neutral');
    expect(html).toContain('<b>CHECKING</b>');
  });
});

