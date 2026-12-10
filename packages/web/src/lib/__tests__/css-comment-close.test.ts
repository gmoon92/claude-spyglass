/**
 * CSS 주석 조기 닫힘 가드 — 주석 글 안의 `*\/`(예: `--grad-*\/--badge-grad-*`)가 주석을 닫아 버리면
 * 나머지 글이 CSS 로 읽혀 개발 서버(postcss)가 'Unknown word' 오류 창을 띄운다(5.0.1, stats/bar.css).
 * 주석 닫기 `*\/` 바로 뒤에 공백·줄끝이 아닌 글자가 붙어 있으면 실패한다.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../..');

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'dist' ? [] : cssFiles(path);
    return name.endsWith('.css') ? [path] : [];
  });
}

describe('CSS 주석', () => {
  it('주석 닫기(*/) 뒤에 글자가 붙지 않는다 — 주석 글 안의 */ 가 주석을 일찍 닫지 않게', () => {
    const bad = [join(ROOT, 'assets/css'), join(ROOT, 'src')].flatMap(cssFiles).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => /\*\/[^\s]/.test(line))
        .map(({ i }) => `${relative(ROOT, file)}:${i + 1}`),
    );
    expect(bad).toEqual([]);
  });
});
