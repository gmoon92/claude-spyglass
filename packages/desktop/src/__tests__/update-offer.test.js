/**
 * update-offer.test.js — 앱이 화면에 보내는 업데이트 상태(계약 packages/types/src/update.ts UpdateInfo, 4.17.0).
 *
 * 사용자 요구: 새 버전이 있으면 "업데이트가 있습니다" 확인 창 하나. [나중에] 면 배지 "업데이트 있음" 만 남고, [지금 업데이트] 면
 *   설치하고 자동으로 다시 시작한다. "설치됨 · 재시작 필요" 같은 중간 상태를 보이지 않는다(기획 update-flow-plan.md 3·5절).
 *
 * 단정:
 *   - 상태는 UpdateInfo 모양(모든 필드가 늘 있다, 없으면 null). 버전은 태그 모양('v4.17.0').
 *   - 앱 업데이트와 붙은 brew services 서버 맞추기는 제안 하나로 합친다(M5) — 둘 다 해야 하면 plan 에 둘 다.
 *   - 디스크 번들이 이미 새 버전이면(M4) 같은 'available' + pending 'installed' — 다시 시작만.
 *   - DMG 직접 설치는 action 'download' + downloadUrl.
 *   - tap 이 아직 모르면 state 'none' + blocked 'tap-not-ready'(보이지 않는다, M7).
 *   - 진행 중이면 'installing' + phase, 실패면 'failed' + failure(이유·출력 끝 40줄).
 *   - 옛 화면(4.16.x 웹)이 읽던 available·installing 도 당분간 같이 싣는다.
 *   - 알림은 버전마다 한 번. 메뉴 항목은 하나.
 */

import { describe, expect, it } from 'bun:test';
import { createUpdateOffer, updateMenuLabel } from '../main/update-offer.js';
import { isTapReady } from '../main/update-retry.js';

const RUNNING = '4.16.0';
const make = () => createUpdateOffer({ runningVersion: () => RUNNING });
const appOffer = (version = '4.17.0', kind = 'install') => ({ version, kind, html_url: `https://example.invalid/v${version}` });
const CASK_CMD = 'brew upgrade --cask gmoon92/spyglass/spyglass-app';
const SERVER_CMD = 'brew upgrade gmoon92/spyglass/spyglass && brew services restart spyglass';

