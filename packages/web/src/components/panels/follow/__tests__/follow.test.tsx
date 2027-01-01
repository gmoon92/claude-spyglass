/** 따라가기 — 읽는 중이면 밀지 않고, 아니면 새 차례로 데려간다 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NowResponse } from '@spyglass/types';
import { useNowStore } from '../../../../features/now/now-store';
import { setPrivacyMask } from '../../../../lib/privacy-mask';
import { usePanelsStore } from '../../panels-store';
import { FollowPanel, followBlocked } from '../FollowPanel';
import { turnOnFollow, useFollow, type FollowInput } from '../use-follow';

let root: Root;
let box: HTMLElement;
let got: ReturnType<typeof useFollow>;
const show = vi.fn();
function Talk(props: Omit<FollowInput, 'show'>): null { got = useFollow({ ...props, show }); return null; }
const see = (turns: string[], over: Partial<FollowInput> = {}): void => act(() => root.render(<Talk talkId="a" reading={false} turns={turns} {...over} />));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  show.mockClear();
  usePanelsStore.setState({ on: { talk: [] }, delegated: false, unfolded: false, tight: false });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => { root.unmount(); setPrivacyMask(false); }); box.remove(); useNowStore.setState({ data: null }); });

it('켜 두면 새 차례로 데려가고, 처음 연 대화와 바꾼 대화에서는 데려가지 않는다', () => {
  turnOnFollow();
  see([]);
  see(['1', '2']);
  expect(show).not.toHaveBeenCalled();
  see(['1', '2', '3']);
  expect(show.mock.calls).toEqual([['3']]);
  see(['7', '8'], { talkId: 'b' });
  expect([show.mock.calls.length, got.fresh]).toEqual([1, 0]);
});

it('읽는 중이면 밀지 않고 몇 개 왔는지만 말한다. 다 읽고 돌아오면 데려간다', () => {
  turnOnFollow();
  see(['1', '2']);
  see(['1', '2', '3', '4'], { reading: true });
  expect([show.mock.calls.length, got.fresh]).toEqual([0, 2]);
  see(['1', '2', '3', '4']);
  expect([show.mock.calls, got.fresh]).toEqual([[['4']], 0]);
});

it('꺼 두면 데려가지 않고, 수를 누르면 마지막 차례로 간다', () => {
  see(['1', '2']);
  see(['1', '2', '3']);
  expect([show.mock.calls.length, got.fresh]).toEqual([0, 1]);
  act(() => got.latest());
  expect([show.mock.calls, got.fresh]).toEqual([[['3']], 0]);
});

it('대화 전체를 보이는 중이면 새 차례가 이미 화면에 있어 말하지 않는다. 위로 올려 읽는 동안에만 말하고, 돌아오면 사라진다', () => {
  see(['1', '2'], { whole: true });
  see(['1', '2', '3'], { whole: true });
  expect([show.mock.calls.length, got.fresh]).toEqual([0, 0]);
  see(['1', '2', '3'], { whole: true, reading: true });
  expect(got.fresh).toBe(0);
  see(['1', '2', '3', '4'], { whole: true, reading: true });
  expect(got.fresh).toBe(1);
  see(['1', '2', '3', '4'], { whole: true });
  expect([show.mock.calls.length, got.fresh]).toEqual([0, 0]);
});

it('작업 중인 대화가 아니면 켤 수 없고, 가리기를 켜면 다루는 파일이 보이지 않는다', () => {
  expect(followBlocked({ talkId: 'a' })).toBeNull();
  useNowStore.setState({ data: { asOf: 1, waiting: [], finished: { rows: [], more: 0, workers: 0 }, settling: [], running: [{ sessionId: 'a', doing: '그래프-모음.html' }] } as unknown as NowResponse });
  expect([followBlocked({ talkId: 'a' }), followBlocked({ talkId: 'b' })]).toEqual([null, 'ui:panels.follow-none']);
  act(() => root.render(<FollowPanel talkId="a" />));
  expect(box.textContent).toContain('그래프-모음.html');
  act(() => setPrivacyMask(true));
  expect(box.textContent).not.toContain('그래프-모음');
  act(() => root.render(<FollowPanel talkId="b" />));
  expect(box.textContent).toContain('ui:panels.follow-none');
});

it('지금을 읽지 못했으면 작업 중이 아니라고 하지 않고, 누르면 다시 읽는다', () => {
  const refresh = vi.fn();
  useNowStore.setState({ data: null, blank: 'down', refresh });
  act(() => root.render(<FollowPanel talkId="a" />));
  expect(box.textContent).toContain('ui:unread.head');
  expect(box.textContent).not.toContain('ui:panels.follow-none');
  act(() => box.querySelector<HTMLButtonElement>('.load-failed-retry')!.click());
  expect(refresh).toHaveBeenCalledTimes(1);
  useNowStore.setState({ blank: undefined, refresh: () => undefined });
});
