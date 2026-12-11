/**
 * app-bundle-watch — 앱이 띄운 서버가 자기 앱 번들이 지워지면 스스로 내려간다(5.1 C2, dev-plan-417 0-3 R1).
 *
 * 재현한 문제: cask 로 앱을 지워도 앱이 띄운 서버(앱 종료와 무관하게 돈다, 5.0.2)가 고아로 남았다.
 * 결정(개발 대장): 앱이 띄운 서버(SPYGLASS_APP_BUNDLE 주입)만 번들 경로를 주기적으로 보고, 없음이 120초 이상 이어지면
 *   정상 종료(SIGTERM 과 같은 닫기 순서). 업그레이드는 번들이 수 초 안에 다시 생기므로 끊기지 않는다.
 * 번들은 임시 폴더로 흉내 낸다 — 지우기 / 120초 안에 되살리기. 시계는 주입(진짜 120초를 기다리지 않는다).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_BUNDLE_GRACE_MS, createAppBundleWatch, startAppBundleWatch } from '../app-bundle-watch';

let dir: string;
let bundle: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-bundle-watch-'));
  bundle = join(dir, 'Spyglass.app');
  mkdirSync(join(bundle, 'Contents'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('createAppBundleWatch — 번들이 사라진 채 120초', () => {
  it('지우면 120초 유예 뒤에 한 번만 내려간다', () => {
    let gone = 0;
    const w = createAppBundleWatch({ bundlePath: bundle, onGone: () => { gone++; } });
    expect(APP_BUNDLE_GRACE_MS).toBe(120_000);
    w.check(0);
    rmSync(bundle, { recursive: true, force: true });
    w.check(15_000);                 // 처음 본 없음 — 유예 시작
    w.check(15_000 + 119_999);
    expect(gone).toBe(0);
    w.check(15_000 + 120_000);
    expect(gone).toBe(1);
    w.check(15_000 + 200_000);       // 이미 내려가는 중 — 다시 부르지 않는다
    expect(gone).toBe(1);
  });

  it('업그레이드 — 120초 안에 번들이 되살아나면 내려가지 않고 유예를 처음부터 다시 잰다', () => {
    let gone = 0;
    const w = createAppBundleWatch({ bundlePath: bundle, onGone: () => { gone++; } });
    rmSync(bundle, { recursive: true, force: true });
    w.check(0);
    mkdirSync(join(bundle, 'Contents'), { recursive: true }); // 새 판이 같은 자리에
    w.check(5_000);
    rmSync(bundle, { recursive: true, force: true });          // 그 뒤 다시 사라져도 유예는 새로
    w.check(100_000);
    w.check(219_999);
    expect(gone).toBe(0);
    w.check(220_000);
    expect(gone).toBe(1);
  });
});

describe('startAppBundleWatch — 앱이 띄운 서버만', () => {
  it('SPYGLASS_APP_BUNDLE 이 없으면(brew·CLI·개발 서버) 지켜보지 않는다', () => {
    expect(startAppBundleWatch({}, { onGone: () => {} })).toBeNull();
    expect(startAppBundleWatch({ SPYGLASS_APP_BUNDLE: '' }, { onGone: () => {} })).toBeNull();
  });
  it('App Translocation 임시 경로(/AppTranslocation/)면 지켜보지 않는다 — 앱을 끄면 마운트가 풀려 사라진 것으로 보이므로', () => {
    const translocated = '/private/var/folders/ab/cd/T/AppTranslocation/0A1B2C3D-0000-1111-2222-333344445555/d/Spyglass.app';
    expect(startAppBundleWatch({ SPYGLASS_APP_BUNDLE: translocated }, { onGone: () => {} })).toBeNull();
  });
  it('있으면 주기 확인을 시작하고 멈출 수 있다', () => {
    const stop = startAppBundleWatch({ SPYGLASS_APP_BUNDLE: bundle }, { onGone: () => {}, intervalMs: 60_000 });
    expect(typeof stop).toBe('function');
    stop!();
  });
});
