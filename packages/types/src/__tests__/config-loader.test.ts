/**
 * config-loader.test — 새 설정 구조(config/) 검증.
 *
 *  - 36개 키(이전 34 + 새로 올린 상수 2)가 도메인 하나에 정확히 한 번씩 속하고, 기본값이 이전 SETTINGS·이전 상수와 같다(스냅샷 표).
 *  - 우선순위: 새 환경변수 > 옛 환경변수 > application.yml > spyglass.properties > 기본값.
 *  - yml 문법 오류면 경고 한 번 + 기본값(서버가 죽지 않음).
 *  - ensureConfigFile: 없을 때만 만들고, 있으면 덮지 않으며, properties 값을 옮긴다.
 *
 * 격리: 테스트마다 SPYGLASS_HOME 을 새 임시 폴더로 주입한다(preload 의 HOME 격리와 별개로 한 번 더).
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  CONFIG_DOMAINS, CONFIG_PROPERTIES, configFileError, configFilePath, ensureConfigFile, legacyPropertiesPath, parseConfigYaml,
  ignoredConfigKeys, readConfigFile, renderConfigTemplate, resetConfigCache, resolveProperty,
} from '../config';
import { SETTINGS, describeSettings, setting, settingInt, settingsEnv, spyglassBaseUrl } from '../settings';

/** 이전 settings.ts 의 SETTINGS 기본값 그대로(값 없음 = undefined). 동작 변화가 없음을 지키는 스냅샷. */
const PREVIOUS_DEFAULTS: Record<string, string | undefined> = {
  SPYGLASS_PORT: '45277',
  SPYGLASS_LEGACY_PORTS: undefined, // 4.16.0 에서 9999 기본값을 뺐다(ux-clarity 결정 4)
  SPYGLASS_HOST: '127.0.0.1',
  SPYGLASS_SHUTDOWN_TIMEOUT_MS: '10000',
  SPYGLASS_CORS_ORIGINS: undefined,
  SPYGLASS_LANG: undefined,
  SPYGLASS_WEB_ROOT: undefined,
  SPYGLASS_SKIP_BOOT_PREREQS: undefined,
  SPYGLASS_UPDATE_CHANNEL: undefined,
  SPYGLASS_APP_VERSION: undefined,
  SPYGLASS_HOME: undefined,
  SPYGLASS_DB_PATH: undefined,
  SPYGLASS_MIGRATIONS_ROOT: undefined,
  SPYGLASS_PID_FILE: undefined,
  SPYGLASS_RETENTION_DAYS: '30',
  SPYGLASS_ARCHIVE_DAYS: '7',
  SPYGLASS_SUMMARY_RETENTION_DAYS: '365',
  SPYGLASS_VACUUM_FULL_THRESHOLD_MB: '256',
  SPYGLASS_DISK_MIN_FREE_MB: '200',
  SPYGLASS_DISK_WARN_FREE_MB: '1024',
  SPYGLASS_ENCRYPTION: undefined,
  SPYGLASS_ENCRYPTION_KEY: undefined,
  SPYGLASS_DIAG_ENABLED: undefined,
  SPYGLASS_DIAG_LOG_DIR: undefined,
  SPYGLASS_DIAG_RAW_SSE: undefined,
  SPYGLASS_RAW_LOG_RETENTION_DAYS: '7',
  SPYGLASS_SERVER_LOG: undefined,
  SPYGLASS_DAEMON_LOG: undefined,
  SPYGLASS_HUB_ENV_KEYS: undefined,
  SPYGLASS_TIMEOUT: '1',
  SPYGLASS_API_URL: undefined,
  SPYGLASS_PROJECT: undefined,
  SPYGLASS_ALL_PROJECTS: undefined,
  SPYGLASS_NO_MOTION: undefined,
};

/** 설정으로 새로 올린 키 — 없다(2026-12-08 결정: 사용자가 바꿀 이유가 없는 값은 내부 상수로 둔다). */
const ADDED_DEFAULTS: Record<string, string | undefined> = {};
const ALL_DEFAULTS = { ...PREVIOUS_DEFAULTS, ...ADDED_DEFAULTS };
const KEY_COUNT = Object.keys(ALL_DEFAULTS).length; // 34