describe('createUpdateOffer — 화면 상태는 UpdateInfo 모양', () => {
  it('처음에는 none — 모든 필드가 있다', () => {
    expect(make().rendererState()).toEqual({
      state: 'none', version: null, current: 'v4.16.0', action: null, command: null, downloadUrl: null,
      pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
      available: false, installing: false,
    });
  });

  it('앱 새 버전 — available · action app · 태그 모양 버전 · cask 명령 · 릴리스 링크', () => {
    const o = make();
    o.set(appOffer('4.17.0'));
    expect(o.rendererState()).toMatchObject({
      state: 'available', version: 'v4.17.0', current: 'v4.16.0', action: 'app', command: CASK_CMD,
      downloadUrl: null, pending: null, releaseUrl: 'https://example.invalid/v4.17.0', available: true, installing: false,
    });
    expect(o.plan()).toEqual({ version: '4.17.0', cask: true, formula: false, relaunch: true, download: null });
  });

  it('앱 새 버전 + 붙은 brew 서버가 옛 버전 — 제안 하나, 앱과 서버를 함께 올린다(M5)', () => {
    const o = make();
    o.setServer({ version: '4.16.0' });
    o.set(appOffer('4.17.0'));
    expect(o.plan()).toEqual({ version: '4.17.0', cask: true, formula: true, relaunch: true, download: null });
    expect(o.rendererState().command).toBe(`${CASK_CMD} && ${SERVER_CMD}`);
  });

  it('앱은 최신인데 붙은 brew 서버만 옛 버전 — 서버를 앱 버전으로(앱은 다시 열지 않는다)', () => {
    const o = make();
    o.setServer({ version: '4.15.0' });
    expect(o.plan()).toEqual({ version: '4.16.0', cask: false, formula: true, relaunch: false, download: null });
    expect(o.rendererState()).toMatchObject({
      state: 'available', version: 'v4.16.0', current: 'v4.15.0', action: 'app', command: SERVER_CMD, pending: null,
      releaseUrl: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.16.0',
    });
  });

  it('붙은 brew 서버가 앱과 같거나 새 버전이면 제안 없음', () => {
    const o = make();
    o.setServer({ version: '4.16.0' });
    expect(o.rendererState().state).toBe('none');
    o.setServer({ version: '4.17.0' });
    expect(o.plan()).toBeNull();
  });

  it('디스크 번들이 이미 새 버전(M4) — 같은 available, pending installed, 명령 없음', () => {
    const o = make();
    o.set(appOffer('4.17.0', 'restart'));
    expect(o.plan()).toEqual({ version: '4.17.0', cask: false, formula: false, relaunch: true, download: null });
    expect(o.rendererState()).toMatchObject({ state: 'available', action: 'app', pending: 'installed', command: null });
  });

  it('DMG 직접 설치 — action download + downloadUrl', () => {
    const o = make();
    o.set(appOffer('4.17.0', 'download'));
    expect(o.plan()).toEqual({ version: '4.17.0', cask: false, formula: false, relaunch: false, download: 'https://example.invalid/v4.17.0' });
    expect(o.rendererState()).toMatchObject({
      state: 'available', action: 'download', downloadUrl: 'https://example.invalid/v4.17.0', command: null, available: false,
    });
  });

  it('tap 이 아직 모르면 none + blocked(보이지 않는다)', () => {
    const o = make();
    o.setBlocked('tap-not-ready');
    expect(o.rendererState()).toMatchObject({ state: 'none', version: null, blocked: 'tap-not-ready' });
  });

  it('진행 중이면 installing + phase, 실패면 failed + 이유·출력 끝 40줄', () => {
    const o = make();
    o.set(appOffer('4.17.0'));
    o.setPhase('install');
    expect(o.rendererState()).toMatchObject({ state: 'installing', phase: 'install', installing: true });
    o.setPhase(null);
    const out = Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join('\n');
    o.setFailure('brew-failed', out);
    const s = o.rendererState();
    expect(s.state).toBe('failed');
    expect(s.failure.reason).toBe('brew-failed');
    expect(s.failure.log).toHaveLength(40);
    expect(s.failure.log[0]).toBe('line 11');
    expect(s.failure.log.at(-1)).toBe('line 50');
    o.setFailure(null);
    expect(o.rendererState().state).toBe('available');
  });

  it('활성 세션 수를 싣는다(확인 창 주의 띠)', () => {
    const o = make();
    o.set(appOffer());
    o.setActiveSessions(3);
    expect(o.rendererState().activeSessions).toBe(3);
  });

  it('바뀔 때마다 구독자에 새 상태를 보내고, 같은 제안을 다시 기록하면 보내지 않는다', () => {
    const o = make();
    const seen = [];
    const off = o.subscribe((s) => seen.push(s.state));
    expect(o.set(appOffer())).toBe(true);
    expect(o.set(appOffer())).toBe(false);
    o.setPhase('install');
    off();
    o.setPhase(null);
    expect(seen).toEqual(['available', 'installing']);
  });

  it('알림은 버전마다 한 번', () => {
    const o = make();
    expect(o.shouldNotify('4.17.0')).toBe(true);
    expect(o.shouldNotify('4.17.0')).toBe(false);
    expect(o.shouldNotify('4.17.1')).toBe(true);
  });
});

describe('updateMenuLabel — 메뉴 항목 하나', () => {
  it('제안이 있으면 "v{버전} 로 업데이트…"(누르면 확인 창)', () => {
    const o = make();
    o.set(appOffer('4.17.0'));
    expect(updateMenuLabel(o.plan(), 'ko')).toBe('v4.17.0 로 업데이트…');
    const s = make();
    s.setServer({ version: '4.15.0' });
    expect(updateMenuLabel(s.plan(), 'en')).toBe('Update to v4.16.0…');
  });
  it('없으면 null(메뉴 항목 없음)', () => {
    expect(updateMenuLabel(null)).toBeNull();
  });
});

describe('isTapReady', () => {
  it('tap 이 아는 버전이 최신 이상이면 준비됨', () => {
    expect(isTapReady('4.16.0', 'v4.16.0')).toBe(true);
    expect(isTapReady('4.16.1', '4.16.0')).toBe(true);
  });
  it('tap 이 옛 버전이거나 모르면 준비 안 됨', () => {
    expect(isTapReady('4.15.0', '4.16.0')).toBe(false);
    expect(isTapReady(null, '4.16.0')).toBe(false);
  });
});
