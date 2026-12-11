/**
 * server-version.test.js — 앱이 붙은 서버를 어떻게 할지(decideServerAction).
 *
 *  - 같은 버전·같은 번들이면 그대로(ok), 버전이 다르면 채널로 나눈다(packaged 교체, brew 알림, git 그대로).
 *  - 5.1 C2: 앱 번들 서버가 다른 번들 경로에서 떴으면(앱을 옮김) 같은 버전이어도 교체 — 옛 경로를 지켜보는 서버는
 *    120초 뒤 스스로 내려가므로 붙으면 기록이 끊긴다. 서버가 번들 경로를 모르면(옛 서버) 지금처럼 버전만 본다.
 */
import { describe, expect, it } from 'bun:test';
import { appBundlePath, decideServerAction } from '../main/server-version.js';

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
  it('appBundlePath — Resources 에서 두 단계 위(…/X.app)', () => {
    expect(appBundlePath('/Applications/가나다.app/Contents/Resources')).toBe('/Applications/가나다.app');
  });
});
