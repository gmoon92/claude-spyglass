/**
 * server-version.test.js — 앱이 붙은 서버를 어떻게 할지(decideServerAction).
 *
 *  - 같은 버전·같은 번들이면 그대로(ok), 버전이 다르면 채널로 나눈다(packaged 교체, brew 알림, git 그대로).
 *  - 5.1 C2: 앱 번들 서버가 다른 번들 경로에서 떴으면(앱을 옮김) 같은 버전이어도 교체 — 옛 경로를 지켜보는 서버는
 *    120초 뒤 스스로 내려가므로 붙으면 기록이 끊긴다. 서버가 번들 경로를 모르면(옛 서버) 지금처럼 버전만 본다.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appBundlePath, decideServerAction } from '../main/server-version.js';

const TMP = mkdtempSync(path.join(tmpdir(), 'spyglass-server-version-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const TL = (uuid) => `/private/var/folders/ab/cd/T/AppTranslocation/${uuid}/d/Spyglass.app`;

const packaged = (version = '5.1.0') => ({ version, channel: 'packaged' });

describe('decideServerAction', () => {
  it('버전 비교(기존)', () => {
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0' })).toBe('ok');
    expect(decideServerAction({ server: packaged('5.0.3'), appVersion: '5.1.0' })).toBe('replace');
    expect(decideServerAction({ server: { version: '5.0.3', channel: 'brew' }, appVersion: '5.1.0' })).toBe('brew');
    expect(decideServerAction({ server: { version: '5.0.3', channel: 'git' }, appVersion: '5.1.0' })).toBe('leave');
    expect(decideServerAction({ server: null, appVersion: '5.1.0' })).toBe('leave');
  });
  it('C2 — 같은 버전이어도 서버의 번들 경로가 앱과 다르면 교체(앱을 옮김)', () => {
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: '/Users/a/Downloads/X.app', appBundle: '/Applications/X.app' })).toBe('replace');
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: '/Applications/X.app', appBundle: '/Applications/X.app' })).toBe('ok');
    // 서버가 번들 경로를 모름(옛 서버) — 버전만 본다
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: null, appBundle: '/Applications/X.app' })).toBe('ok');
    // brew·개발 서버는 번들 경로가 달라도 건드리지 않는다
    expect(decideServerAction({ server: { version: '5.1.0', channel: 'brew' }, appVersion: '5.1.0', serverBundle: '/x.app', appBundle: '/y.app' })).toBe('ok');
  });
  it('appBundlePath — Resources 에서 두 단계 위(…/X.app), 없는 경로면 그 문자열 그대로', () => {
    expect(appBundlePath('/Applications/가나다.app/Contents/Resources')).toBe('/Applications/가나다.app');
  });
  it('App Translocation — 임시 경로면 번들 경로 없음(감시·기록 안 함), 다른 UUID 로 두 번 열어도 교체하지 않는다', () => {
    expect(appBundlePath(`${TL('AAAA')}/Contents/Resources`)).toBeNull();
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: TL('AAAA'), appBundle: TL('BBBB') })).toBe('ok');
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: TL('AAAA'), appBundle: '/Applications/Spyglass.app' })).toBe('ok');
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: '/Applications/Spyglass.app', appBundle: null })).toBe('ok');
  });
  it('realpath 로 비교 — 심볼릭 링크로 가리킨 같은 번들은 교체하지 않는다', () => {
    const real = path.join(TMP, 'Real', 'Spyglass.app');
    mkdirSync(path.join(real, 'Contents', 'Resources'), { recursive: true });
    symlinkSync(path.join(TMP, 'Real'), path.join(TMP, 'Link'));
    const viaLink = path.join(TMP, 'Link', 'Spyglass.app');
    expect(decideServerAction({ server: packaged(), appVersion: '5.1.0', serverBundle: viaLink, appBundle: real })).toBe('ok');
    expect(appBundlePath(path.join(viaLink, 'Contents', 'Resources'))).toBe(appBundlePath(path.join(real, 'Contents', 'Resources')));
  });
});
