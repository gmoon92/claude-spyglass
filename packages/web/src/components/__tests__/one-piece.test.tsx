/** one-piece.test.tsx — 다른 대화로 옮기면 본문과 패널이 한 번에 바뀐다. 섞인 모습은 한 장도 없다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, useEffect, useLayoutEffect, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LATE_AFTER_MS } from '../../lib/use-late';
import { OnePiece, READ_WAIT_MS, TURN_START, useAwaited, usePhase, useTurn } from '../one-piece';

let root: Root;
let host: HTMLElement;
/** 온 답. 「부품:대화」마다 글이고, 오류면 null 이다. */
let answers: Map<string, string | null>;
let tell: Set<() => void>;
/** 화면에 선 모습을 그릴 때마다 적는다. */
let seen: string[];

const answer = (...given: [string, string | null][]) => act(async () => { given.forEach(([k, v]) => answers.set(k, v)); tell.forEach((t) => t()); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const visible = (): string => [...host.querySelectorAll<HTMLElement>('p')].filter((p) => p.dataset.phase !== 'coming').map((p) => p.textContent).join(' ');

function Reads({ part, of }: { part: string; of: string }): ReactElement {
  const phase = usePhase();
  const [, again] = useState(0);
  useEffect(() => { const t = (): void => again((n) => n + 1); tell.add(t); return () => { tell.delete(t); }; }, []);
  const value = answers.get(`${part}:${of}`);
  useAwaited(value === undefined, part === '본문');
  useLayoutEffect(() => { seen.push(visible()); });
  return <p data-phase={phase}>{part}-{of}-{value === undefined ? '자리' : value ?? '오류'}</p>;
}
function Screen({ of }: { of: string }): ReactElement {
  return <><OnePiece of={of}><Reads part="본문" of={of} /></OnePiece><aside><OnePiece of={of}><Reads part="패널" of={of} /></OnePiece></aside></>;
}
const open = (of: string) => act(async () => { root.render(<Screen of={of} />); });

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  useTurn.setState(TURN_START);
  [answers, tell, seen] = [new Map([['본문:a', '1'], ['패널:a', '1']]), new Set(), []];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await open('a');
  seen = [];
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

const A = '본문-a-1 패널-a-1';

it('둘 다 올 때까지 앞 대화를 통째로 두고, 마지막 답이 온 그때 한 번에 바꾼다', async () => {
  await open('b');
  expect(visible()).toBe(A);
  await answer(['본문:b', '2']);
  expect(visible(), '하나만 왔으면 아직이다').toBe(A);
  await answer(['패널:b', '2']);
  expect(visible()).toBe('본문-b-2 패널-b-2');
  expect(host.querySelectorAll('p')).toHaveLength(2);
});
it('이미 읽어 둔 대화면 기다리지 않는다', async () => {
  answers.set('본문:b', '2').set('패널:b', '2');
  await open('b');
  expect(visible()).toBe('본문-b-2 패널-b-2');
});
it('본문을 읽어 둔 대화면 패널을 0.1초까지만 기다린다. 늦은 패널은 자리만 잡는다', async () => {
  answers.set('본문:b', '2');
  await open('b');
  await pass(READ_WAIT_MS - 1);
  expect(visible()).toBe(A);
  await pass(1);
  expect(visible()).toBe('본문-b-2 패널-b-자리');
  await answer(['패널:b', '2']);
  expect(visible()).toBe('본문-b-2 패널-b-2');
});
it('읽어 둔 대화를 누르고 곧 처음 여는 대화를 누르면 처음 여는 대화의 기다림이다', async () => {
  answers.set('본문:b', '2');
  await open('b');
  await pass(50);
  await open('c');
  await pass(READ_WAIT_MS);
  expect(visible()).toBe(A);
  await pass(LATE_AFTER_MS);
  expect(visible()).toBe('본문-c-자리 패널-c-자리');
});
it('0.3초가 지나면 새 대화의 자리로 바꾼다. 앞 대화의 수는 남지 않는다', async () => {
  await open('b');
  await answer(['본문:b', '2']);
  await pass(LATE_AFTER_MS - 1);
  expect(visible()).toBe(A);
  await pass(1);
  expect([visible(), useTurn.getState().late]).toEqual(['본문-b-2 패널-b-자리', true]);
  await answer(['패널:b', '2']);
  expect([visible(), useTurn.getState().late]).toEqual(['본문-b-2 패널-b-2', false]);
});
it('셋을 잇달아 누르면 마지막 것만 서고, 늦게 온 앞의 답은 보이지 않는다', async () => {
  for (const of of ['b', 'c', 'd']) { await open(of); await pass(50); }
  await answer(['본문:b', '2'], ['패널:b', '2'], ['본문:c', '3'], ['패널:c', '3']);
  expect(visible()).toBe(A);
  await answer(['본문:d', '4'], ['패널:d', '4']);
  expect(visible()).toBe('본문-d-4 패널-d-4');
  expect(seen.join(' ')).not.toMatch(/-[bc]-/);
});
it('계속 눌러도 처음 누른 때부터 0.3초를 넘겨 붙들지 않는다', async () => {
  for (const of of ['b', 'c', 'd', 'e']) { await open(of); await pass(100); }
  expect(visible()).toBe('본문-e-자리 패널-e-자리');
});
it('늦은 것을 보는 중에 누르면 바로 바꾼다', async () => {
  await open('b');
  await pass(LATE_AFTER_MS);
  await open('c');
  expect(visible()).toBe('본문-c-자리 패널-c-자리');
});
it('패널이 본문보다 한 걸음 늦게 알아도, 늦은 것을 보다가 읽어 둔 대화를 누르면 패널이 읽을 때까지 늦은 것이다', async () => {
  function Lagging({ of }: { of: string }): ReactElement {
    const [at, setAt] = useState(of);
    useLayoutEffect(() => setAt(of), [of]);
    return <><OnePiece of={of}><Reads part="본문" of={of} /></OnePiece><aside><OnePiece of={at}><Reads part="패널" of={at} /></OnePiece></aside></>;
  }
  const go = (of: string) => act(async () => { root.render(<Lagging of={of} />); });
  answers.set('본문:c', '3');
  await go('a');
  await go('b');
  await pass(LATE_AFTER_MS);
  const lates: boolean[] = [];
  const end = useTurn.subscribe((s) => lates.push(s.late));
  await go('c');
  expect([visible(), lates]).toEqual(['본문-c-3 패널-c-자리', [true]]);
  await answer(['패널:c', '3']);
  end();
  expect([visible(), lates]).toEqual(['본문-c-3 패널-c-3', [true, false]]);
});
it('답이 오류여도 답이다. 오류의 모습으로 한 번에 바꾼다', async () => {
  await open('b');
  await answer(['본문:b', null], ['패널:b', null]);
  expect(visible()).toBe('본문-b-오류 패널-b-오류');
});
it('기다리는 중에 보던 대화로 돌아오면 그대로 있고, 나중에도 바뀌지 않는다', async () => {
  await open('b');
  await open('a');
  await pass(LATE_AFTER_MS * 2);
  expect(visible()).toBe(A);
  expect(host.querySelectorAll('p')).toHaveLength(2);
});
it('새것이 숨어 있던 것과 보이는 것은 같은 요소다. 다시 만들지 않는다', async () => {
  await open('b');
  const coming = host.querySelector('p[data-phase=coming]');
  await answer(['본문:b', '2'], ['패널:b', '2']);
  expect(host.querySelector('p')).toBe(coming);
});
it('어느 장에도 두 대화가 섞이지 않는다', async () => {
  await open('b');
  await answer(['본문:b', '2']);
  await pass(LATE_AFTER_MS);
  await open('c');
  await answer(['패널:c', '3'], ['본문:c', '3']);
  for (const one of seen) expect(new Set([...one.matchAll(/-([a-z])-/g)].map((m) => m[1])).size, one).toBeLessThan(2);
});
