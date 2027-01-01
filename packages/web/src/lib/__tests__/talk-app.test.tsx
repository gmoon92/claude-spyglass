/** useTalkApp — 물음 하나에 한 번만 찾고, 못 열면 이름을 거둔다. 앱 다리는 가짜다. */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useTalkApp } from '../talk-app';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Ask = Parameters<typeof useTalkApp>[0];
const win = window as unknown as { electronAPI?: unknown };
const find = vi.fn(async (talk: { id: string }): Promise<string | null> => (talk.id === 's' ? 'Terminal' : null));
const open = vi.fn(async (): Promise<boolean> => true);
let box: HTMLDivElement;
let root: Root;

function Button({ ask }: { ask: Ask }): ReactElement {
  const app = useTalkApp(ask);
  return <button type="button" onClick={app.open}>{app.name ?? '모름'}</button>;
}
const draw = (ask: Ask): Promise<void> => act(async () => root.render(<Button ask={ask} />));

beforeEach(() => {
  win.electronAPI = { talkApp: { find, open } };
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); delete win.electronAPI; vi.clearAllMocks(); });

test('찾기 전에는 모름, 찾으면 이름. 같은 물음이면 다시 찾지 않고 다음 물음이면 찾는다', async () => {
  const ask = { key: 'question:a', at: 1, sessionId: 's', folder: 'shop' };
  act(() => root.render(<Button ask={ask} />));
  expect(box.textContent).toBe('모름');
  await draw(ask);
  expect(box.textContent).toBe('Terminal');
  await draw(null);
  expect(box.textContent).toBe('모름');
  await draw(ask);
  expect(box.textContent).toBe('Terminal');
  expect(find).toHaveBeenCalledTimes(1);
  await draw({ ...ask, at: 2 });
  expect(box.textContent).toBe('Terminal');
  expect(find).toHaveBeenCalledTimes(2);
});

test('앱을 못 열면 이름을 거둔다', async () => {
  open.mockResolvedValueOnce(false);
  await draw({ key: 'question:b', at: 1, sessionId: 's', folder: 'shop' });
  await act(async () => box.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(open).toHaveBeenCalledWith({ id: 's', folder: 'shop' });
  expect(box.textContent).toBe('모름');
});

test('앱 밖이면 찾지 않는다', async () => {
  delete win.electronAPI;
  await draw({ key: 'question:d', at: 1, sessionId: 's', folder: 'shop' });
  expect(box.textContent).toBe('모름');
  expect(find).not.toHaveBeenCalled();
});
