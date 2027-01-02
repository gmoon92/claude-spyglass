/** 안내 카드 안의 초점은 카드가 바뀌거나 자리를 옮겨도 남는다 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { Notice } from '../../../components/notice';
import { SideMenu } from '../SideMenu';

let container: HTMLDivElement;
let root: Root;
const card = (): HTMLElement | null => container.querySelector('.notice-card');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('카드 안의 초점', () => {
  const noop = (): void => {};
  const notice = (more: Partial<Notice> = {}): Notice => ({
    id: 'update', title: '제목', act: { label: '명령 복사', onClick: noop }, rest: [{ label: '나중에', onClick: noop }], chip: { wide: '새 버전', slim: '5.9.1' }, asked: true, ...more,
  });
  const show = (card: Notice | null, slim: boolean): void => act(() => root.render(
    <MemoryRouter><SideMenu page="today" todo={null} note={null} card={card} hidden={false} slim={slim} talks={false} onSelect={noop} onNote={noop} /></MemoryRouter>));
  const at = (): string | undefined => document.activeElement?.textContent ?? undefined;

  it.each([['메뉴 안', false], ['메뉴 옆에 편 것', true]])('%s: 글이 바뀌어도 그 단추에 남고, 단추가 없어지면 카드에, 카드가 없어지면 메뉴에 선다', (_where, slim) => {
    show(notice(), slim);
    expect(document.activeElement).toBe(document.body);
    act(() => container.querySelector<HTMLButtonElement>('.notice-card .main')!.focus());
    show(notice({ note: '붙여 넣으면 됩니다', act: { label: '복사했습니다', onClick: noop } }), slim);
    expect(at()).toBe('복사했습니다');
    show(notice({ act: undefined, rest: undefined }), slim);
    expect(document.activeElement).toBe(card());
    show(null, slim);
    expect(document.activeElement?.getAttribute('aria-current')).toBe('page');
  });

  it('초점이 밖에 있으면 카드가 뜨고 사라져도 건드리지 않는다', () => {
    show(null, false);
    const other = document.body.appendChild(document.createElement('input'));
    other.focus();
    show(notice(), false);
    show(null, false);
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
