/**
 * missed-code.test.tsx — 서버가 멈춘 동안 못 받은 코드(W06 S13)
 *
 * 브라우저는 한 번 못 받은 import 를 기억해, 서버가 돌아와도 같은 주소는 계속 실패한다. 여기서도 그렇게 흉내 낸다.
 * 창을 새로 읽는 것은 모듈을 처음부터 다시 부르는 것으로 흉내 낸다(openWindow).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentType, ReactElement } from 'react';
import type { Root } from 'react-dom/client';

const server = { up: true };
let reload: ReturnType<typeof vi.fn>;
let host: HTMLDivElement;
let root: Root | null = null;

/** 브라우저의 import. 처음 결과가 그 창이 닫힐 때까지 간다. */
function browserImport<T>(come: T): () => Promise<T> {
  let first: Promise<T> | null = null;
  return () => (first ??= server.up ? Promise.resolve(come) : Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
}

async function openWindow() {
  root?.unmount();
  vi.resetModules();
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { buildAppSSECallbacks } = await import('../app-sse');
  const { later } = await import('../../components/panels/later');
  const { preloadable } = await import('../../components/preloadable');
  const { KeepScreens } = await import('../KeepScreens');
  const { MemoryRouter, useLocation } = await import('react-router-dom');
  const themes = await import('../../themes/theme-store');
  const { folders } = await import('../../themes/folders');
  const mine = createRoot(host);
  root = mine;
  const line = buildAppSSECallbacks({});
  line.onOpen!();
  const draw = (node: ReactElement): Promise<void> => act(async () => { mine.render(node); });
  const Body = (): ReactElement => <b>속</b>;
  return {
    themes,
    stop: () => act(async () => { server.up = false; line.onError!(); }),
    back: () => act(async () => { server.up = true; line.onOpen!(); }),
    hideAndShow: () => act(async () => { line.onRest!(); line.onOpen!(); }),
    hide: () => act(async () => { line.onRest!(); }),
    press: (button: string) => act(async () => { host.querySelector<HTMLButtonElement>(button)!.click(); }),
    openPanel: () => { const Panel = later(browserImport<ComponentType>(Body)); return draw(<Panel />); },
    openSettings: () => {
      const Settings = preloadable(browserImport<ComponentType>(Body));
      const screens = [['settings', <Settings />]] as const;
      const At = (): ReactElement => <KeepScreens screens={screens} current="settings" location={useLocation()} fallback={null} />;
      return draw(<MemoryRouter><At /></MemoryRouter>);
    },
    /** 속을 미리 받아 둔 뒤에 연다. 미리 받다 못 받은 것이 남아 「읽는 중」에 멈춰 있으면 안 된다. */
    openTrim: async () => {
      vi.doMock('../../features/docs/trim/TrimBody', () => { if (!server.up) throw new TypeError('Failed to fetch'); return { TrimBody: Body }; });
      const { TrimScreen, TrimBody } = await import('../../features/docs/trim/TrimScreen');
      await TrimBody.preload().catch(() => undefined);
      const screens = [['docs', <TrimScreen go={{} as never} />]] as const;
      const At = (): ReactElement => <KeepScreens screens={screens} current="docs" location={useLocation()} fallback={null} />;
      return draw(<MemoryRouter><At /></MemoryRouter>);
    },
    addTheme: (name: string) => {
      const get = browserImport(name);
      folders.pictures[`./${name}/pictures.js`] = () => get().then(() => { (window.SpyTheme ??= {})[name] = {} as never; });
      folders.tokens[`./${name}/tokens.css`] = browserImport(name);
    },
    openPicture: async () => { const { Picture } = await import('../../components/picture/Picture'); return draw(<Picture kind="day" data={null} label="하루" />); },
    chooseTheme: (name: string) => act(async () => { themes.chooseTheme(name); }),
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.up = true;
  localStorage.clear();
  reload = vi.fn();
  vi.stubGlobal('location', { ...window.location, href: 'http://localhost/', reload });
  vi.stubGlobal('fetch', vi.fn(() => (server.up ? Promise.resolve(new Response('{}')) : Promise.reject(new TypeError('Failed to fetch')))));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  root?.unmount();
  root = null;
  host.remove();
  delete window.SpyTheme;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each([
  ['패널', 'openPanel', '.load-failed-retry', 'ui:unread.head'],
  ['설정', 'openSettings', '.screen-broken button', 'ui:unread.head'],
  ['「다듬기」', 'openTrim', '.screen-broken button', 'ui:unread.head'],
] as const)('서버가 멈춘 동안 처음 연 %s', (_name, open, retry, say) => {
  it('서버가 돌아오면 창을 한 번 새로 읽고, 새 창에서는 그려진다', async () => {
    const before = await openWindow();
    await before.stop();
    await before[open]();
    expect(host.textContent).toContain(say);
    expect(reload).not.toHaveBeenCalled();
    await before.back();
    expect(reload).toHaveBeenCalledTimes(1);
    const after = await openWindow();
    await after[open]();
    expect(host.textContent).toBe('속');
  });

  it('[다시 시도]는 서버가 답할 때만 새로 읽는다', async () => {
    const page = await openWindow();
    await page.stop();
    await page[open]();
    await page.press(retry);
    expect([reload.mock.calls.length, host.textContent?.includes(say)]).toEqual([0, true]);
    server.up = true;
    await page.press(retry);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('새로 읽은 뒤에도 못 받으면 되풀이하지 않는다. 또 멈췄다 돌아오면 다시 한 번 읽는다', async () => {
    server.up = false;
    const page = await openWindow();
    await page[open]();
    await page.hideAndShow();
    await page.hideAndShow();
    expect([reload.mock.calls.length, host.textContent?.includes(say)]).toEqual([0, true]);
    await page.stop();
    await page.stop();
    await page.back();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('멈춘 것을 안 뒤에 창을 숨겼다 다시 봐도 돌아온 것으로 친다', async () => {
    const page = await openWindow();
    await page.stop();
    await page[open]();
    await page.hide();
    await page.back();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

it('못 받은 것이 없으면 서버가 돌아와도 새로 읽지 않는다. 치던 글이 사라진다', async () => {
  const page = await openWindow();
  await page.openPanel();
  await page.stop();
  await page.back();
  expect([reload.mock.calls.length, host.textContent]).toEqual([0, '속']);
});

describe('서버가 멈춘 동안 고른 테마', () => {
  const shown = (page: Awaited<ReturnType<typeof openWindow>>) => page.themes.useThemeStore.getState().shown?.name;
  const withThemes = async () => {
    const page = await openWindow();
    page.addTheme('first');
    await page.chooseTheme('first');
    return page;
  };

  it('서버가 돌아오면 새로 읽고, 고른 테마로 선다', async () => {
    const page = await withThemes();
    await page.stop();
    page.addTheme('second');
    await page.chooseTheme('second');
    expect([shown(page), reload.mock.calls.length]).toEqual(['first', 0]);
    await page.back();
    expect([reload.mock.calls.length, localStorage.getItem('spyglass:theme')]).toEqual([1, 'second']);
  });

  it('돌아온 뒤에 누른 것도 말없이 앞의 테마로 두지 않는다', async () => {
    const page = await withThemes();
    await page.stop();
    page.addTheme('second');
    await page.themes.readTheme('second').catch(() => undefined); // 설정의 작은 그림이 먼저 읽는다
    server.up = true;
    await page.chooseTheme('second');
    expect([reload.mock.calls.length, localStorage.getItem('spyglass:theme')]).toEqual([1, 'second']);
  });

  it('새로 읽은 창에서도 고른 테마를 못 받으면 빈 그림으로 두지 않고, 되풀이하지도 않는다', async () => {
    localStorage.setItem('spyglass:theme', 'second');
    const page = await openWindow();
    server.up = false;
    page.addTheme('second');
    await page.openPicture();
    await page.hideAndShow();
    expect([host.textContent?.includes('ui:unread.head'), reload.mock.calls.length]).toEqual([true, 0]);
    server.up = true;
    await page.press('.load-failed-retry');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('그림만 오고 색을 못 받았으면, 다시 불러 색 없이 세우지 않는다', async () => {
    const page = await withThemes();
    page.addTheme('second');
    const { folders } = await import('../../themes/folders');
    // Vite 는 한 번 부른 css 를 기억해 두 번째에는 못 받은 것도 받은 것으로 친다.
    let asked = 0;
    folders.tokens['./second/tokens.css'] = () => ((asked += 1) === 1 ? Promise.reject(new Error('Unable to preload CSS')) : Promise.resolve());
    await page.chooseTheme('second');
    await page.chooseTheme('second');
    expect(shown(page)).toBe('first');
  });
});
