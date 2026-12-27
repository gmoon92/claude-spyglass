/**
 * view-store.test.tsx — 화면이 받은 값을 화면 밖에 두는 저장소 (5.3.2)
 *
 * 단정: 화면이 사라졌다 다시 떠도 첫 그림부터 값이 있다. 조건(열쇠)이 다르면 섞이지 않는다. 실패는 보던 값을 지우지 않고
 *   한 번도 못 받은 때만 null 이다. 늦게 온 답은 부른 때의 열쇠에 들어간다. 「무엇」마다 최근 8개만 둔다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { putView, readView, useKept, viewKey, VIEWS_PER_KIND } from '../view-store';
import { rangeKey } from '../../app/compute-range';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let seen: Array<string | null | undefined> = [];
let put: (v: string | null) => void = () => {};
function Probe({ k }: { k: string }): null {
  const [value, set] = useKept<string>(k);
  seen.push(value);
  put = set;
  return null;
}
const open = (k: string): void => { seen = []; act(() => root.render(<Probe k={k} />)); };
const reopen = (k: string): void => { act(() => root.unmount()); root = createRoot(document.createElement('div')); open(k); };

beforeEach(() => { root = createRoot(document.createElement('div')); });
afterEach(() => act(() => root.unmount()));

describe('useKept', () => {
  it('다시 뜬 화면은 첫 그림부터 지난 값을 보인다', () => {
    open('a|1');
    expect(seen).toEqual([undefined]);
    act(() => put('값'));
    reopen('a|1');
    expect(seen).toEqual(['값']);
  });

  it('실패는 보던 값을 지우지 않고, 한 번도 못 받은 때만 null 이다', () => {
    open('a|1');
    act(() => put(null));
    expect(seen.at(-1)).toBeNull();
    act(() => put('값'));
    act(() => put(null));
    expect(seen.at(-1)).toBe('값');
  });

  it('조건이 바뀌면 앞 조건의 값·실패를 보이지 않고, 늦게 온 답은 앞 조건에 들어간다', () => {
    open('a|1');
    act(() => put(null));
    const late = put;
    open('a|2');
    expect(seen).toEqual([undefined]);
    act(() => late('앞 조건의 값'));
    expect(seen.at(-1)).toBeUndefined();
    expect(readView('a|1')?.value).toBe('앞 조건의 값');
  });
});

describe('putView·열쇠', () => {
  it('「무엇」마다 최근 것만 두고 다른 「무엇」은 건드리지 않는다', () => {
    putView('b|0', 'b');
    for (let i = 0; i <= VIEWS_PER_KIND; i++) {
      putView(`a|${i}`, i);
      putView('a|0', 'again'); // 계속 쓰는 값은 오래된 것으로 밀리지 않는다
    }
    expect(readView('a|0')?.value).toBe('again');
    expect(readView('a|1')).toBeUndefined();
    expect(readView(`a|${VIEWS_PER_KIND}`)?.value).toBe(VIEWS_PER_KIND);
    expect(readView('b|0')?.value).toBe('b');
  });

  it('없는 조건과 글이 섞이지 않는다', () => {
    expect(viewKey('a', null)).toBe(viewKey('a', undefined));
    expect(viewKey('a', 'x', null)).not.toBe(viewKey('a', null, 'x'));
    expect(viewKey('a', null)).not.toBe(viewKey('a', 'null'));
  });

  it('기간 이름은 시각이 흘러도 같고, 날짜에 매인 기간만 날이 바뀌면 달라진다', () => {
    const at = (h: number, d = 28): number => new Date(2026, 11, d, h).getTime();
    const key = (value: string, now: number): string => rangeKey({ type: 'preset', value } as never, now);
    expect(key('7d', at(1))).toBe(key('7d', at(5, 29)));
    expect(key('today', at(1))).toBe(key('today', at(23)));
    expect(key('today', at(23))).not.toBe(key('today', at(0, 29)));
    expect(key('today', at(1))).not.toBe(key('yesterday', at(1)));
    expect(rangeKey({ type: 'custom', from: 1, to: 2 } as never)).not.toBe(rangeKey({ type: 'custom', from: 1, to: 3 } as never));
  });
});
