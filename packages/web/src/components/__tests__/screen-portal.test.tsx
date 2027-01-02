/**
 * screen-portal.test.tsx — 화면이 body 에 띄운 것은 화면을 옮기면 함께 사라진다.
 *
 * 숨겨 둔 화면의 display:none 은 body 에 띄운 것에 닿지 않는다. 그래서 띄우는 길을 ScreenPortal 하나로 모으고,
 * 그 길을 거치지 않은 createPortal 이 생기면 여기서 실패한다.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** createPortal 을 바로 써도 되는 파일과 까닭. */
const ALLOWED: Record<string, string> = {
  'components/ScreenPortal.tsx': '공통 길 그 자체',
  'hooks/use-tooltip.tsx': '화면 밖(AppShell)에 하나만 있는 말풍선 — 주소가 바뀌면 스스로 닫는다(keep-screens 시험이 지킨다)',
};

/** body 에 바로 붙여도 되는 파일과 까닭. 모두 스스로 지운다. */
const APPENDING: Record<string, string> = {
  'lib/opening.ts': '닫힌 상세가 접히는 모습 — 눌리지도 읽히지도 않고, 다 접히거나 화면이 떼이면 사라진다',
  'hooks/use-settling.ts': '닫힌 고르기와 마지막 패널이 옅어지는 모습 — 눌리지도 읽히지도 않고, 다 옅어지거나 부른 부품이 떼이면 사라진다',
  'themes/window-face.ts': '테마의 색을 읽는 보이지 않는 요소 — 읽고 바로 뗀다',
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return /^(__tests__|test-support)$/.test(e.name) ? [] : sources(join(dir, e.name));
    return /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [];
  });
}
/** 주석을 뺀 코드에 있는가 — 설명에 이름을 적는 것은 괜찮다. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const using = (what: RegExp): string[] => sources(SRC).filter((f) => what.test(code(f))).map((f) => relative(SRC, f).split('\\').join('/')).sort();

describe('body 에 띄우는 길', () => {
  it('createPortal 은 정해 둔 파일에서만 쓴다 — 화면 안에서는 ScreenPortal 을 쓴다', () => {
    expect(using(/\bcreatePortal\b/)).toEqual(Object.keys(ALLOWED).sort());
  });

  it('react-dom 을 통째로 들여와 돌아가지 않고, body 에는 정해 둔 파일만 붙인다', () => {
    expect(using(/(\* as \w+|import \w+) from 'react-dom'/)).toEqual([]);
    expect(using(/document\.body\.(append|appendChild|prepend|insertBefore|insertAdjacent\w+)\(/)).toEqual(Object.keys(APPENDING).sort());
  });
});
