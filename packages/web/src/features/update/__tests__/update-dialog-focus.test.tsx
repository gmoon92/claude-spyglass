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
import { SideMenu } from '../../../app/window/SideMenu';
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
    expect(container.querySelector('.kit-btn.main')?.textContent).toBe('ui:update.dialog.update-now');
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

// 5.0.1 U1·U2(디자이너 4 msg_c18299602558): 닫으면 초점이 body 로 빠져 다음 Tab 이 전체 상태 단추부터 시작했고,
// 열린 채 Tab 을 6번 누르면 초점이 창 밖(상단 줄·레일)으로 나갔다.
describe('U1 — 닫으면 초점이 연 단추로 돌아간다', () => {
  // 연 단추(상단 '업데이트 있음')에 초점을 둔 채 창을 열고, 부모가 open=false 로 닫는 흐름을 그대로 흉내 낸다.
  function Harness({ open, onLater }: { open: boolean; onLater: () => void }) {
    return (
      <>
        <button type="button" id="opener">opener</button>
        <UpdateDialog
          open={open} info={base} primary="update" inApp={false} auto={false} notes={null} copied={false}
          onPrimary={noop} onLater={onLater} onCopyCommand={noop}
        />
      </>
    );
  }
  const closeVia = (how: (dlg: HTMLElement) => void): void => {
    let open = true;
    const onLater = (): void => { open = false; act(() => root.render(<Harness open={open} onLater={onLater} />)); };
    act(() => root.render(<Harness open={false} onLater={onLater} />));
    (container.querySelector('#opener') as HTMLButtonElement).focus();
    act(() => root.render(<Harness open onLater={onLater} />));
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    how(container.querySelector('.update-modal-overlay') as HTMLElement);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect((document.activeElement as HTMLElement | null)?.id).toBe('opener');
  };
  it('Esc', () => closeVia(() => pressEsc()));
  it('바깥(배경) 누르기', () => closeVia((ov) => act(() => { ov.click(); })));
  it('[나중에]', () => closeVia((ov) => act(() => { (ov.querySelector('.kit-btn.plain') as HTMLButtonElement).click(); })));
  it('[✕]', () => closeVia((ov) => act(() => { (ov.querySelector('.update-modal-close') as HTMLButtonElement).click(); })));
});

describe('U2 — Tab 은 창 안에서만 돈다', () => {
  const tab = (shift = false): void => {
    act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true })); });
  };
  it('마지막 단추에서 Tab 은 첫 단추로, 첫 단추에서 Shift+Tab 은 마지막으로', () => {
    render({ auto: false });
    const dlg = container.querySelector('[role="dialog"]') as HTMLElement;
    const items = [...dlg.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
    expect(items.length).toBeGreaterThan(1);
    items[items.length - 1].focus();
    tab();
    expect(document.activeElement).toBe(items[0]);
    tab(true);
    expect(document.activeElement).toBe(items[items.length - 1]);
  });
});

// 5.0.1(디자이너 4 msg_2ce3beecda7b): 저절로 뜬 창은 연 단추가 없어, Esc 로 닫으면 초점이 상단 줄 전체 상태 단추로 갔다.
// 열린 순간 초점이 body(또는 없음)였으면 옆 메뉴 아래의 「새 버전이 있습니다」로 보낸다(다시 열 곳). 입력 칸에 있었다면 그곳으로.
describe('저절로 뜬 창을 닫으면', () => {
  function Harness({ open, onLater }: { open: boolean; onLater: () => void }) {
    return (
      <>
        <SideMenu page="today" todo={null} note={{ kind: 'update', state: 'available' }} hidden={false} slim={false} talks={false} onSelect={noop} onNote={noop} />
        <input id="search" />
        <UpdateDialog
          open={open} info={base} primary="update" inApp={false} auto notes={null} copied={false}
          onPrimary={noop} onLater={onLater} onCopyCommand={noop}
        />
      </>
    );
  }
  const openThenEsc = (before: () => void): void => {
    let open = true;
    const onLater = (): void => { open = false; act(() => root.render(<Harness open={open} onLater={onLater} />)); };
    act(() => root.render(<Harness open={false} onLater={onLater} />));
    before();
    act(() => root.render(<Harness open onLater={onLater} />));
    pressEsc();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  };
  it('열릴 때 초점이 body 였으면 옆 메뉴의 새 버전 줄로', () => {
    openThenEsc(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(document.activeElement?.textContent).toBe('ui:window.update-available');
  });
  it('열릴 때 초점이 입력 칸이었으면 그 칸으로', () => {
    openThenEsc(() => (container.querySelector('#search') as HTMLInputElement).focus());
    expect((document.activeElement as HTMLElement | null)?.id).toBe('search');
  });
});
