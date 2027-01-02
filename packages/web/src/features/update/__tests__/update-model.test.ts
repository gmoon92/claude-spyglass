/**
 * 업데이트 화면 판정 — update-flow-plan 3·4·5절 + 계약(@spyglass/types UpdateInfo).
 * 핵심: 중간 상태(설치됨·재시작 필요)도 '업데이트 있음' 하나, 버전마다 한 번 자동으로 묻기, 앱 다리 우선.
 */
import { describe, expect, it } from 'vitest';
import type { UpdateInfo } from '@spyglass/types';
import {
  BREW_UPDATE_COMMAND, doneToShow, mergeDesktop, primaryKind, progressSteps, resolveBadge, resolveUpdateInfo, shouldAutoOpen,
} from '../update-model';

const base: UpdateInfo = {
  state: 'available', version: 'v4.16.2', current: 'v4.16.1', action: 'install-restart', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
};

describe('resolveUpdateInfo', () => {
  it('update 묶음이 있으면 그대로(빠진 필드는 null)', () => {
    const info = resolveUpdateInfo({ runningVersion: '4.16.1', update: { state: 'available', version: 'v4.16.2', action: 'restart', pending: 'installed' } });
    expect(info).toMatchObject({ state: 'available', version: 'v4.16.2', action: 'restart', pending: 'installed', current: 'v4.16.1', failure: null, done: null });
  });

  it('옛 서버: 채널별 action, 설치됨·재시작 필요도 available(restart)', () => {
    expect(resolveUpdateInfo({ currentVersion: '1.0.0', latestTag: 'v1.1.0', updateAvailable: true }))
      .toMatchObject({ state: 'available', version: 'v1.1.0', action: 'install-restart' });
    expect(resolveUpdateInfo({ currentVersion: '1.0.0', latestTag: 'v1.1.0', updateAvailable: true, updateChannel: 'brew' }))
      .toMatchObject({ action: 'command', command: BREW_UPDATE_COMMAND });
    expect(resolveUpdateInfo({ currentVersion: '1.0.0', latestTag: 'v1.1.0', updateAvailable: true, updateChannel: 'packaged' }).action).toBe('app');
    expect(resolveUpdateInfo({ currentVersion: '4.16.1', runningVersion: '4.15.0', restartRequired: true }))
      .toMatchObject({ state: 'available', version: 'v4.16.1', current: 'v4.15.0', action: 'restart', pending: 'installed' });
  });

  it('같은 버전·정보 없음·모르는 state 는 none', () => {
    expect(resolveUpdateInfo({ currentVersion: '1.1.0', latestTag: 'v1.1.0', updateAvailable: true }).state).toBe('none');
    expect(resolveUpdateInfo(null).state).toBe('none');
    expect(resolveUpdateInfo({ currentVersion: '1.0.0', update: { state: 'weird' } }).state).toBe('none');
  });
});

describe('mergeDesktop', () => {
  it('앱 다리의 새 모양이 서버보다 우선', () => {
    expect(mergeDesktop({ ...base, state: 'none' }, { ...base, action: 'app', version: 'v5.0.0' })).toMatchObject({ action: 'app', version: 'v5.0.0' });
  });
  it('끝난 것은 서버만 안다. 앱이 비워 보낸 값이 지우지 않는다', () => {
    const done = { from: 'v5.8.2', to: 'v5.9.0', at: 1 };
    expect(mergeDesktop({ ...base, state: 'none', done }, { ...base, state: 'none' }).done).toEqual(done);
  });
  it('옛 모양: installing·available', () => {
    expect(mergeDesktop(base, { available: false, version: '5.0.0', installing: true })).toMatchObject({ state: 'installing', phase: 'install', version: 'v5.0.0' });
    expect(mergeDesktop({ ...base, state: 'none' }, { available: true, version: 'v5.0.0', installing: false })).toMatchObject({ state: 'available', action: 'app' });
    expect(mergeDesktop(base, { available: false, version: null, installing: false })).toBe(base);
    expect(mergeDesktop(base, null)).toBe(base);
  });
});

describe('resolveBadge — 배지는 업데이트 상태 둘만', () => {
  it('available·failed → update, installing → updating', () => {
    expect(resolveBadge(base)).toBe('update');
    expect(resolveBadge({ ...base, state: 'failed', failure: { reason: 'brew-failed', log: [] } })).toBe('update');
    expect(resolveBadge({ ...base, state: 'installing', phase: 'restart' })).toBe('updating');
  });
  it('업데이트 없음 → 확인 상태로', () => {
    const none = { ...base, state: 'none' as const, version: null, action: null };
    expect(resolveBadge(none, 'ok')).toBe('latest');
    expect(resolveBadge(none, 'failed')).toBe('check-failed');
    expect(resolveBadge(none, 'pending')).toBe('loading');
    expect(resolveBadge({ ...none, current: '' }, 'ok')).toBe('loading');
  });
});

describe('primaryKind', () => {
  it('설치 방식별 주 버튼', () => {
    expect(primaryKind(base, false)).toBe('update');
    expect(primaryKind({ ...base, action: 'restart' }, false)).toBe('update');
    expect(primaryKind({ ...base, action: 'app', command: 'brew upgrade --cask spyglass-app' }, true)).toBe('app');
    expect(primaryKind({ ...base, action: 'app', command: 'brew upgrade --cask spyglass-app' }, false)).toBe('copy');
    expect(primaryKind({ ...base, action: 'app' }, false)).toBe('none');
    expect(primaryKind({ ...base, action: 'command', command: 'x' }, false)).toBe('copy');
    expect(primaryKind({ ...base, action: 'download', downloadUrl: 'https://x' }, true)).toBe('download');
  });
});

describe('shouldAutoOpen — 버전마다 한 번', () => {
  it('물어본 적 없는 버전만', () => {
    expect(shouldAutoOpen(base, null)).toBe(true);
    expect(shouldAutoOpen(base, 'v4.16.1')).toBe(true);
    expect(shouldAutoOpen(base, '4.16.2')).toBe(false);
    expect(shouldAutoOpen(base, undefined)).toBe(false); // 기록을 아직 못 읽음
    expect(shouldAutoOpen({ ...base, state: 'installing' }, null)).toBe(false);
  });
});

describe('doneToShow — 완료 띠는 한 번', () => {
  const done = { from: 'v4.16.1', to: 'v4.16.2', at: 1 };
  it('done 이 있고 그 버전 띠를 안 닫았으면', () => {
    expect(doneToShow({ ...base, done }, null)).toEqual(done);
    expect(doneToShow({ ...base, done }, 'v4.16.2')).toBeNull();
    expect(doneToShow({ ...base, done }, undefined)).toBeNull();
    expect(doneToShow(base, null)).toBeNull();
  });
});

describe('progressSteps', () => {
  it('이미 설치된 경우는 다시 시작만', () => {
    expect(progressSteps(base)).toEqual(['download', 'install', 'restart']);
    expect(progressSteps({ ...base, pending: 'migration' })).toEqual(['restart']);
  });
});
