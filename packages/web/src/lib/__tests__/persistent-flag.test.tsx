/**
 * usePersistentFlag — 접기 상태를 브라우저에 기억(5.0 AS-20, 기획자 대장 조건 "자세히 층 접힘 상태 기억").
 * 저장소를 쓸 수 없으면(사생활 창·차단) 기본값으로 동작하고 깨지지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../test-support/ensure-dom';
import { usePersistentFlag } from '../persistent-flag';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('usePersistentFlag', () => {
  let container: HTMLDivElement;
  let root: Root;
  let api: [boolean, (v: boolean | ((p: boolean) => boolean)) => void];
  function Probe({ k }: { k: string }): null { api = usePersistentFlag(k, false); return null; }
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); root = createRoot(container); });
  afterEach(() => act(() => root.unmount()));

  it('바꾼 값을 기억하고 다시 열면 그 값으로 시작한다', () => {
    act(() => root.render(<Probe k="t.flag" />));
    expect(api[0]).toBe(false);
    act(() => api[1]((v) => !v));
    expect(api[0]).toBe(true);
    expect(localStorage.getItem('t.flag')).toBe('1');
    act(() => root.unmount());
    root = createRoot(container);
    act(() => root.render(<Probe k="t.flag" />));
    expect(api[0]).toBe(true);
  });

  it('저장소가 던지면 기본값으로 동작한다', () => {
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = () => { throw new Error('blocked'); };
    try {
      act(() => root.render(<Probe k="t.x" />));
      expect(api[0]).toBe(false);
      act(() => api[1](true));
      expect(api[0]).toBe(true);
    } finally {
      Storage.prototype.getItem = orig;
    }
  });
});
