/**
 * 커서 모양 가드 — 앱답지 않은 커서(물음표 help, 십자 crosshair, progress, not-allowed 등)가 다시 들어오지 않게 한다.
 * 설명 풍선이 뜨는 곳은 보통 화살표다. 쓸 수 있는 것은 아래 목록뿐이고, 창 크기·칸 너비·그림 끌기는 그대로 둔다.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../..');
const ALLOWED = new Set(['default', 'pointer', 'text', 'inherit', 'col-resize', 'row-resize', 'grab', 'grabbing']);
/** CSS 선언(`cursor: help`)과 인라인 style(`cursor: 'help'`). 타입 선언(`cursor: number`)은 잡지 않는다. */
const CSS_CURSOR = /(?<![\w-])cursor\s*:\s*([^;}\n]+)/g;
const INLINE_CURSOR = /(?:(?<![\w-])cursor\s*:|\.cursor\s*=)\s*['"`]([^'"`]+)['"`]/g;

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return ['node_modules', 'dist', '__tests__'].includes(name) ? [] : files(path, ext);
    return ext.test(name) ? [path] : [];
  });
}

/** 주석 글의 「cursor: …」 는 세지 않는다. 줄 번호는 그대로 둔다. */
const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

const found = (paths: string[], pattern: RegExp): string[] =>
  paths.flatMap((path) =>
    withoutComments(readFileSync(path, 'utf8')).split('\n').flatMap((line, i) =>
      [...line.matchAll(pattern)]
        .filter((m) => !ALLOWED.has(m[1].replace('!important', '').trim()))
        .map((m) => `${relative(ROOT, path)}:${i + 1} ${m[1].trim()}`),
    ),
  );

describe('커서 모양', () => {
  it('앱답지 않은 커서를 쓰지 않는다', () => {
    const css = [join(ROOT, 'assets/css'), join(ROOT, 'src')].flatMap((dir) => files(dir, /\.css$/));
    expect(css.length).toBeGreaterThan(20);
    expect(found(css, CSS_CURSOR)).toEqual([]);
    expect(found(files(join(ROOT, 'src'), /\.tsx?$/), INLINE_CURSOR)).toEqual([]);
  });

  it('글 위에서도 기본은 화살표다', () => {
    const tokens = readFileSync(join(ROOT, 'assets/css/design-tokens.css'), 'utf8');
    expect(tokens).toMatch(/html, body \{[^}]*cursor: default;/);
  });
});