/** 테스트가 건드리는 환경변수 — 끝나면 지운다. */
const TOUCHED_ENV = [
  'SPYGLASS_RETENTION_DAYS', 'SPYGLASS_STORAGE_RETENTION_DAYS', 'SPYGLASS_PORT', 'SPYGLASS_SERVER_PORT',
  'SPYGLASS_HOST', 'SPYGLASS_SERVER_HOST', 'SPYGLASS_PATHS_HOME', 'SPYGLASS_ENCRYPTION_KEY', 'SPYGLASS_CRYPTO_KEY',
];
const originalHome = process.env.SPYGLASS_HOME;
let home = '';

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'spyglass-config-test-'));
  process.env.SPYGLASS_HOME = home;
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
function writeProperties(text: string): void {
  mkdirSync(dirname(legacyPropertiesPath()), { recursive: true });
  writeFileSync(legacyPropertiesPath(), text);
  resetConfigCache();
}

describe('도메인 구성', () => {
  test('36개 키가 모두 도메인 하나에 정확히 한 번 속한다', () => {
    const keys = CONFIG_PROPERTIES.map((p) => p.key as string);
    expect(keys.length).toBe(KEY_COUNT);
    expect(new Set(keys).size).toBe(KEY_COUNT);
    expect([...keys].sort()).toEqual(Object.keys(ALL_DEFAULTS).sort());
    const perDomain = CONFIG_DOMAINS.flatMap((d) => Object.values(d.properties).map((p) => p.legacyEnv as string));
    expect(perDomain.length).toBe(KEY_COUNT);
  });

  test('기본값이 이전 SETTINGS·이전 상수와 같다', () => {
    const now = Object.fromEntries(CONFIG_PROPERTIES.map((p) => [p.key, p.def.default]));
    expect(now).toEqual(ALL_DEFAULTS);
    for (const [k, v] of Object.entries(ALL_DEFAULTS)) expect((SETTINGS as Record<string, { default?: string }>)[k].default).toBe(v);
  });

  test('yml 경로·새 환경변수 이름이 겹치지 않고, 새 이름이 다른 키의 옛 이름과 부딪치지 않는다', () => {
    const paths = CONFIG_PROPERTIES.map((p) => p.path);
    const envs = CONFIG_PROPERTIES.map((p) => p.env);
    expect(new Set(paths).size).toBe(KEY_COUNT);
    expect(new Set(envs).size).toBe(KEY_COUNT);
    for (const p of CONFIG_PROPERTIES) {
      expect(p.path).toMatch(/^spyglass\.[a-z]+\.[a-z][a-z-]*$/);
      const clash = CONFIG_PROPERTIES.find((q) => q.key === p.env && q !== p);
      expect(clash).toBeUndefined();
    }
  });
});

