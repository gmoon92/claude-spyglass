/**
 * cli-config.test — `spyglass config` 명령(cli/config.ts) 검증.
 *
 *  - 처음 실행하면 application.yml 을 만들고(created), 두 번째는 그대로 둔다.
 *  - 표에 yml 경로·키·적용값·출처(env 이름 포함)·기본값이 나온다. 비밀 값은 가린다.
 *  - --json 은 같은 내용(file·created·settings)을 JSON 으로.
 *
 * 격리: SPYGLASS_HOME 을 테스트마다 새 임시 폴더로 — 운영 ~/.spyglass 에 닿지 않는다(preload 의 HOME 격리와 별개).
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetConfigCache } from '@spyglass/types';
import { buildConfigReport, configCommand, renderConfigTable, type ConfigReport } from '../cli/config';

const originalHome = process.env.SPYGLASS_HOME;
const TOUCHED_ENV = ['SPYGLASS_STORAGE_RETENTION_DAYS', 'SPYGLASS_CRYPTO_KEY'];
let home = '';

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'spyglass-cli-config-test-'));
  process.env.SPYGLASS_HOME = home;
  resetConfigCache();
});

afterEach(() => {
  for (const k of TOUCHED_ENV) delete process.env[k];
  if (originalHome === undefined) delete process.env.SPYGLASS_HOME;
  else process.env.SPYGLASS_HOME = originalHome;
  resetConfigCache();
});

describe('spyglass config', () => {
  test('처음 실행하면 application.yml 을 만들고, 다음에는 그대로 둔다', () => {
    const first = buildConfigReport();
    expect(first.file).toBe(join(home, 'config', 'application.yml'));
    expect(first.created).toBe(true);
    expect(existsSync(first.file)).toBe(true);
    const before = readFileSync(first.file, 'utf8');
    const second = buildConfigReport();
    expect(second.created).toBe(false);
    expect(readFileSync(first.file, 'utf8')).toBe(before);
  });

  test('표 — 경로·적용값·출처·기본값, 비밀 값은 가림', () => {
    process.env.SPYGLASS_STORAGE_RETENTION_DAYS = '45';
    process.env.SPYGLASS_CRYPTO_KEY = 'top-secret';
    const text = renderConfigTable(buildConfigReport());
    expect(text).toContain(`config file: ${join(home, 'config', 'application.yml')} (created)`);
    expect(text).toMatch(/spyglass\.storage\.retention-days\s+45\s+env \(SPYGLASS_STORAGE_RETENTION_DAYS\)\s+30/);
    expect(text).toMatch(/spyglass\.server\.port\s+45277\s+default\s+45277/);
    expect(text).toMatch(/spyglass\.graph\.install-timeout-seconds\s+180\s+default\s+180/);
    expect(text).not.toContain('top-secret');
    expect(text).toContain('********');
  });

  test('--json — file·created·settings', () => {
    const lines: string[] = [];
    const spy = spyOn(console, 'log').mockImplementation((s: unknown) => { lines.push(String(s)); });
    try {
      configCommand(['--json']);
    } finally {
      spy.mockRestore();
    }
    const report = JSON.parse(lines.join('\n')) as ConfigReport;
    expect(report.file).toBe(join(home, 'config', 'application.yml'));
    expect(report.created).toBe(true);
    expect(report.settings.find((s) => s.path === 'spyglass.storage.retention-days')).toMatchObject({ value: '30', source: 'default' });
  });
});
