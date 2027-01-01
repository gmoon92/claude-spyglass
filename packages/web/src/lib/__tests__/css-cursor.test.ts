/**
 * 커서 모양 가드 — 앱답지 않은 커서(물음표 help, 십자 crosshair, progress, not-allowed 등)가 다시 들어오지 않게 한다.
 * 설명 풍선이 뜨는 곳은 보통 화살표다. 쓸 수 있는 것은 아래 목록뿐이고, 너비·높이를 끄는 손잡이만 resize 를, 창을 끄는 자리(app/window/frame.css)와 그림을 되감는 손잡이(picture.css)만 grab 들을 쓴다.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../..');
const ALLOWED = new Set(['default', 'pointer', 'text', 'inherit', 'col-resize', 'row-resize']);
const GRIPS = ['src/app/window/frame.css grab', 'src/components/picture/picture.css ew-resize', 'src/components/picture/picture.css grab', 'src/components/picture/picture.css grabbing'];
/** CSS 선언 `cursor: help`. */
const cssCursors = (line: string): string[] =>
  [...line.matchAll(/(?<![\w-])cursor\s*:\s*([^;}]+)/g)].map((m) => m[1].replace('!important', '').trim());

/** 코드가 넣는 커서 — `style.cursor = on ? 'help' : ''`, `{ cursor: 'help' }`, `cursor="help"`. 뒤따르는 식의 따옴표 값을 모두 본다. */
const codeCursors = (line: string): string[] =>
  [...line.matchAll(/(?:\.cursor\s*=(?!=)|(?<![\w.-])cursor\s*[:=])([^,;}]*)/g)]
    .flatMap((m) => [...m[1].matchAll(/['"`]([^'"`]*)['"`]/g)].map((q) => q[1]))
    .filter((v) => v !== '');

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return ['node_modules', 'dist', '__tests__'].includes(name) ? [] : files(path, ext);
    return ext.test(name) ? [path] : [];
  });
}

/** 주석 글의 「cursor: …」 는 세지 않는다. 줄 번호는 그대로 둔다. */
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|\s)\/\/.*$/gm, '$1');

const found = (paths: string[], read: (line: string) => string[]): string[] =>
  paths.flatMap((path) =>
    withoutComments(readFileSync(path, 'utf8')).split('\n').flatMap((line, i) =>
      read(line).filter((v) => !ALLOWED.has(v)).map((v) => `${relative(ROOT, path)}:${i + 1} ${v}`),
    ),
  );

describe('커서 모양', () => {
  it('앱답지 않은 커서를 쓰지 않는다', () => {
    const css = [join(ROOT, 'assets/css'), join(ROOT, 'src')].flatMap((dir) => files(dir, /\.css$/));
    expect(css.length).toBeGreaterThan(20);
    expect(found(css, cssCursors).map((at) => at.replace(/:\d+/, '')).sort()).toEqual(GRIPS);
    expect(found(files(join(ROOT, 'src'), /\.tsx?$/), codeCursors)).toEqual([]);
  });

  it('코드가 넣는 커서도 읽는다', () => {
    expect(codeCursors("canvas.style.cursor = on ? 'crosshair' : '';")).toEqual(['crosshair']);
    expect(codeCursors("<div style={{ cursor: on ? 'help' : 'default' }}>")).toEqual(['help', 'default']);
    expect(codeCursors('<rect cursor="help" />')).toEqual(['help']);
    expect(codeCursors('  cursor: number | string | null;')).toEqual([]);
  });

  it('글 위에서도 기본은 화살표다', () => {
    const tokens = readFileSync(join(ROOT, 'assets/css/design-tokens.css'), 'utf8');
    expect(tokens).toMatch(/html, body \{[^}]*cursor: default;/);
  });
});
