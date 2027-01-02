/** talk-rows-follow.test.tsx — 줄을 다시 세웠을 때 고른 줄을 따라가나. 값은 모두 지어냈다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Talk } from '@spyglass/types';
import { TALK_ROW, TalkRows } from '../TalkList';

const talk = (id: string): Talk => ({
  sessionId: id, at: 0, name: id, lastAsk: null, tellingAsk: null, project: 'shop', projectAliasNo: 1, aliasNo: 1, folder: null,
  state: 'answered', live: false, waiting: null, left: null, full: null, basis: null, answer: null, rest: null,
});
const ROWS = Array.from({ length: 15 }, (_, i) => talk(`n${i}`));
const HEIGHT = 5 * TALK_ROW;
const scroller = createRef<HTMLDivElement>();
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const show = (rows: readonly Talk[], stood: number): void => act(() => {
  root.render(<div ref={scroller} className="talks-scroll"><TalkRows rows={rows} top={undefined} selected="n9" stood={stood} onSelect={() => {}} /></div>);
});
const first = (id: string): Talk[] => [...ROWS].sort((a, b) => Number(b.sessionId === id) - Number(a.sessionId === id));

it('첫 그림부터 줄이 차 있어도 고른 대화가 보이고, 다시 세워 맨 위로 갔으면 따라 올라간다', () => {
  show(ROWS, 1);
  expect(scroller.current!.scrollTop).toBe(10 * TALK_ROW - HEIGHT);
  show(first('n9'), 2);
  expect(scroller.current!.scrollTop).toBe(0);
});

it('보는 동안 밀린 것으로는 움직이지 않고, 그새 사람이 움직였으면 다시 세워도 둔다', () => {
  show(ROWS, 1);
  show(first('n9'), 1);
  expect(scroller.current!.scrollTop).toBe(10 * TALK_ROW - HEIGHT);
  scroller.current!.scrollTop = 120;
  show(ROWS, 2);
  expect(scroller.current!.scrollTop).toBe(120);
});
