/**
 * 데스크톱 메뉴 막대로 화면 열기 — 다시 불러오지 않고 화면 안에서 옮긴다.
 *
 * 단정: 받은 주소로 옮기고 떠 있던 요소는 그대로다. 이미 그 주소면 앵커를 떼었다 붙여 칸이 다시 열린다. 다리가 없으면 아무 일도 없다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DesktopRouteSync } from '../DesktopRouteSync';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
let open: ((route: string) => void) | null = null;
let seen: string[] = [];
const win = window as unknown as { electronAPI?: unknown };

function Where(): ReactElement {
  const l = useLocation();
  seen.push(l.pathname + l.search + l.hash);
  return <p>{l.pathname + l.hash}</p>;
}
const mount = (at: string): void => act(() => root.render(
  <MemoryRouter initialEntries={[at]}><DesktopRouteSync /><Where /></MemoryRouter>,
));
const press = async (route: string): Promise<void> => {
  await act(async () => { open!(route); await new Promise((r) => setTimeout(r, 5)); });
};

beforeEach(() => {
  seen = [];
  open = null;
  win.electronAPI = { navigation: { onOpen: (cb: (route: string) => void) => { open = cb; return () => { open = null; }; } } };
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); delete win.electronAPI; });

describe('DesktopRouteSync', () => {
  it('받은 주소로 옮기고, 떠 있던 요소는 떼지 않는다', async () => {
    mount('/docs');
    const el = box.querySelector('p');
    await press('/settings#hooks');
    expect(box.textContent).toBe('/settings#hooks');
    expect(box.querySelector('p')).toBe(el);
  });

  it('이미 그 앵커에 있으면 떼었다가 다시 붙인다', async () => {
    mount('/settings#hooks');
    await press('/settings#hooks');
    expect([...new Set(seen)]).toEqual(['/settings#hooks', '/settings']);
    expect(seen.at(-1)).toBe('/settings#hooks');
  });

  it('메뉴 막대가 보내는 한도 주소는 「오늘」의 한도 패널로 바로 간다', async () => {
    mount('/docs');
    await press('/usage#limits');
    expect([...new Set(seen)]).toEqual(['/docs', '/?panel=limit']);
  });

  it('화면이 내려가면 등록을 거두고, 다리가 없는 브라우저에서는 아무 일도 없다', () => {
    mount('/docs');
    expect(open).not.toBeNull();
    act(() => root.render(null));
    expect(open).toBeNull();
    delete win.electronAPI;
    mount('/docs');
    expect(box.textContent).toBe('/docs');
  });
});
