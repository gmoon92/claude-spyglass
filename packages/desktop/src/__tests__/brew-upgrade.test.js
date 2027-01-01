/**
 * brew-upgrade.test.js — `brew upgrade` 가 spyglass tap 을 새로 받아 오게 하는지(데스크톱 자동 업데이트 재시도 버그).
 *
 * 왜: brew 는 upgrade 전 자동 갱신(`brew update`)을 마지막 갱신 뒤 HOMEBREW_AUTO_UPDATE_SECS(기본 86400초 = 24시간)가
 *   지나야 한다(Homebrew Library/Homebrew/utils/auto-update.sh). spyglass tap 은 git tap 이라 이 갱신 때만 새 버전을 안다.
 *   그래서 릴리스가 tap 보다 먼저 생기면 앱이 다시 시도해도 하루 가까이 no-op 이다(실측 ~23시간 정체).
 *   업그레이드 명령에만 짧은 주기(TAP_AUTO_UPDATE_SECS)를 줘서 tap 을 새로 받게 한다. brew 는 실제로 실행하지 않는다.
 */

import { describe, expect, it } from 'bun:test';
import { upgradeWithBrew, upgradeServerWithBrew, fetchTapCaskVersion, CASK_FULL_NAME, FORMULA_FULL_NAME, TAP_AUTO_UPDATE_SECS } from '../main/brew-upgrade.js';

function fakeExec(calls, fail = false, stdout = 'out', stderr = '') {
  return (file, args, opts, cb) => {
    calls.push({ file, args, env: opts.env });
    cb(fail ? new Error('boom') : null, stdout, stderr);
  };
}

describe('upgradeWithBrew', () => {
  it('cask 업그레이드에 tap 자동 갱신 주기를 짧게 준다', async () => {
    const calls = [];
    const res = await upgradeWithBrew('/opt/homebrew/bin/brew', { execFileImpl: fakeExec(calls) });
    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(['upgrade', '--cask', CASK_FULL_NAME]);
    expect(calls[0].env.HOMEBREW_AUTO_UPDATE_SECS).toBe(String(TAP_AUTO_UPDATE_SECS));
    expect(TAP_AUTO_UPDATE_SECS).toBeLessThan(86400);
    expect(calls[0].env.NONINTERACTIVE).toBe('1');
  });

  it('실패해도 throw 하지 않고 ok=false', async () => {
    const res = await upgradeWithBrew('/opt/homebrew/bin/brew', { execFileImpl: fakeExec([], true) });
    expect(res.ok).toBe(false);
  });

  it('brew 가 없으면 실행하지 않는다', async () => {
    const calls = [];
    const res = await upgradeWithBrew(null, { execFileImpl: fakeExec(calls) });
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('upgradeServerWithBrew', () => {
  it('서버 formula 업그레이드도 tap 을 새로 받는다(restart 는 갱신 주기와 무관)', async () => {
    const calls = [];
    await upgradeServerWithBrew('/opt/homebrew/bin/brew', { execFileImpl: fakeExec(calls) });
    expect(calls.map((c) => c.args)).toEqual([['upgrade', FORMULA_FULL_NAME], ['services', 'restart', 'spyglass']]);
    expect(calls[0].env.HOMEBREW_AUTO_UPDATE_SECS).toBe(String(TAP_AUTO_UPDATE_SECS));
  });
});

describe('fetchTapCaskVersion — tap 이 아는 새 버전(설치·재시작 없이 확인만)', () => {
  const BREW = '/opt/homebrew/bin/brew';

  it('brew outdated --cask --json=v2 로 tap 을 새로 받아 current_version 을 읽는다', async () => {
    const calls = [];
    const out = JSON.stringify({ formulae: [], casks: [{ name: 'spyglass-app', installed_versions: ['4.15.0'], current_version: '4.16.0' }] });
    // 진짜 brew 는 새 버전이 있으면 목록을 내고도 1 로 끝난다.
    const res = await fetchTapCaskVersion(BREW, { execFileImpl: fakeExec(calls, true, out) });
    expect(res).toEqual({ ok: true, version: '4.16.0' });
    expect(calls[0].args).toEqual(['outdated', '--cask', '--json=v2', CASK_FULL_NAME]);
    expect(calls[0].env.HOMEBREW_AUTO_UPDATE_SECS).toBe(String(TAP_AUTO_UPDATE_SECS));
  });

  it('앞의 갱신 안내와 stderr 의 경고가 섞여도 읽는다', async () => {
    const out = `==> Auto-updated Homebrew!\n${JSON.stringify({ formulae: [], casks: [{ name: 'spyglass-app', current_version: '4.16.0' }] })}\n`;
    expect(await fetchTapCaskVersion(BREW, { execFileImpl: fakeExec([], true, out, 'Warning: 다른 tap 을 못 받았다') })).toEqual({ ok: true, version: '4.16.0' });
  });

  it('목록에 없으면(설치판이 tap 과 같음) version null', async () => {
    const out = JSON.stringify({ formulae: [], casks: [] });
    expect(await fetchTapCaskVersion(BREW, { execFileImpl: fakeExec([], false, out) })).toEqual({ ok: true, version: null });
  });

  it('brew 실패·이상한 출력이면 ok=false', async () => {
    expect((await fetchTapCaskVersion(BREW, { execFileImpl: fakeExec([], true) })).ok).toBe(false);
    expect((await fetchTapCaskVersion(BREW, { execFileImpl: fakeExec([], true, '', 'Error: Refusing to load cask from untrusted tap') })).ok).toBe(false);
    expect((await fetchTapCaskVersion(BREW, { execFileImpl: fakeExec([], false, 'not json') })).ok).toBe(false);
    expect((await fetchTapCaskVersion(null)).ok).toBe(false);
  });
});
