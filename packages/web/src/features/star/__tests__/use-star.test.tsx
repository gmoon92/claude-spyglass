/** 별 카드 — 이 창에서 언제 묻고, 언제 비켜 서고, 누르면 무엇이 열리나. 시각은 가짜이고 저장소는 진짜로 열지 않는다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { REPO_URL } from '@spyglass/types/release-notes';
import { firstStood, forgetFirstStand } from '../../../lib/first-stand';
import { ASK_MS, SETTLE_MS, useStar, type Star } from '../use-star';
import { isBadTime, starNotice, type Around } from '../star-notice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let roots: Root[] = [];
let did: string[] = [];
let due = true;
let turn: number | null = 1;
const opened = vi.fn();
const focus = vi.spyOn(document, 'hasFocus');

beforeEach(() => {
  did = []; due = true; turn = 1;
  firstStood();
  vi.useFakeTimers({ now: new Date('2030-03-01T12:00:00') });
  focus.mockReturnValue(true);
  vi.stubGlobal('open', opened.mockReset());
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/api/notice/star');
    const what = (JSON.parse(String(init.body)) as { did: string }).did;
    did.push(what);
    return new Response(JSON.stringify({ success: true, data: what === 'open' ? { due } : what === 'show' ? { turn } : {} }));
  }));
});
afterEach(() => { act(() => roots.forEach((r) => r.unmount())); roots = []; vi.useRealTimers(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

interface Place { here: boolean; busy: boolean }
async function start(props: Place = { here: true, busy: false }): Promise<{ result: { current: Star }; rerender: (p: Place) => void }> {
  const result = {} as { current: Star };
  const Probe = (p: Place): null => { result.current = useStar(p); return null; };
  const root = createRoot(document.createElement('div'));
  roots.push(root);
  const rerender = (p: Place): void => act(() => root.render(<Probe {...p} />));
  rerender(props);
  await pass(0);
  return { result, rerender };
}
/** 첫 물음의 답이 그려진 다음에 나머지를 보낸다. 한 번에 보내면 답이 시각이 다 지난 뒤에 그려진다. */
const pass = async (ms: number): Promise<void> => {
  const first = Math.min(ms, ASK_MS);
  for (const part of [first, ms - first]) await act(async () => { await vi.advanceTimersByTimeAsync(part); });
};

describe('띄울 때', () => {
  it('첫 화면이 선 뒤에 처음 묻는다. 3분은 그래도 연 때부터 센다', async () => {
    forgetFirstStand();
    const { result } = await start();
    await pass(8_000);
    expect(did).toEqual([]);
    firstStood();
    await pass(ASK_MS - 1);
    expect(did).toEqual([]);
    await pass(1);
    expect(did).toEqual(['open']);
    await pass(SETTLE_MS - 8_000 - ASK_MS - 1);
    expect(result.current.turn).toBeNull();
    await pass(1);
    expect([did, result.current.turn]).toEqual([['open', 'show'], 1]);
  });

  it('오늘 연 지 3분이 지나야 묻고 띄운다', async () => {
    const { result } = await start();
    await pass(SETTLE_MS - 1);
    expect([did, result.current.turn]).toEqual([['open'], null]);
    await pass(1);
    expect([did, result.current.turn]).toEqual([['open', 'show'], 1]);
  });

  it('부탁할 날이 아니거나, 다른 화면이거나, 급한 안내가 있으면 묻지 않는다', async () => {
    due = false;
    await start();
    await pass(SETTLE_MS * 2);
    due = true;
    await start({ here: false, busy: false });
    await start({ here: true, busy: true });
    await pass(SETTLE_MS * 2);
    expect(did).toEqual(['open', 'open', 'open']);
  });

  it('창이 뒤에 있으면 앞에 온 뒤에 묻는다', async () => {
    await start();
    await pass(SETTLE_MS - 1);
    focus.mockReturnValue(false);
    await pass(SETTLE_MS);
    expect(did).toEqual(['open']);
    focus.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event('focus')); await vi.advanceTimersByTimeAsync(0); });
    expect(did).toEqual(['open', 'show']);
  });

  it('다른 창이 열려 있으면 묻지 않는다', async () => {
    document.body.innerHTML = '<div role="dialog"></div>';
    await start();
    await pass(SETTLE_MS * 2);
    expect(did).toEqual(['open']);
  });

  it('다른 곳에서 먼저 띄웠으면 여기서는 띄우지 않는다', async () => {
    turn = null;
    const { result } = await start();
    await pass(SETTLE_MS * 3);
    expect([did, result.current.turn]).toEqual([['open', 'show'], null]);
  });
});

describe('뜬 뒤', () => {
  it('급한 것이 생기면 비켜 섰다가 돌아온다. 다시 세지 않는다', async () => {
    const { result, rerender } = await start();
    await pass(SETTLE_MS);
    rerender({ here: true, busy: true });
    expect(result.current.turn).toBeNull();
    await pass(SETTLE_MS);
    rerender({ here: false, busy: false });
    expect([did, result.current.turn]).toEqual([['open', 'show'], 1]);
  });

  it('[별 주기]는 저장소만 열고 끝난다. 주소에 덧붙이지 않는다', async () => {
    const { result } = await start();
    await pass(SETTLE_MS);
    act(() => result.current.onStar());
    await pass(0);
    expect(opened.mock.calls).toEqual([[REPO_URL, '_blank', 'noopener']]);
    expect([did.at(-1), result.current.turn]).toEqual(['star', null]);
  });

  it('[나중에]는 카드를 치우고 아무것도 열지 않는다', async () => {
    const { result } = await start();
    await pass(SETTLE_MS);
    act(() => result.current.onLater());
    await pass(SETTLE_MS);
    expect([did, result.current.turn, opened.mock.calls.length]).toEqual([['open', 'show', 'later'], null, 0]);
  });
});

it('더 급한 것이 하나라도 있으면 부탁할 때가 아니다', () => {
  const calm: Around = { update: false, todo: 0, blank: false, used: [85, 0], wrong: false, masked: false, away: false };
  expect(isBadTime(calm)).toBe(false);
  const urgent: Partial<Around>[] = [{ update: true }, { todo: 1 }, { todo: null }, { blank: true }, { used: [0, 86] }, { wrong: true }, { masked: true }, { away: true }];
  for (const one of urgent) expect([one, isBadTime({ ...calm, ...one })]).toEqual([one, true]);
});

it('첫 카드는 「나중에」, 두 번째 카드는 「다시 보지 않기」다', () => {
  const rest = (n: number | null) => starNotice({ turn: n, onStar: () => {}, onLater: () => {} }, (k) => k)?.rest?.map((r) => r.label);
  expect([rest(null), rest(1), rest(2)]).toEqual([undefined, ['ui:update.dialog.later'], ['ui:star.never']]);
});
