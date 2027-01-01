/**
 * scripts/structure/themes.ts — 테마마다 계약(packages/web/src/themes/types.ts)의 그림과 색 이름을 모두 갖췄는지 본다.
 *
 * pictures.js 는 타입 검사를 받지 않는 글이라 타입으로는 못 본다. 가짜 창에서 한 번 읽혀 무엇을 올리는지 본다. 그리지는 않는다.
 */
import { Glob } from 'bun';
import { join } from 'node:path';

export interface Theme { name: string; source: string; tokens: string }

const WEB = join(import.meta.dir, '../../packages/web/src');
const read = (path: string): Promise<string> => Bun.file(join(WEB, path)).text();

export async function readThemes(): Promise<Theme[]> {
  const names = [...new Glob('themes/*/{pictures.js,tokens.css}').scanSync(WEB)].map((path) => path.split('/')[1]);
  return Promise.all([...new Set(names)].sort().map(async (name) => ({
    name, source: await read(`themes/${name}/pictures.js`), tokens: await read(`themes/${name}/tokens.css`),
  })));
}

/** 계약에 적힌 그림의 이름. */
export async function pictureKinds(): Promise<string[]> {
  const body = /interface ThemeValues \{([\s\S]*?)\n\}/.exec(await read('themes/types.ts'))?.[1] ?? '';
  return [...body.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
}

/** 무엇을 물어도 저를 돌려주는 가짜. 읽히는 동안만 쓴다. */
const anything: unknown = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === Symbol.iterator ? function* () {} : anything),
  set: () => true,
  apply: () => anything,
  construct: () => anything as object,
});

export function missingPictures({ name, source }: Theme, want: readonly string[]): string[] {
  const window: { SpyTheme?: Record<string, Record<string, unknown>> } = {};
  new Function('window', 'document', 'devicePixelRatio', 'getComputedStyle', 'requestAnimationFrame', 'matchMedia', 'addEventListener', source)(
    window, anything, 1, anything, () => 0, anything, () => {},
  );
  return want.filter((kind) => typeof window.SpyTheme?.[name]?.[kind] !== 'function');
}

/** 테마 폴더 밖의 화면이 대신할 값 없이 쓰는 색 이름. */
export async function usedTokens(): Promise<Set<string>> {
  const paths = [...new Glob('**/*.{css,ts,tsx}').scanSync(WEB)].filter((path) => !/^themes\/[^/]+\/|__tests__|test-support/.test(path));
  const texts = await Promise.all(paths.map(read));
  return new Set(texts.flatMap((text) => [...text.matchAll(/var\(--([\w-]+)\s*\)/g)].map((m) => m[1])));
}

/** 어느 테마는 정했는데 다른 테마는 안 정한, 화면이 쓰는 색 이름. */
export function missingTokens(themes: readonly Theme[], used: ReadonlySet<string>): string[] {
  const has = themes.map(({ name, tokens }) => ({ name, set: new Set([...tokens.matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1])) }));
  return [...used].filter((token) => has.some(({ set }) => set.has(token))).sort()
    .flatMap((token) => has.filter(({ set }) => !set.has(token)).map(({ name }) => `${name}: --${token}`));
}
