/**
 * first-load.test.tsx — 첫 화면에 싣지 않는 것과, 첫 화면이 선 뒤로 미루는 것
 *
 * 지은 뒤의 크기는 묶는 도구에 따라 달라지므로, main.tsx 에서 바로 이어지는 import 만 따라가 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterFirstStand, firstStood, forgetFirstStand, GIVE_UP_MS } from '../../lib/first-stand';

const SRC = join(__dirname, '../..');

/** 첫 묶음에 드는 파일. 모양만 빌리는 것(import type)과 따로 받는 것(import())은 따라가지 않는다. */
function firstLoad(): Set<string> {
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, from] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']+)'/gm)) {
      const at = join(dirname(file), from!);
      const found = [`${at}.ts`, `${at}.tsx`, join(at, 'index.ts'), join(at, 'index.tsx')].find((p) => existsSync(p));
      if (found) walk(found);
    }
  };
  walk(join(SRC, 'main.tsx'));
  return new Set([...seen].map((file) => relative(SRC, file)));
}

describe('첫 묶음', () => {
  const files = firstLoad();
  it('「다듬기」는 틀과 값만 들어 있고 속은 없다', () => {
    expect(files).toContain('features/docs/DocsScreen.tsx');
    expect([...files].filter((f) => f.startsWith('features/docs/trim/')).sort()).toEqual(['features/docs/trim/TrimScreen.tsx', 'features/docs/trim/use-trim.ts']);
  });
});

describe('첫 화면이 선 뒤', () => {
  beforeEach(() => { vi.useFakeTimers(); forgetFirstStand(); });
  afterEach(() => { vi.useRealTimers(); forgetFirstStand(); });

  it('선 때부터 센다. 아무리 늦어도 먼저 나가지 않고, 여러 번 서도 한 번만 부른다', () => {
    const run = vi.fn();
    afterFirstStand(3_000, run);
    vi.advanceTimersByTime(GIVE_UP_MS - 1);
    firstStood();
    vi.advanceTimersByTime(2_999);
    expect(run).not.toHaveBeenCalled();
    firstStood();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('「오늘」이 서지 않는 창에서도 끝내 부른다. 이미 섰으면 지금부터 센다', () => {
    const [first, then] = [vi.fn(), vi.fn()];
    afterFirstStand(3_000, first);
    vi.advanceTimersByTime(GIVE_UP_MS + 3_000);
    expect(first).toHaveBeenCalledTimes(1);
    firstStood();
    afterFirstStand(3_000, then);
    vi.advanceTimersByTime(3_000);
    expect([first.mock.calls.length, then.mock.calls.length]).toEqual([1, 1]);
  });

  it('그만두면 부르지 않는다', () => {
    const run = vi.fn();
    afterFirstStand(3_000, run)();
    firstStood();
    vi.advanceTimersByTime(60_000);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('「다듬기」의 속', () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    forgetFirstStand();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); forgetFirstStand(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('「오늘」이 서기 전에는 받지 않고, 선 뒤 손이 비면 받는다', async () => {
    const { LayoutPreload } = await import('../App');
    const { TrimBody } = await import('../../features/docs/trim/TrimScreen');
    const preload = vi.spyOn(TrimBody, 'preload').mockResolvedValue();
    let idle: (() => void) | null = null;
    vi.stubGlobal('requestIdleCallback', (run: () => void) => { idle = run; return 1; });
    act(() => root.render(<LayoutPreload />));
    vi.advanceTimersByTime(9_000);
    expect([preload.mock.calls.length, idle]).toEqual([0, null]);
    firstStood();
    vi.advanceTimersByTime(3_000);
    expect([preload.mock.calls.length, idle === null]).toEqual([0, false]);
    idle!();
    expect(preload).toHaveBeenCalledTimes(1);
  });
});
