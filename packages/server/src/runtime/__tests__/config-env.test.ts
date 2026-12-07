/**
 * config-env.test.ts — 환경변수 별칭 해소 + loopback 판정 가드 (P2.1)
 *
 * 배경:
 *   구버전은 오타 `SPGLASS_*` 를 썼다. 정상 철자 `SPYGLASS_*` 로 옮기되 기존 설정이
 *   조용히 기본값으로 폴백하지 않도록 별칭으로 함께 읽는다(신철자 우선). non-loopback
 *   바인딩은 경고 대상이다.
 *
 *   우선순위(신철자 env > 설정 파일 > 구철자 env > 기본값)와 isNonLoopbackHost 를 검증한다.
 */

import { describe, it, expect, afterEach } from 'bun:test';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { resetSettingsCacheForTests, settingsFilePath } from '@spyglass/types';
import { withLegacyAlias, isNonLoopbackHost, LOOPBACK_HOSTS } from '../config';

describe('withLegacyAlias — 신철자 env > 설정 파일 > 구철자 env > 기본값 (P2.1)', () => {
  afterEach(() => {
    delete process.env.SPYGLASS_HOST;
    delete process.env.SPGLASS_HOST;
    rmSync(settingsFilePath(), { force: true });
    resetSettingsCacheForTests();
  });
  const file = (text: string) => {
    mkdirSync(dirname(settingsFilePath()), { recursive: true });
    writeFileSync(settingsFilePath(), text);
    resetSettingsCacheForTests();
  };

  it('아무것도 없으면 기본값', () => {
    expect(withLegacyAlias('SPYGLASS_HOST')).toBe('127.0.0.1');
  });

  it('구철자 env 만 있으면 그것(조용히 기본값으로 떨어지지 않음)', () => {
    process.env.SPGLASS_HOST = '0.0.0.0';
    expect(withLegacyAlias('SPYGLASS_HOST')).toBe('0.0.0.0');
  });

  it('설정 파일이 구철자 env 보다 우선', () => {
    process.env.SPGLASS_HOST = '0.0.0.0';
    file('SPYGLASS_HOST=10.0.0.1\n');
    expect(withLegacyAlias('SPYGLASS_HOST')).toBe('10.0.0.1');
  });

  it('신철자 env 가 가장 우선', () => {
    process.env.SPGLASS_HOST = '0.0.0.0';
    file('SPYGLASS_HOST=10.0.0.1\n');
    process.env.SPYGLASS_HOST = '192.168.0.1';
    expect(withLegacyAlias('SPYGLASS_HOST')).toBe('192.168.0.1');
  });
});

describe('isNonLoopbackHost — loopback 판정 (P2.1)', () => {
  it('loopback 주소는 non-loopback 이 아님', () => {
    for (const h of LOOPBACK_HOSTS) {
      expect(isNonLoopbackHost(h)).toBe(false);
    }
  });

  it('외부 바인딩 주소는 non-loopback 으로 판정', () => {
    for (const h of ['0.0.0.0', '::', '192.168.0.10', '10.0.0.1', 'example.com']) {
      expect(isNonLoopbackHost(h)).toBe(true);
    }
  });
});
