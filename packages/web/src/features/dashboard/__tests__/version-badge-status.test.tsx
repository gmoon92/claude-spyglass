/**
 * version-badge-status.test.tsx — 업데이트 배지가 확인 실패·재시작 필요를 숨기지 않는지 (A1)
 *
 * 버그: resolveBadgeState 가 currentVersion 을 자기 자신과 비교해 늘 'latest' 를 돌려줬다.
 *   - 최신 태그 조회가 실패해도(오프라인·HTTP 403) "vX · 최신"
 *   - git pull 로 디스크 버전만 올라가고 서버는 옛 버전을 돌리는 중이어도 "최신"
 * 서버 /api/version 의 checkStatus·restartRequired·runningVersion 으로 판정한다.
 * 옛 서버(새 필드 없음)는 기존 동작(latest)을 유지한다.
 */
import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveBadgeState, applyDesktopUpdate } from '../version-check-logic';
import { createVersionCheckController, type VersionPayload, type VersionViewState } from '../version-check-controller';
import { UpdateBadge, BREW_UPGRADE_COMMAND } from '../UpdateBadge';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('resolveBadgeState — 확인 상태 반영', () => {
  it('확인 실패면 latest 가 아니라 check-failed', () => {
    expect(resolveBadgeState({ currentVersion: '1.0.0', checkStatus: 'failed' })).toBe('check-failed');
  });

  it('아직 확인 전(pending)이면 loading', () => {
    expect(resolveBadgeState({ currentVersion: '1.0.0', checkStatus: 'pending' })).toBe('loading');
  });

  it('확인 성공 + 같은 버전이면 latest', () => {
    expect(resolveBadgeState({ currentVersion: '1.0.0', latestTag: 'v1.0.0', checkStatus: 'ok' })).toBe('latest');
  });

  it('설치 버전과 실행 중 버전이 다르면 restart', () => {
    expect(
      resolveBadgeState({ currentVersion: '1.1.0', latestTag: '1.1.0', checkStatus: 'ok', restartRequired: true }),
    ).toBe('restart');
  });

  it('새 버전이 있으면 재시작 필요보다 업데이트가 먼저(업데이트가 재시작까지 한다)', () => {
    expect(
      resolveBadgeState({ currentVersion: '1.1.0', latestTag: '1.2.0', updateAvailable: true, checkStatus: 'ok', restartRequired: true }),
    ).toBe('available');
  });

  it('확인 실패라도 마지막으로 알던 새 버전이 있으면 available 유지', () => {
    expect(
      resolveBadgeState({ currentVersion: '1.0.0', latestTag: '1.1.0', updateAvailable: true, checkStatus: 'failed' }),
    ).toBe('available');
  });

  it('옛 서버(checkStatus 없음)는 기존처럼 latest', () => {
    expect(resolveBadgeState({ currentVersion: '1.0.0' })).toBe('latest');
  });
});

describe('version-check-controller — 새 필드 결선', () => {
  it('확인 실패 응답 → check-failed + 실행 중 버전·마지막 확인 시각 전달', async () => {
    const states: VersionViewState[] = [];
    const payload: VersionPayload = {
      currentVersion: '1.0.0',
      runningVersion: '1.0.0',
      latestTag: '1.0.0',
      updateAvailable: false,
      checkStatus: 'failed',
      lastCheckedAt: 1_700_000_000_000,
      updateChannel: 'git',
    };
    const ctrl = createVersionCheckController({ fetchVersion: async () => payload, onState: (s) => states.push(s) });
    await ctrl.refresh();
    expect(states[0]).toMatchObject({ badge: 'check-failed', runningVersion: '1.0.0', lastCheckedAt: 1_700_000_000_000 });
    ctrl.stop();
  });

  it('재시작 필요 응답 → restart', async () => {
    const states: VersionViewState[] = [];
    const ctrl = createVersionCheckController({
      fetchVersion: async () => ({ currentVersion: '1.1.0', runningVersion: '1.0.0', restartRequired: true, checkStatus: 'ok', latestTag: '1.1.0' }),
      onState: (s) => states.push(s),
    });
    await ctrl.refresh();
    expect(states[0]).toMatchObject({ badge: 'restart', currentVersion: '1.1.0', runningVersion: '1.0.0' });
    ctrl.stop();
  });
});

describe('UpdateBadge — 새 상태 표시', () => {
  it('check-failed → 모디파이어 + 확인 실패 라벨(실행 중 버전 기준)', () => {
    const html = renderToStaticMarkup(
      <UpdateBadge state="check-failed" currentVersion="1.0.0" runningVersion="1.0.0" onOpen={() => {}} />,
    );
    expect(html).toContain('update-badge--check-failed');
    // 테스트 t 는 키를 그대로 돌려줘 tSafe 가 영문 대체 문구를 쓴다.
    expect(html).toContain('v1.0.0 · check failed');
    expect(html).not.toContain('Up to date');
    expect(html).toContain('title="Could not check for updates');
  });

  it('restart → 모디파이어 + 재시작 라벨 + 실행 중/설치 버전 툴팁', () => {
    const html = renderToStaticMarkup(
      <UpdateBadge state="restart" currentVersion="1.1.0" runningVersion="1.0.0" onOpen={() => {}} />,
    );
    expect(html).toContain('update-badge--restart');
    expect(html).toContain('v1.1.0 installed · restart needed');
    expect(html).toContain('title="Running v1.0.0 · installed v1.1.0');
  });

  it('latest 는 실행 중 버전을 보인다', () => {
    const html = renderToStaticMarkup(
      <UpdateBadge state="latest" currentVersion="1.1.0" runningVersion="1.1.0" onOpen={() => {}} />,
    );
    expect(html).toContain('update-badge--latest');
    expect(html).toContain('v1.1.0 · Up to date');
  });
});

