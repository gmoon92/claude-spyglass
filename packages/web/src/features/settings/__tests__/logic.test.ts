/**
 * logic.test.ts — 설정 API 응답 판정 순수함수(설치 성공 판정)
 */
import { describe, it, expect } from 'vitest';
import { isInstallSuccess } from '../logic';

describe('isInstallSuccess (settings-view.js:989)', () => {
  it('installed / already-installed → true', () => {
    expect(isInstallSuccess('installed')).toBe(true);
    expect(isInstallSuccess('already-installed')).toBe(true);
  });
  it('failed → false', () => expect(isInstallSuccess('failed')).toBe(false));
});
