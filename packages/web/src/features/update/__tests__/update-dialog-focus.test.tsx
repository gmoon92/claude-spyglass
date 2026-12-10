/**
 * 업데이트 확인 창 — 첫 초점과 Esc (기획 대장 결정, 개발 대장 지시 2026-12-11)
 *
 *  - 처음 발견해 저절로 뜬 창(auto=true)의 첫 초점은 [나중에]. 하던 일 중에 Enter 한 번으로 업데이트되지 않게 한다.
 *  - 배지·[업데이트] 로 사용자가 연 창(auto=false)은 [지금 업데이트]. 대표 색(주 버튼)은 그대로다.
 *  - Esc 는 언제나 [나중에](onLater)와 같다. 창이 열려 있으면 뒤 화면의 Esc(상세 닫기 등)로 새지 않는다.
 * React 의 autoFocus 는 서버 렌더 문자열에 남지 않으므로 클라이언트 렌더로 document.activeElement 를 본다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { UpdateInfo } from '@spyglass/types';
import { UpdateDialog, type UpdateDialogProps } from '../UpdateDialog';
import { ensureDom } from '../../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: UpdateInfo = {
  state: 'available', version: 'v4.16.2', current: 'v4.16.1', action: 'install-restart', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
};
const noop = (): void => {};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(props: Partial<UpdateDialogProps> = {}, info: Partial<UpdateInfo> = {}): void {
  act(() => {
    root.render(
      <UpdateDialog
        open info={{ ...base, ...info }} primary="update" inApp={false} auto={false} notes={null} copied={false}
        onPrimary={noop} onLater={noop} onCopyCommand={noop} {...props}
      />,
    );
  });
}

const focusedText = (): string => (document.activeElement as HTMLElement | null)?.textContent ?? '';
const pressEsc = (): void => {
  act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
};

describe('확인 창 첫 초점', () => {
  it('저절로 뜬 창(auto)은 [나중에]에 초점', () => {
    render({ auto: true });
    expect(focusedText()).toBe('ui:update.dialog.later');
  });

  it('사용자가 연 창은 [지금 업데이트]에 초점', () => {
    render({ auto: false });
    expect(focusedText()).toBe('ui:update.dialog.update-now');
  });

  it('주 버튼이 없는 창(primary none)도 초점은 [나중에]', () => {
    render({ auto: false, primary: 'none' });
    expect(focusedText()).toBe('ui:update.dialog.later');
  });

  it('대표 색(주 버튼)은 초점과 무관하게 [지금 업데이트]', () => {
    render({ auto: true });
    expect(container.querySelector('.update-modal-btn-primary')?.textContent).toBe('ui:update.dialog.update-now');
  });
});

describe('Esc = [나중에]', () => {
  it('확인 화면에서 Esc 는 onLater 한 번', () => {
    const onLater = vi.fn();
    render({ onLater, auto: true });
    pressEsc();
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it('진행·실패 화면에서도 Esc 는 onLater', () => {
    const onLater = vi.fn();
    render({ onLater }, { state: 'installing', phase: 'download' });
    pressEsc();
    render({ onLater }, { state: 'failed', failure: { reason: 'other', log: [] } as UpdateInfo['failure'] });
    pressEsc();
    expect(onLater).toHaveBeenCalledTimes(2);
  });

  it('창이 열려 있으면 Esc 가 뒤 화면 키 처리(document keydown)로 새지 않는다', () => {
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    try {
      render({ onLater: noop });
      pressEsc();
      expect(behind).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', behind);
    }
  });

  it('창이 닫혀 있으면 Esc 를 가로채지 않는다', () => {
    const onLater = vi.fn();
    const behind = vi.fn();
    document.addEventListener('keydown', behind);
    try {
      render({ onLater, open: false });
      pressEsc();
      expect(onLater).not.toHaveBeenCalled();
      expect(behind).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', behind);
    }
  });
});
