/**
 * locale-keys-exist.test.ts — 화면 코드가 쓰는 언어리소스 키가 4개 언어에 모두 있는지 지키는 회귀 가드 (D3)
 *
 * 배경: 하드코딩 영문을 키로 바꾸면서 키 이름을 틀리거나 한 언어에만 넣으면, 화면에 키 문자열이나
 *   폴백 언어 문구가 그대로 나온다. 테스트 t 는 키를 그대로 돌려주므로 컴포넌트 테스트로는 잡히지 않는다.
 *
 * 방법: src 아래 테스트가 아닌 .ts/.tsx 에서 `'<ns>:<key>'` 꼴의 문자열 리터럴을 모두 모아
 *   locales/{ko,en,ja,zh}/<ns>.json 에 있는지 본다. 키 하나의 문구이거나, `const K = 'ui:settings-view.sheet'`
 *   처럼 접두사로 쓰는 묶음(그 아래 키가 하나 이상 있음)이어야 한다. 점으로 끝나는 동적 접두사와 템플릿 리터럴은 대상이 아니다.
 *   언어리소스는 평평한 키(한 줄에 키 하나)라 test-support/locales 로 읽는다.
 *
 * 의존성: 파일을 직접 읽는다(i18next 초기화 불필요).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { LANGS, loadLocale } from '../../test-support/locales';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(HERE, '../..');
const NAMESPACES = ['common', 'request', 'badges', 'session', 'ui'] as const;
const KEY_LITERAL = new RegExp(`['"](${NAMESPACES.join('|')}):([a-z0-9][a-z0-9._-]*[a-z0-9])['"]`, 'g');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

function usedKeys(): string[] {
  const keys = new Set<string>();
  for (const file of sourceFiles(SRC_DIR)) {
    for (const m of readFileSync(file, 'utf8').matchAll(KEY_LITERAL)) keys.add(`${m[1]}:${m[2]}`);
  }
  return [...keys].sort();
}

/** 'ns:key' 가 문구 키 하나로 있거나, 그 아래 키가 있는 묶음 접두사면 true. */
function exists(lang: string, key: string): boolean {
  const [ns, name] = key.split(':') as [string, string];
  const flat = loadLocale(lang, ns);
  if (typeof flat[name] === 'string') return true;
  const prefix = `${name}.`;
  return Object.keys(flat).some((k) => k.startsWith(prefix));
}

const KEYS = usedKeys();

describe('화면 코드가 쓰는 언어리소스 키', () => {
  it('리터럴 키를 수집한다(스캔이 비지 않았는지)', () => {
    expect(KEYS.length).toBeGreaterThan(300);
  });

  it.each(LANGS)('%s 에 모두 있다', (lang) => {
    const missing = KEYS.filter((key) => !exists(lang, key));
    expect(missing).toEqual([]);
  });
});
