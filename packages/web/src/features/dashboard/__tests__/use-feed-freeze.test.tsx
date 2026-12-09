/**
 * use-feed-freeze.test.tsx — 최근 요청 표 멈춤 동작 (A10)
 *
 * 재현 상황: 표 위에서 행을 누르려는 순간 새 요청이 맨 위에 끼어들어 행이 한 칸씩 밀리고,
 *   누른 자리에는 다른 행이 와 있다. 포인터가 표 위에 있는 동안은 순서·개수가 그대로여야 한다.
 *
 * 전략: 순수 projectFrozenRows 는 직접, 훅은 하네스 컴포넌트를 createRoot+act 로 라이브 렌더해 검증.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { projectFrozenRows, useFeedFreeze, type FeedFreeze } from '../use-feed-freeze';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; v?: string };
const row = (id: string, v = ''): Row => ({ id, v });

describe('projectFrozenRows', () => {
  it('고정된 순서를 지키고 새로 들어온 행은 세기만 한다', () => {
    const out = projectFrozenRows(['b', 'a'], [row('c'), row('b'), row('a')], new Map());
    expect(out.rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(out.newCount).toBe(1);
  });

  it('보이는 행의 내용은 최신 값으로 바꾼다(진행 중 → 완료)', () => {
    const out = projectFrozenRows(['a'], [row('a', 'done')], new Map([['a', row('a', 'pending')]]));
    expect(out.rows[0].v).toBe('done');
  });

  it('최신 목록에서 사라진 행은 마지막 값으로 자리를 지킨다', () => {
    const out = projectFrozenRows(['x', 'a'], [row('a')], new Map([['x', row('x', 'last')]]));
    expect(out.rows.map((r) => r.id)).toEqual(['x', 'a']);
    expect(out.rows[0].v).toBe('last');
  });
});

describe('useFeedFreeze', () => {
  let container: HTMLElement;
  let root: Root;
  let api: FeedFreeze<Row>;

  function Harness({ rows, resetKey }: { rows: Row[]; resetKey: string }) {
    api = useFeedFreeze(rows, resetKey);
    return null;
  }
  const render = (rows: Row[], resetKey = 'all') =>
    act(() => root.render(createElement(Harness, { rows, resetKey })));
  const ids = () => api.rows.map((r) => r.id);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
  });

  it('포인터가 없으면 최신 목록을 그대로 보여 준다', () => {
    render([row('a')]);
    render([row('b'), row('a')]);
    expect(ids()).toEqual(['b', 'a']);
    expect(api.paused).toBe(false);
  });

  it('포인터가 올라가 있는 동안 새 요청이 와도 행이 밀리지 않고 새 요청 수만 센다', () => {
    render([row('b'), row('a')]);
    act(() => api.bind.onMouseEnter());
    render([row('d'), row('c'), row('b'), row('a')]);
    expect(ids()).toEqual(['b', 'a']);
    expect(api.newCount).toBe(2);
  });

  it('포인터가 나가면 최신 목록으로 돌아간다', () => {
    render([row('a')]);
    act(() => api.bind.onMouseEnter());
    render([row('b'), row('a')]);
    act(() => api.bind.onMouseLeave());
    expect(ids()).toEqual(['b', 'a']);
    expect(api.newCount).toBe(0);
  });

  it('jumpToLatest 는 멈춘 채로 최신 목록을 다시 고정한다', () => {
    render([row('a')]);
    act(() => api.bind.onMouseEnter());
    render([row('b'), row('a')]);
    act(() => api.jumpToLatest());
    expect(ids()).toEqual(['b', 'a']);
    expect(api.newCount).toBe(0);
    expect(api.paused).toBe(true);
  });

  it('멈춘 동안 위쪽 행이 목록에서 빠져도 아래 행이 당겨지지 않는다', () => {
    render([row('p', 'pending'), row('a')]);
    act(() => api.bind.onMouseEnter());
    render([row('a')]);
    expect(ids()).toEqual(['p', 'a']);
  });

  it('필터·검색이 바뀌면 멈춘 상태라도 바뀐 목록으로 다시 고정한다', () => {
    render([row('a'), row('b')], 'all');
    act(() => api.bind.onMouseEnter());
    render([row('b')], 'prompt');
    expect(ids()).toEqual(['b']);
    expect(api.newCount).toBe(0);
  });

  // 디자인 워커 보고: 마우스가 표 위에 있는 채로 첫 로드하면 표는 비고 "새 요청 200개" 배너만 떴다.
  //   빈 표에서 멈추면 지킬 행이 없는데도 빈 목록을 고정해, 첫 로드 행 전부를 '새 요청' 으로 보류했다.
  it('빈 표에서 멈췄다가 첫 로드가 오면 그 행을 그대로 보이고 새 요청으로 세지 않는다', () => {
    render([]);
    act(() => api.bind.onMouseEnter());
    render([row('c'), row('b'), row('a')]);
    expect(ids()).toEqual(['c', 'b', 'a']);
    expect(api.newCount).toBe(0);
    expect(api.paused).toBe(true);
    // 그 뒤로는 첫 로드 행 기준으로 멈춘다
    render([row('d'), row('c'), row('b'), row('a')]);
    expect(ids()).toEqual(['c', 'b', 'a']);
    expect(api.newCount).toBe(1);
  });

  it('필터 결과가 비어 있는 채 멈춘 뒤 행이 오면 그 행을 보인다', () => {
    render([row('a')], 'all');
    act(() => api.bind.onMouseEnter());
    render([], 'prompt');
    render([row('p')], 'prompt');
    expect(ids()).toEqual(['p']);
    expect(api.newCount).toBe(0);
  });
});
