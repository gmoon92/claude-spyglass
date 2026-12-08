/**
 * no-hardcoded-ui-text.test.ts — 화면 문구가 JSX 에 영문으로 박히지 않게 지키는 회귀 가드 (D3)
 *
 * 배경: 한국어·일본어·중국어 화면에 영문이 섞여 나온 원인은 누락 키가 아니라 하드코딩이었다
 *   (표 머리·리사이즈 툴팁·스크린리더 라벨 등). 이미 같은 뜻의 키가 있는데 안 쓴 곳도 많았다.
 *
 * 검사: src 아래 테스트가 아닌 .tsx 에서
 *   - 사람이 읽는 속성(aria-label·data-tip·title·placeholder·alt)에 영문 문자열 리터럴을 직접 쓰지 않는다.
 *   - 태그 사이 영문 텍스트(`<th>Time</th>`)를 쓰지 않는다. 키 이름(Esc)처럼 번역하지 않는 것만 ALLOWED_TEXT 에 둔다.
 *
 * 의존성: 파일을 직접 읽는다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '../..');
const ATTR_LITERAL = /\b(aria-label|data-tip|title|placeholder|alt)="([A-Za-z][^"]*)"/g;
const TEXT_NODE = /(?<![=-])>\s*([A-Za-z][A-Za-z /·&.,:()'-]*[A-Za-z.)])\s*<\/?[A-Za-z]/g;
/** 번역하지 않는 표기: 키보드 키 이름. */
const ALLOWED_TEXT = new Set(['Esc']);
/**
 * 다른 브랜치가 같은 줄을 고치는 중인 파일(3단계 D5 용어 툴팁 — 캐시 패널 라벨).
 * 그 브랜치가 합쳐지면 이 목록에서 지운다.
 */
const PENDING_ELSEWHERE = new Set(['features/dashboard/CachePanel.tsx']);

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : tsxFiles(path);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [path] : [];
  });
}

function codeLines(file: string): Array<[number, string]> {
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line, i): [number, string] => [i + 1, line])
    .filter(([, line]) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line));
}

const FILES = tsxFiles(SRC_DIR).filter((f) => !PENDING_ELSEWHERE.has(relative(SRC_DIR, f)));

describe('화면 문구 하드코딩 가드', () => {
  it('사람이 읽는 속성에 영문 리터럴이 없다', () => {
    const found = FILES.flatMap((file) =>
      codeLines(file).flatMap(([n, line]) =>
        [...line.matchAll(ATTR_LITERAL)].map((m) => `${relative(SRC_DIR, file)}:${n} ${m[1]}="${m[2]}"`),
      ),
    );
    expect(found).toEqual([]);
  });

  it('태그 사이에 영문 텍스트가 없다', () => {
    const found = FILES.flatMap((file) =>
      codeLines(file).flatMap(([n, line]) =>
        [...line.matchAll(TEXT_NODE)]
          .filter((m) => !ALLOWED_TEXT.has(m[1] ?? ''))
          .map((m) => `${relative(SRC_DIR, file)}:${n} ${m[1]}`),
      ),
    );
    expect(found).toEqual([]);
  });
});