describe('우선순위', () => {
  test('기본값 < properties < yml < 옛 환경변수 < 새 환경변수', () => {
    expect(resolveProperty('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '30', source: 'default' });

    writeProperties('SPYGLASS_RETENTION_DAYS=40\n');
    expect(resolveProperty('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '40', source: 'file', origin: legacyPropertiesPath() });

    writeYml('spyglass:\n  storage:\n    retention-days: 45\n');
    expect(resolveProperty('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '45', source: 'file', origin: configFilePath() });

    process.env.SPYGLASS_RETENTION_DAYS = '60';
    expect(resolveProperty('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '60', source: 'env', origin: 'SPYGLASS_RETENTION_DAYS' });

    process.env.SPYGLASS_STORAGE_RETENTION_DAYS = '90';
    expect(resolveProperty('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '90', source: 'env', origin: 'SPYGLASS_STORAGE_RETENTION_DAYS' });
    expect(settingInt('SPYGLASS_RETENTION_DAYS')).toBe(90);
  });

  test('빈 문자열 환경변수도 설정된 값이다(끄는 용도)', () => {
    process.env.SPYGLASS_SERVER_HOST = '';
    expect(resolveProperty('SPYGLASS_HOST')).toEqual({ value: '', source: 'env', origin: 'SPYGLASS_SERVER_HOST' });
  });

  test('yml: 점 경로·숫자·불리언·목록을 문자열로 읽는다', () => {
    writeYml('spyglass:\n  server.port: 5000\n  server:\n    legacy-ports: [9999, 9998]\n  tui:\n    no-motion: true\n');
    expect(setting('SPYGLASS_PORT')).toBe('5000');
    expect(setting('SPYGLASS_LEGACY_PORTS')).toBe('9999,9998');
    expect(setting('SPYGLASS_NO_MOTION')).toBe('true');
    expect(spyglassBaseUrl()).toBe('http://127.0.0.1:5000');
  });

  test('yml 의 null(키만 있음)은 미설정 — 기본값', () => {
    writeYml('spyglass:\n  storage:\n    archive-days:\n');
    expect(resolveProperty('SPYGLASS_ARCHIVE_DAYS')).toEqual({ value: '7', source: 'default' });
  });

  test('home 은 yml 로 정할 수 없다(envOnly)', () => {
    writeYml('spyglass:\n  paths:\n    home: /nowhere\n');
    expect(resolveProperty('SPYGLASS_HOME').origin).toBe('SPYGLASS_HOME');
    expect(setting('SPYGLASS_HOME')).toBe(home);
  });

  test('새 이름 SPYGLASS_PATHS_HOME 으로도 설정 파일 위치가 바뀐다', () => {
    const other = mkdtempSync(join(tmpdir(), 'spyglass-config-test-'));
    process.env.SPYGLASS_PATHS_HOME = other;
    expect(configFilePath()).toBe(join(other, 'config', 'application.yml'));
  });

  test('settingsEnv: 새 이름 환경변수가 옛 이름 키를 덮는다', () => {
    process.env.SPYGLASS_PORT = '1111';
    process.env.SPYGLASS_SERVER_PORT = '2222';
    expect(settingsEnv().SPYGLASS_PORT).toBe('2222');
  });
});

describe('yml 오류', () => {
  test('문법 오류면 경고 한 번 후 기본값으로 동작한다', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      writeYml('spyglass:\n  server: [1,\n   port: :\n');
      expect(resolveProperty('SPYGLASS_PORT')).toEqual({ value: '45277', source: 'default' });
      expect(resolveProperty('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '30', source: 'default' });
      readConfigFile();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain(configFilePath());
    } finally {
      warn.mockRestore();
    }
  });

  test('오류 내용을 configFileError 로 읽는다 — 상태 화면의 "설정 파일 오류" 근거', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(configFileError()).toBeNull(); // 파일 없음
      writeYml('spyglass:\n  server:\n    port: 1\n');
      expect(configFileError()).toBeNull(); // 정상
      writeYml('spyglass:\n  server: [1,\n   port: :\n');
      expect(configFileError()).toEqual(expect.any(String));
      expect(configFileError()!.length).toBeGreaterThan(0);
    } finally {
      warn.mockRestore();
    }
  });

  test('최상위가 목록이면 오류로 본다', () => {
    expect(() => parseConfigYaml('- a\n- b\n')).toThrow();
    expect(parseConfigYaml('')).toEqual({});
  });
});

describe('쓰이지 않는 yml 키 (1ea694b 뒤 점검)', () => {
  test('4.13~4.15 에 있다가 지운 키·오타는 적혀 있어도 아무 값에도 쓰이지 않는다 — ignoredConfigKeys 가 알려 준다', () => {
    writeYml([
      'spyglass:',
      '  server:',
      '    port: 4000',
      '    prot: 5000',
      '  graph:',
      '    install-timeout-seconds: 600',
      '  release:',
      '    update-check-interval-minutes: 5',
      '  paths:',
      '    home: /elsewhere', // 환경변수로만 정하는 키 — 파일에 적어도 무시된다
      '',
    ].join('\n'));
    expect(resolveProperty('SPYGLASS_PORT').value).toBe('4000');
    expect(ignoredConfigKeys()).toEqual([
      'spyglass.graph.install-timeout-seconds',
      'spyglass.paths.home',
      'spyglass.release.update-check-interval-minutes',
      'spyglass.server.prot',
    ]);
  });

  test('주석으로만 남은 기본 템플릿·정상 키만 있는 파일·없는 파일·깨진 파일은 빈 목록', () => {
    expect(ignoredConfigKeys()).toEqual([]);
    writeYml(renderConfigTemplate());
    expect(ignoredConfigKeys()).toEqual([]);
    writeYml('spyglass:\n  server:\n    port: 4000\n');
    expect(ignoredConfigKeys()).toEqual([]);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      writeYml('spyglass:\n  server: [1,\n');
      expect(ignoredConfigKeys()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('ensureConfigFile', () => {
  test('없으면 만든다 — 바꿀 만한 값(featured)만 주석으로 적고, 적용값은 그대로 기본값', () => {
    const r = ensureConfigFile();
    expect(r).toEqual({ path: configFilePath(), created: true, migrated: [], skipped: [] });
    const text = readFileSync(configFilePath(), 'utf8');
    expect(readConfigFile()).toEqual({});
    const featured = CONFIG_PROPERTIES.filter((p) => p.def.featured).map((p) => p.path).sort();
    expect(featured).toEqual(['spyglass.crypto.encryption', 'spyglass.server.port', 'spyglass.storage.archive-days', 'spyglass.storage.retention-days']);
    for (const p of CONFIG_PROPERTIES) {
      if (p.def.featured) {
        expect(text).toContain(p.def.description);
        expect(text).toContain(`# ${p.name}:`);
        expect(text).toContain(p.env);
      } else {
        expect(text).not.toContain(p.env); // 내부 값은 파일에 늘어놓지 않는다(spyglass config 로 본다)
      }
    }
    expect(text).toContain('spyglass config');
    for (const row of describeSettings()) expect(row.source === 'default' || row.source === 'unset' || row.key === 'SPYGLASS_HOME').toBe(true);
  });

  test('주석을 풀면 기본값이 그대로 나온다(기본값 표기가 정확함)', () => {
    const uncommented = renderConfigTemplate().replace(/^(\s+)# ([a-z][a-z-]*): (.+)$/gm, '$1$2: $3');
    const parsed = parseConfigYaml(uncommented);
    for (const p of CONFIG_PROPERTIES) {
      if (p.def.featured && p.def.default !== undefined) expect(parsed[p.path]).toBe(p.def.default);
    }
  });

  test('이미 있으면 덮어쓰지 않는다', () => {
    writeYml('spyglass:\n  server:\n    port: 5555\n');
    const r = ensureConfigFile();
    expect(r.created).toBe(false);
    expect(readFileSync(configFilePath(), 'utf8')).toBe('spyglass:\n  server:\n    port: 5555\n');
  });

  test('spyglass.properties 값을 옮긴다(옮기지 못한 줄은 주석으로 남김)', () => {
    writeProperties('SPYGLASS_PORT=5000\nSPYGLASS_LEGACY_PORTS=\nSPYGLASS_HOST="10.0.0.1"\nSPYGLASS_HOME=/x\nFOO=bar\n');
    const r = ensureConfigFile();
    expect(r.created).toBe(true);
    expect(r.migrated.sort()).toEqual(['SPYGLASS_HOST', 'SPYGLASS_LEGACY_PORTS', 'SPYGLASS_PORT']);
    expect(r.skipped.sort()).toEqual(['FOO', 'SPYGLASS_HOME']);

    const yml = readConfigFile();
    expect(yml['spyglass.server.port']).toBe('5000');
    expect(yml['spyglass.server.legacy-ports']).toBe('');
    expect(yml['spyglass.server.host']).toBe('10.0.0.1');
    expect(resolveProperty('SPYGLASS_PORT')).toEqual({ value: '5000', source: 'file', origin: configFilePath() });
    const text = readFileSync(configFilePath(), 'utf8');
    expect(text).toContain('#   FOO=bar');
    expect(text).toContain('#   SPYGLASS_HOME=/x');
  });
});

describe('describeSettings', () => {
  test('적용값·출처·yml 경로·환경변수 이름을 돌려주고 비밀 값은 가린다', () => {
    writeYml('spyglass:\n  storage:\n    archive-days: 3\n');
    process.env.SPYGLASS_CRYPTO_KEY = 'secret';
    const rows = describeSettings();
    expect(rows.length).toBe(KEY_COUNT);
    const archive = rows.find((r) => r.key === 'SPYGLASS_ARCHIVE_DAYS')!;
    expect(archive).toMatchObject({ path: 'spyglass.storage.archive-days', env: 'SPYGLASS_STORAGE_ARCHIVE_DAYS', value: '3', source: 'file', origin: configFilePath(), default: '7', group: 'storage' });
    const key = rows.find((r) => r.key === 'SPYGLASS_ENCRYPTION_KEY')!;
    expect(key).toMatchObject({ value: '********', source: 'env', origin: 'SPYGLASS_CRYPTO_KEY' });
    expect(rows.find((r) => r.key === 'SPYGLASS_PORT')).toMatchObject({ value: '45277', source: 'default', origin: null });
  });
});
