/** 안내 카드의 자리 — 메뉴의 빈 곳, 모자라면 그림을 줄이고, 그래도 모자라면 단추 하나 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notice } from '../../../components/notice';
import { SideMenu, type SideMenuProps } from '../SideMenu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const later = vi.fn(), update = vi.fn();
const notice: Notice = {
  id: 'update', title: '새 버전이 있습니다', picture: { sky: 'sun' }, line: '1.0.0 → 1.1.0',
  link: { label: '바뀐 내용 보기', href: 'https://example.test/' }, act: { label: '지금 업데이트', onClick: update },
  rest: [{ label: '나중에', onClick: later }], onEsc: later, chip: { wide: '업데이트 있음', slim: '1.1.0' },
};
const HEIGHT = { full: 300, low: 280, bare: 224 } as const;

describe('안내 카드의 자리', () => {
  let box: HTMLElement;
  let root: Root;
  /** 메뉴에서 카드에 남은 높이. */
  let room = 999;
  const q = (s: string): HTMLElement | null => box.querySelector<HTMLElement>(s);
  const show = (more: Partial<SideMenuProps> = {}): void => act(() => root.render(
    <MemoryRouter><input id="typing" /><SideMenu page="today" todo={null} note={null} card={notice} hidden={false} slim={false} talks={false} onSelect={() => {}} onNote={() => {}} {...more} /></MemoryRouter>,
  ));
  beforeEach(() => {
    later.mockClear(); update.mockClear();
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => room);
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      const fit = this.querySelector<HTMLElement>('.notice-card')?.dataset.fit as keyof typeof HEIGHT | undefined;
      return fit ? HEIGHT[fit] : 0;
    });
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
  });
  afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); });

  it.each([[300, 'full'], [285, 'low'], [230, 'bare']] as const)('남은 높이가 %ipx 이면 %s 로 메뉴 안, 설정 위에 선다', (height, fit) => {
    room = height;
    show();
    const card = q('.win-side-end > .notice-card')!;
    expect(card.dataset.fit).toBe(fit);
    expect((card.nextElementSibling as HTMLElement).dataset.page).toBe('settings');
    expect(q('[data-notice-chip]')).toBeNull();
  });

  it('그래도 모자라면 단추 하나가 되고, 스스로 펴지지 않는다. 누르면 메뉴 옆에 펴지고 다시 누르면 닫힌다', () => {
    room = 100;
    show();
    const chip = q('[data-notice-chip]')!;
    expect(chip.textContent).toBe('업데이트 있음');
    expect(chip.getAttribute('aria-label')).toBe('새 버전이 있습니다');
    expect(q('.notice-card')).toBeNull();
    act(() => chip.click());
    expect(q('.win-side .notice-card')).toBeNull();
    expect(q('.notice-out .notice-card')!.dataset.fit).toBe('out');
    act(() => chip.click());
    expect(q('.notice-card')).toBeNull();
  });

  it('좁은 메뉴와 접어 둔 메뉴에서도 단추다. 사용자가 부른 것이면 바로 펴져 있다', () => {
    show({ slim: true });
    expect(q('[data-notice-chip]')!.textContent).toBe('1.1.0');
    show({ slim: true, card: { ...notice, asked: true } });
    expect(q('.notice-out[data-beside=slim] .notice-card')).not.toBeNull();
    show({ hidden: true });
    expect(q('.win-note-alone [data-notice-chip]')).not.toBeNull();
  });

  it('카드의 글이 바뀌면 다시 잰다', () => {
    room = 100;
    show();
    room = 999;
    show({ card: { ...notice, title: '업데이트 중' } });
    expect(q('.win-side .notice-card')!.dataset.fit).toBe('full');
  });

  it('떠도 글 쓰던 칸의 초점은 그대로다. Esc 는 카드 안에서만 「나중에」다', () => {
    show({ card: null });
    q('#typing')!.focus();
    show();
    expect(document.activeElement).toBe(q('#typing'));
    const esc = (at: Element): boolean => at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const beyond = vi.fn();
    document.addEventListener('keydown', beyond);
    act(() => { esc(q('#typing')!); });
    expect(later).not.toHaveBeenCalled();
    expect(beyond).toHaveBeenCalledTimes(1);
    act(() => { esc(q('.notice-card .kit-btn.main')!); });
    expect(later).toHaveBeenCalledOnce();
    expect(beyond).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', beyond);
  });

  it('카드가 떠 있는 동안 같은 말을 하는 업데이트의 한 줄은 쉰다. 다른 줄은 남는다', () => {
    show({ note: { kind: 'update', state: 'available' } });
    expect(q('[data-side-note]')).toBeNull();
    show({ note: { kind: 'settings', label: 'x', todo: 'y', path: '/' } });
    expect(q('[data-side-note=settings]')).not.toBeNull();
    show({ note: { kind: 'update', state: 'available' }, card: null });
    expect(q('[data-side-note=update]')!.textContent).toBe('ui:top.update.available');
    show({ card: { ...notice, id: 'star' }, note: { kind: 'update', state: 'available' } });
    expect(q('[data-side-note=update]')).not.toBeNull();
  });

  it('테마가 바뀌어도 그림은 늘 밤이다', () => {
    show();
    expect(q('.notice-view')!.dataset.mode).toBe('dark');
  });
});
