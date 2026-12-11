/**
 * 설정 단일 출처 가드.
 *
 *  1) 코드에서 SPYGLASS_* 를 process.env 로 직접 읽지 않는다 — settings.ts 의 setting()/settingsEnv() 만.
 *     (정의·해석이 사는 types/src/config/ 와 호환층 settings.ts 는 예외)
 *     (기본값이 파일마다 흩어져 포트 9999 같은 값이 35개 파일에 박혔던 문제 재발 방지)
 *  2) 코드가 참조하는 SPYGLASS_* 설정은 모두 SETTINGS 에 등록돼 있다.
 *  3) 우선순위: 환경변수 > 설정 파일 > 기본값(옛 properties 경로 기준 — 새 yml 은 config-loader.test.ts).
 */

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import {
  SETTINGS, parseProperties, resetSettingsCacheForTests, resolveSetting, setting, settingsEnv, settingsFilePath,
  DEFAULT_SPYGLASS_PORT, describeSettings,
} from '../settings';

const PACKAGES = resolve(import.meta.dir, '../../..');

/** 직접 읽기를 허용하는 곳 — 사유와 함께. */
const ALLOWED_DIRECT_READ = new Set([
  'types/src/settings.ts', // 호환층 자체
]);
/** 설정 정의·해석이 사는 폴더 — 도메인 파일이 옛 환경변수 이름을 문자열로 선언하고, 로더가 환경변수를 읽는다. */
const ALLOWED_DIRECT_READ_DIR = 'types/src/config/';
/**
 * spyglass 설정이 아닌 SPYGLASS_* 문자열(설정 레지스트리 대상 아님).
 *  - SPYGLASS_DIR: Claude Code settings.json 의 env 블록 값(훅 경로) — spyglass 프로세스 설정이 아니다
 *  - SPYGLASS_TEST_*: 테스트 격리 preload 전용
 *  - SPYGLASS_HOOKS_ROOT: brew·DMG 패키징이 주입하는 동봉 훅 경로(내부 주입 전용) — 사용자 설정이 아니다
 *  - SPYGLASS_APP_BUNDLE: 데스크톱 앱이 자기가 띄운 서버에만 주입하는 앱 번들 경로(내부 주입 전용, 5.1 C2 app-bundle-watch.ts)
 *    — 사용자 설정이 아니다(바꿀 이유가 없는 값은 설정 키로 올리지 않는다, 2026-12-08 결정)
 *  - SPYGLASS_TRG_ / SPYGLASS_CWD__ / SPYGLASS_HOOK_MARKER / SPYGLASS_HOME_DIRNAME: 상수·placeholder 이름
 */
const NOT_SETTINGS = /^SPYGLASS_(DIR|TEST_\w*|TRG_\w*|CWD__\w*|HOOKS_ROOT|APP_BUNDLE|HOOK_MARKER|HOME_DIRNAME)$/;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '__tests__', 'scripts'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}
const files = ['server', 'storage', 'storage-graph', 'meta-docs', 'metrics', 'tui', 'types']
  .flatMap((p) => sources(join(PACKAGES, p, 'src')));

describe('settings 단일 출처', () => {
  test('SPYGLASS_* 를 process.env/env 로 직접 읽는 코드가 없다', () => {
    const bad: string[] = [];
    for (const f of files) {
      const rel = relative(PACKAGES, f);
      if (ALLOWED_DIRECT_READ.has(rel) || rel.startsWith(ALLOWED_DIRECT_READ_DIR)) continue;
      const text = readFileSync(f, 'utf8');
      // 테스트 주입용 env 인자를 받는 함수는, 기본값이 settingsEnv()(설정 SSoT 병합)일 때만 env.X 읽기를 허용한다.
      const injectedEnvOk = text.includes('settingsEnv()');
      text.split('\n').forEach((line, i) => {
        if (/^\s*(\*|\/\/)/.test(line)) return;
        // (a) process.env.X 직접 읽기는 언제나 금지, env.X 는 settingsEnv() 기본값 파일에서만 허용
        const m = line.match(/process\.env(?:\.|\[['"])(SPYGLASS_\w+)/) ?? (injectedEnvOk ? null : line.match(/\benv(?:\.|\[['"])(SPYGLASS_\w+)/));
        if (m && !NOT_SETTINGS.test(m[1])) { bad.push(`${rel}:${i + 1} ${m[1]}`); return; }
        // (b) 등록된 키 문자열을 setting() 계열 밖에서 넘기는 헬퍼 호출(pickEnv('SPYGLASS_X'), envMb('SPYGLASS_X') 등)
        for (const q of line.matchAll(/['"](SPYGLASS_\w+)['"]/g)) {
          if (NOT_SETTINGS.test(q[1]) || !(q[1] in SETTINGS)) continue;
          const before = line.slice(0, q.index);
          if (!/(?:setting(?:Int|Flag)?|resolveSetting|withLegacyAlias)\(\s*$/.test(before)) bad.push(`${rel}:${i + 1} ${q[1]} (helper)`);
        }
      });
    }
    expect(bad).toEqual([]);
  });

  test('코드가 setting() 으로 읽는 키는 모두 등록돼 있다', () => {
    const used = new Set<string>();
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/setting(?:Int|Flag)?\(\s*['"](SPYGLASS_\w+)['"]/g)) used.add(m[1]);
    }
    expect([...used].filter((k) => !(k in SETTINGS))).toEqual([]);
  });
});

describe('우선순위와 파일 형식', () => {
  afterEach(() => {
    delete process.env.SPYGLASS_RETENTION_DAYS;
    resetSettingsCacheForTests();
  });

  function writeFile(text: string): void {
    const p = settingsFilePath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
    resetSettingsCacheForTests();
  }

  test('기본값 < 파일 < 환경변수', () => {
    writeFile('');
    expect(resolveSetting('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '30', source: 'default' });
    writeFile('SPYGLASS_RETENTION_DAYS=45\n');
    expect(resolveSetting('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '45', source: 'file' });
    process.env.SPYGLASS_RETENTION_DAYS = '60';
    expect(resolveSetting('SPYGLASS_RETENTION_DAYS')).toEqual({ value: '60', source: 'env' });
  });

  test('properties 파싱 — 주석·export·따옴표·공백', () => {
    expect(parseProperties('# c\nexport A=1\nB = "two words"\nC=\'3\'\n\nbad line\n')).toEqual({ A: '1', B: 'two words', C: '3' });
  });

  test('settingsEnv 는 등록된 기본값을 채운 env 를 준다', () => {
    writeFile('');
    expect(settingsEnv().SPYGLASS_PORT).toBe(String(DEFAULT_SPYGLASS_PORT));
    expect(setting('SPYGLASS_ARCHIVE_DAYS')).toBe('7');
  });

  test('describeSettings 는 암호화 키를 가린다', () => {
    process.env.SPYGLASS_ENCRYPTION_KEY = 'secret';
    const row = describeSettings().find((r) => r.key === 'SPYGLASS_ENCRYPTION_KEY')!;
    expect(row.value).toBe('********');
    delete process.env.SPYGLASS_ENCRYPTION_KEY;
  });
});
