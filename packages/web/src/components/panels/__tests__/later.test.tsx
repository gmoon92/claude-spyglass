/** later.test.tsx — 켤 때 불러오는 패널. 서버가 멈춰 못 받은 것은 app/__tests__/missed-code.test.tsx 가 본다 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { later } from '../later';

const Body = () => <b>속</b>;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it('한 번 받은 것은 다시 켜도 바로 그리고 또 불러오지 않는다', async () => {
  const load = vi.fn().mockResolvedValue(Body);
  const Panel = later(load);
  await act(async () => root.render(<Panel />));
  await act(async () => root.render(null));
  act(() => root.render(<Panel />));
  expect(host.textContent).toBe('속');
  expect(load).toHaveBeenCalledTimes(1);
});