describe('채널별 배지 — git 외 채널도 영원히 "확인 중" 이 아니다', () => {
  it('packaged(데스크톱 앱): 새 버전이 있으면 app-pending(앱에서 업데이트), 없으면 일반 상태', () => {
    expect(resolveBadgeState({ currentVersion: '1.0.0', updateChannel: 'packaged', checkStatus: 'ok' })).toBe('latest');
    expect(
      resolveBadgeState({ currentVersion: '1.0.0', latestTag: '1.1.0', updateAvailable: true, updateChannel: 'packaged' }),
    ).toBe('app-pending');
    expect(resolveBadgeState({ currentVersion: '1.0.0', updateChannel: 'packaged', checkStatus: 'failed' })).toBe('check-failed');
  });

  it('applyDesktopUpdate: 앱 안에서는 앱의 제안이 우선(제안 → app-update, 설치 중 → app-updating)', () => {
    expect(applyDesktopUpdate('app-pending', { available: true, version: '1.1.0', installing: false })).toBe('app-update');
    expect(applyDesktopUpdate('latest', { available: true, version: '1.1.0', installing: true })).toBe('app-updating');
    expect(applyDesktopUpdate('app-pending', { available: false, version: null, installing: false })).toBe('app-pending');
    expect(applyDesktopUpdate('available', null)).toBe('available');
  });

  it('brew + 새 버전 → brew-available', () => {
    expect(
      resolveBadgeState({ currentVersion: '1.0.0', latestTag: '1.1.0', updateAvailable: true, updateChannel: 'brew', checkStatus: 'ok' }),
    ).toBe('brew-available');
  });

  it('brew + 최신 → latest, 확인 실패 → check-failed', () => {
    expect(resolveBadgeState({ currentVersion: '1.0.0', latestTag: '1.0.0', updateChannel: 'brew', checkStatus: 'ok' })).toBe('latest');
    expect(resolveBadgeState({ currentVersion: '1.0.0', updateChannel: 'brew', checkStatus: 'failed' })).toBe('check-failed');
  });

  it('컨트롤러: brew·packaged 응답도 loading 으로 덮지 않는다(shallow 경고는 git 만)', async () => {
    const states: string[] = [];
    const shallow: boolean[] = [];
    for (const updateChannel of ['brew', 'packaged']) {
      const ctrl = createVersionCheckController({
        fetchVersion: async () => ({ currentVersion: '1.0.0', latestTag: '1.1.0', updateAvailable: true, checkStatus: 'ok', updateChannel, isShallowRepository: true }),
        onState: (s) => states.push(s.badge),
        onShallow: (v) => shallow.push(v),
      });
      await ctrl.refresh();
      ctrl.stop();
    }
    expect(states).toEqual(['brew-available', 'app-pending']);
    expect(shallow).toEqual([false, false]);
  });

  it('app-pending 배지는 새 버전과 "앱에서 업데이트", 클릭해도 아무것도 하지 않는다', () => {
    const html = renderToStaticMarkup(
      <UpdateBadge state="app-pending" currentVersion="1.0.0" latestTag="v1.1.0" onOpen={() => {}} />,
    );
    expect(html).toContain('update-badge--app-pending');
    expect(html).toContain('New v1.1.0 · update in the app');
  });

  it('데스크톱 앱 안에서 앱이 제안하면 [업데이트] 배지, 누르면 앱에 설치·다시 시작을 요청한다', async () => {
    ensureDom();
    const apply = vi.fn(async () => true);
    let push: ((s: unknown) => void) | null = null;
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      update: {
        getState: async () => ({ available: true, version: '1.1.0', installing: false }),
        apply,
        onState: (cb: (s: unknown) => void) => { push = cb; return () => { push = null; }; },
      },
    };
    const onOpen = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<UpdateBadge state="app-pending" currentVersion="1.0.0" latestTag="v1.1.0" onOpen={onOpen} />);
    });
    const btn = host.querySelector('button')!;
    expect(btn.className).toContain('update-badge--app-update');
    expect(btn.textContent).toContain('Update available · v1.1.0');
    await act(async () => { btn.click(); });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    // 설치가 시작되면 앱이 상태를 보낸다 → 업데이트 중
    await act(async () => { push?.({ available: true, version: '1.1.0', installing: true }); });
    expect(host.querySelector('button')!.className).toContain('update-badge--app-updating');
    act(() => root.unmount());
    host.remove();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('brew-available 배지는 새 버전과 brew 명령을 보이고, 클릭하면 명령을 복사한다(모달 아님)', async () => {
    const html = renderToStaticMarkup(
      <UpdateBadge state="brew-available" currentVersion="1.0.0" latestTag="v1.1.0" onOpen={() => {}} />,
    );
    expect(html).toContain('update-badge--brew-available');
    expect(html).toContain('New v1.1.0 · brew upgrade spyglass');

    const writeText = vi.fn(async () => {});
    Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText }, configurable: true });
    const onOpen = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<UpdateBadge state="brew-available" currentVersion="1.0.0" latestTag="v1.1.0" onOpen={onOpen} />);
    });
    await act(async () => {
      (host.querySelector('button') as HTMLButtonElement).click();
    });
    expect(writeText).toHaveBeenCalledWith(BREW_UPGRADE_COMMAND);
    expect(onOpen).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    host.remove();
  });
});
