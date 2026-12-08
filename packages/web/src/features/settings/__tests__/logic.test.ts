/**
 * logic.test.ts — 설정 API 응답 판정 순수함수(셸 정규화·설치 성공 판정)
 */
import { describe, it, expect } from 'vitest';
import { isInstallSuccess, snippetShell } from '../logic';

describe('snippetShell (settings-view.js:1177)', () => {
  it('auto → zsh', () => expect(snippetShell('auto')).toBe('zsh'));
  it('명시 셸 그대로', () => {
    expect(snippetShell('bash')).toBe('bash');
    expect(snippetShell('fish')).toBe('fish');
  });
});

describe('isInstallSuccess (settings-view.js:989)', () => {
  it('installed / already-installed → true', () => {
    expect(isInstallSuccess('installed')).toBe(true);
    expect(isInstallSuccess('already-installed')).toBe(true);
  });
  it('failed → false', () => expect(isInstallSuccess('failed')).toBe(false));
});
