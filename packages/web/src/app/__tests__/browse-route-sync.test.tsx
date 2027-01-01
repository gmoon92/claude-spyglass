/**
 * browse-route-sync.test.tsx — 세션 상세 주소와 선택 상태 맞추기(ADR-417 ADR-001 결정 1·2, CON-002·004).
 *
 * 단정 — 주소가 출처, store(selectedSession·rightView)는 주소를 따라간다(기존 소비자는 그대로 store 를 읽는다):
 *   - /sessions/:id 로 들어오면(새로고침·메뉴 막대·링크) 그 세션 상세가 열린다.
 *   - 옛 /?session=<id> 는 /sessions/<id> 로 바꿔 보낸다(replace — 뒤로 가기에 옛 주소가 남지 않게).
 *   - 화면에서 세션을 고르면(store) 주소가 /sessions/<id> 가 되고, 상세를 닫으면(← · ESC) 세션 목록(/sessions)으로 간다
 *     (5.2 D1 — 홈·세션 화면을 나눈 뒤 「← 모든 세션」 과 Esc 는 같은 동작).
 *   - 뒤로 가기로 / 가 되면 상세가 닫힌다.
 *   - 다른 화면(/settings 등)에 있을 때 store 가 바뀌어도 주소를 건드리지 않는다.
 *   - 옛 /meta-docs 는 /docs 로 바꿔 보낸다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, Routes, Route } from 'react-router-dom';
import type { NavigateFunction } from 'react-router-dom';
import { BrowseRouteSync } from '../BrowseRouteSync';
import { LegacyMetaDocsRedirect } from '../App';
import { useAppStore } from '../../stores/app-store';

let container: HTMLDivElement;
let root: Root;
let where = '';
let go: NavigateFunction = () => {};

function Probe(): null {
  const loc = useLocation();
  where = `${loc.pathname}${loc.search}${loc.hash}`;
  go = useNavigate();
  return null;
}

function mount(entries: string[], index?: number): void {
  act(() => {
    root.render(
      <MemoryRouter key={entries.join('|')} initialEntries={entries} initialIndex={index}>
        <BrowseRouteSync />
        <Routes>
          <Route path="/meta-docs/*" element={<LegacyMetaDocsRedirect />} />
          <Route path="*" element={null} />
        </Routes>
        <Probe />
      </MemoryRouter>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  useAppStore.setState({ selectedSession: null, rightView: 'default', turnFocus: null });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('BrowseRouteSync — 주소 → 상세', () => {
  it('/sessions/:id 로 들어오면 그 세션 상세가 열린다', () => {
    mount(['/sessions/abc']);
    expect(useAppStore.getState()).toMatchObject({ selectedSession: 'abc', rightView: 'detail' });
    expect(where).toBe('/sessions/abc');
  });

  it('옛 /?session=<id> 는 /sessions/<id> 로 바꿔 보내고 상세를 연다', () => {
    mount(['/?session=abc']);
    expect(where).toBe('/sessions/abc');
    expect(useAppStore.getState()).toMatchObject({ selectedSession: 'abc', rightView: 'detail' });
  });

  it('뒤로 가기로 / 가 되면 상세가 닫힌다', () => {
    mount(['/', '/sessions/abc'], 1);
    expect(useAppStore.getState().rightView).toBe('detail');
    act(() => go(-1));
    expect(where).toBe('/');
    expect(useAppStore.getState()).toMatchObject({ selectedSession: null, rightView: 'default' });
  });
});

describe('BrowseRouteSync — 화면에서 고르기·닫기 → 주소', () => {
  it('세션을 고르면 /sessions/<id>, 다른 세션을 고르면 그 주소(뒤로 가기로 앞 세션)', () => {
    mount(['/']);
    act(() => useAppStore.setState({ selectedSession: 's1', rightView: 'detail' }));
    expect(where).toBe('/sessions/s1');
    act(() => useAppStore.setState({ selectedSession: 's2' }));
    expect(where).toBe('/sessions/s2');
    act(() => go(-1));
    expect(where).toBe('/sessions/s1');
    expect(useAppStore.getState().selectedSession).toBe('s1');
  });

  it('상세를 닫으면(ESC 와 같은 store 변경) 세션 목록(/sessions)으로', () => {
    mount(['/sessions/abc']);
    act(() => useAppStore.setState({ selectedSession: null, rightView: 'default' }));
    expect(where).toBe('/sessions');
  });

  it('뒤로 가기로 /sessions 가 되면 상세가 닫힌다(목록은 그대로)', () => {
    mount(['/sessions', '/sessions/abc'], 1);
    act(() => go(-1));
    expect(where).toBe('/sessions');
    expect(useAppStore.getState()).toMatchObject({ selectedSession: null, rightView: 'default' });
  });

  it('다른 화면에서는 store 가 바뀌어도 주소를 건드리지 않는다', () => {
    mount(['/settings']);
    act(() => useAppStore.setState({ selectedSession: 's1', rightView: 'detail' }));
    expect(where).toBe('/settings');
  });
});

describe('옛 /meta-docs → /docs', () => {
  it('하위 경로·쿼리·해시를 지키며 바꿔 보낸다', () => {
    mount(['/meta-docs']);
    expect(where).toBe('/docs');
    mount(['/meta-docs/tools?x=1#y']);
    expect(where).toBe('/docs/tools?x=1#y');
  });
});

describe('BrowseRouteSync — 근거 턴 주소 ?turn=(5.0.0 D4)', () => {
  it('/sessions/:id?turn=<턴> 으로 들어오면(새로 고침 포함) 세션을 열고 그 턴을 고르라고 표지를 단다, 주소는 그대로', () => {
    mount(['/sessions/abc?turn=t-9']);
    expect(useAppStore.getState()).toMatchObject({ selectedSession: 'abc', rightView: 'detail', turnFocus: { sessionId: 'abc', turnId: 't-9' } });
    expect(where).toBe('/sessions/abc?turn=t-9');
  });
  it('turn 이 없으면 표지를 달지 않는다', () => {
    mount(['/sessions/abc']);
    expect(useAppStore.getState().turnFocus).toBeNull();
  });
});
