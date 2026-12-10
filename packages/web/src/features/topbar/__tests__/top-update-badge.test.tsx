/**
 * top-update-badge.test.tsx — 상단 줄 업데이트 배지(주 화면 v4 T-3 · U-3, 기획 대장 결정 "업데이트 있음은 상단 줄 오른쪽 배지 하나")
 *
 * 단정:
 *  - 새 버전 있음: 파랑 "업데이트 있음"(툴팁 버전) — 누르면 같은 확인 창(store.openModal).
 *  - 진행 중: "업데이트 중", 누를 수 없다(시안 — 진행 중 클릭 무시).
 *  - 실패: 빨강 "업데이트 실패"(툴팁 "눌러서 다시 시도") — 누르면 확인 창(실패 화면에 다시 시도). U-3: 실패해도 "업데이트 있음" 이던 것을 고침.
 *  - 그 밖(최신·확인 중·확인 실패): 배지 없음 — 상단 줄 조건 칸에도 업데이트는 넣지 않는다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UpdateInfo } from '@spyglass/types';
import { ensureDom } from '../../../test-support/ensure-dom';
import { TopUpdateBadge, topUpdateKind } from '../TopUpdateBadge';
import { useVersionStore } from '../../../stores/version-store';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const info = (state: UpdateInfo['state']): UpdateInfo => ({
  state, version: state === 'none' ? null : 'v4.18.0', current: 'v4.17.0', action: 'app', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: state === 'installing' ? 'install' : null,
  failure: state === 'failed' ? { reason: 'other', log: [] } : null, done: null, releaseUrl: null,
} as UpdateInfo);

describe('topUpdateKind', () => {
  it('있음·진행 중·실패만 배지, 그 밖은 없음', () => {
    expect(topUpdateKind(info('available'))).toBe('available');
    expect(topUpdateKind(info('installing'))).toBe('installing');
    expect(topUpdateKind(info('failed'))).toBe('failed');
    expect(topUpdateKind(info('none'))).toBeNull();
  });
});

describe('TopUpdateBadge', () => {
  let container: HTMLElement;
  let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; useVersionStore.setState({ modalOpen: false }); });
  // zustand 는 서버 렌더에서 초기 상태를 돌려주므로(useSyncExternalStore 서버 스냅샷) 클라이언트로 그린다.
  const html = (state: UpdateInfo['state']): string => {
    useVersionStore.setState({ update: info(state) });
    act(() => root.render(<TopUpdateBadge />));
    return container.innerHTML;
  };
  it('있음 — 파랑 단추, 툴팁 버전', () => {
    const h = html('available');
    expect(h).toMatch(/<button[^>]*class="top-badge info"/);
    expect(h).toContain('ui:top.update.available');
    expect(h).toContain('data-tip="v4.18.0"');
  });
  it('진행 중 — 누를 수 없는 표시', () => {
    const h = html('installing');
    expect(h).not.toContain('<button');
    expect(h).toContain('class="top-badge info"');
    expect(h).toContain('ui:top.update.installing');
  });
  it('실패 — 빨강, 툴팁 다시 시도', () => {
    const h = html('failed');
    expect(h).toMatch(/<button[^>]*class="top-badge danger"/);
    expect(h).toContain('ui:top.update.failed');
    expect(h).toContain('ui:top.update.retry-tip');
  });
  it('없음', () => { expect(html('none')).toBe(''); });
  it('있음·실패를 누르면 같은 확인 창(openModal)', () => {
    for (const s of ['available', 'failed'] as const) {
      useVersionStore.setState({ update: info(s), modalOpen: false });
      act(() => root.render(<TopUpdateBadge />));
      act(() => container.querySelector<HTMLButtonElement>('.top-badge')!.click());
      expect(useVersionStore.getState().modalOpen).toBe(true);
    }
  });
  // 5.0.1 U2: 여는 단추가 창이 열렸는지 알린다(aria-expanded).
  it('창이 열리면 여는 단추에 aria-expanded=true, 닫히면 false', () => {
    useVersionStore.setState({ update: info('available'), modalOpen: false });
    act(() => root.render(<TopUpdateBadge />));
    const btn = () => container.querySelector<HTMLButtonElement>('.top-badge')!;
    expect(btn().getAttribute('aria-expanded')).toBe('false');
    act(() => useVersionStore.setState({ modalOpen: true }));
    expect(btn().getAttribute('aria-expanded')).toBe('true');
  });
});

