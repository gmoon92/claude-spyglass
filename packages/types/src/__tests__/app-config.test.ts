/**
 * app-config.test — 도메인 설정 객체(config / configDefaults / configRaw) 검증.
 *
 *  - 모든 도메인·키가 camelCase 속성으로 생기고, 값 종류(int/flag/list/string)대로 바뀐다.
 *  - 우선순위는 로더와 같다(환경변수 > application.yml > 기본값) — 읽을 때마다 해석하므로 바로 반영된다.
 *  - int 가 정수가 아니면 선언 기본값, configRaw 는 변환 전 문자열 그대로.
 *  - 새 키는 기본 application.yml 에 주석 기본값·한국어 설명으로 나가고, 옛 이름이 없으면 "예전 이름" 을 적지 않는다.
 *
 * 격리: 테스트마다 SPYGLASS_HOME 을 새 임시 폴더로 주입한다(preload 의 HOME 격리와 별개로 한 번 더).
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CONFIG_PROPERTIES, config, configDefaults, configFilePath, configRaw, renderConfigTemplate, resetConfigCache } from '../config';

const TOUCHED_ENV = [
  'SPYGLASS_RETENTION_DAYS', 'SPYGLASS_STORAGE_RETENTION_DAYS', 'SPYGLASS_DIAG_RAW_SSE', 'SPYGLASS_LEGACY_PORTS',
  'SPYGLASS_ARCHIVE_DAYS', 'SPYGLASS_GRAPH_INSTALL_TIMEOUT_SECONDS', 'SPYGLASS_TUI_ALL_PROJECTS',
];
const originalHome = process.env.SPYGLASS_HOME;

beforeEach(() => {
  process.env.SPYGLASS_HOME = mkdtempSync(join(tmpdir(), 'spyglass-app-config-test-'));
  resetConfigCache();
});

afterEach(() => {
  for (const k of TOUCHED_ENV) delete process.env[k];
  if (originalHome === undefined) delete process.env.SPYGLASS_HOME;
  else process.env.SPYGLASS_HOME = originalHome;
  resetConfigCache();
});

function writeYml(text: string): void {
  mkdirSync(dirname(configFilePath()), { recursive: true });
  writeFileSync(configFilePath(), text);
  resetConfigCache();
}

describe('config 객체 모양', () => {
  test('모든 항목이 도메인 아래 camelCase 속성으로 있다', () => {
    const camel = (s: string) => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    for (const p of CONFIG_PROPERTIES) {
      const view = (config as unknown as Record<string, Record<string, unknown>>)[camel(p.domain)];
      expect(view).toBeDefined();
      expect(Object.keys(view)).toContain(camel(p.name));
    }
  });

  test('기본값 — 종류대로 바뀐다', () => {
    expect(config.server.port).toBe(45277);
    expect(config.server.legacyPorts).toEqual(['9999']);
    expect(config.storage.retentionDays).toBe(30);
    expect(config.storage.archiveDays).toBe(7);
    expect(config.graph.installTimeoutSeconds).toBe(180);
    expect(config.release.updateCheckIntervalMinutes).toBe(60);
    expect(config.logging.diagRawSse).toBe(false);
    expect(config.tui.apiUrl).toBeUndefined();
    expect(configDefaults.storage.summaryRetentionDays).toBe(365);
  });
});

describe('해석', () => {
  test('환경변수 > application.yml > 기본값, 읽을 때마다 반영', () => {
    expect(config.storage.retentionDays).toBe(30);
    writeYml('spyglass:\n  storage:\n    retention-days: 45\n');
    expect(config.storage.retentionDays).toBe(45);
    process.env.SPYGLASS_RETENTION_DAYS = '50';
    expect(config.storage.retentionDays).toBe(50);
    process.env.SPYGLASS_STORAGE_RETENTION_DAYS = '60';
    expect(config.storage.retentionDays).toBe(60);
    expect(configDefaults.storage.retentionDays).toBe(30);
  });

  test('int 가 정수가 아니면 선언 기본값, configRaw 는 원문', () => {
    process.env.SPYGLASS_ARCHIVE_DAYS = 'abc';
    expect(config.storage.archiveDays).toBe(7);
    expect(configRaw.storage.archiveDays).toBe('abc');
    process.env.SPYGLASS_ARCHIVE_DAYS = '';
    expect(configRaw.storage.archiveDays).toBe('');
  });

  test('flag — yml 의 true 와 환경변수 1/on 을 모두 켜짐으로', () => {
    writeYml('spyglass:\n  logging:\n    diag-raw-sse: true\n');
    expect(config.logging.diagRawSse).toBe(true);
    writeYml('spyglass:\n  logging:\n    diag-raw-sse: 0\n');
    expect(config.logging.diagRawSse).toBe(false);
    process.env.SPYGLASS_TUI_ALL_PROJECTS = 'on';
    expect(config.tui.allProjects).toBe(true);
  });

  test('list — 쉼표·공백 정리, 빈 값이면 빈 목록(끔), yml 목록도 받는다', () => {
    process.env.SPYGLASS_LEGACY_PORTS = ' 9999, 8888 ,';
    expect(config.server.legacyPorts).toEqual(['9999', '8888']);
    process.env.SPYGLASS_LEGACY_PORTS = '';
    expect(config.server.legacyPorts).toEqual([]);
    delete process.env.SPYGLASS_LEGACY_PORTS;
    writeYml('spyglass:\n  server:\n    legacy-ports: [9999, 7777]\n');
    expect(config.server.legacyPorts).toEqual(['9999', '7777']);
  });
});

describe('기본 application.yml', () => {
  test('새로 올린 키가 주석 기본값·설명과 함께 나가고, 옛 이름이 없으면 "예전 이름" 을 적지 않는다', () => {
    const text = renderConfigTemplate();
    expect(text).toContain('  graph:');
    expect(text).toContain('    # install-timeout-seconds: 180');
    expect(text).toContain('    # 환경변수: SPYGLASS_GRAPH_INSTALL_TIMEOUT_SECONDS\n');
    expect(text).toContain('    # update-check-interval-minutes: 60');
    expect(text).toContain('    # 환경변수: SPYGLASS_RELEASE_UPDATE_CHECK_INTERVAL_MINUTES\n');
    expect(text).not.toContain('예전 이름 SPYGLASS_GRAPH_INSTALL_TIMEOUT_SECONDS');
  });
});
