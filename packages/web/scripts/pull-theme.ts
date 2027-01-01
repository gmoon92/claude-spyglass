/**
 * scripts/pull-theme.ts — 시안의 테마를 제품에 그대로 가져온다. 가져온 파일은 손으로 고치지 않는다
 *
 *   bun run --cwd packages/web theme:pull <시안의 themes/<이름> 폴더>
 * bun 은 이 맥에서 typescript 를 가끔 못 읽어(EPERM) node 로 돌린다.
 *
 * 시안은 보통 스크립트로, 제품은 모듈로 읽는다. 모듈에서 오류가 되는 것이 있으면 가져오지 않고 그 줄을 알린다.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import ts from 'typescript';
import { transformWithEsbuild } from 'vite';

/** 줄인 그림의 크기. 켤 때 읽는 시간을 정한다. */
const MAX_KB = 60;
/** 선언하지 않은 이름. */
const UNKNOWN_NAME = new Set([2304, 2552]);
/** 값 파일이 고르는 시안의 자리와 제품의 자리. 긴 것부터 바꾼다. */
const PLACES = [['.today > .lead.ask', '.today-lead[data-ask]'], ['.today > .lead', '.today-lead']] as const;

const from = resolve(process.argv[2] ?? '');
const name = basename(from);
const stop = (text: string): never => { console.error(text); process.exit(1); };
if (!process.argv[2]) stop('쓰는 법: bun run --cwd packages/web theme:pull <시안의 themes/<이름> 폴더>');

const file = join(from, 'pictures.js');
const source = readFileSync(file, 'utf8');
const tokens = PLACES.reduce((css, [theirs, ours]) => css.replaceAll(theirs, ours), readFileSync(join(from, 'tokens.css'), 'utf8'));

const program = ts.createProgram([file], { allowJs: true, checkJs: true, noEmit: true, types: [], target: ts.ScriptTarget.ESNext, lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'] });
const parsed = program.getSourceFile(file)!;
const broken = [...program.getSyntacticDiagnostics(parsed), ...program.getSemanticDiagnostics(parsed).filter((d) => UNKNOWN_NAME.has(d.code))];
if (broken.length) {
  const lines = broken.map((d) => `  ${parsed.getLineAndCharacterOfPosition(d.start!).line + 1}줄: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  stop(`모듈로 읽으면 오류가 난다. 시안에서 고친 뒤 다시 가져온다\n${[...new Set(lines)].join('\n')}`);
}
if (!new RegExp(`\\.${name}\\s*=`).test(source)) stop(`pictures.js 가 window.SpyTheme.${name} 에 자기를 올리지 않는다`);
if (!tokens.includes(`[data-theme=${name}]`)) stop(`tokens.css 에 [data-theme=${name}] 이 없다`);
const strange = [...tokens.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)\{[^{}]*\}/g)].flatMap((m) => m[1].match(/\.[a-z][\w-]*/g) ?? []).filter((c) => !PLACES.some(([, ours]) => ours.startsWith(c)));
if (strange.length) stop(`tokens.css 가 제품에 없는 자리를 고른다: ${[...new Set(strange)].join(' ')}. PLACES 에 제품의 이름을 적는다`);
const kb = Buffer.byteLength((await transformWithEsbuild(source, file, { minify: true })).code) / 1024;
if (kb > MAX_KB) stop(`줄인 그림이 ${kb.toFixed(1)}KB 다. ${MAX_KB}KB 안이어야 한다`);

const to = join(import.meta.dirname, '../src/themes', name);
mkdirSync(to, { recursive: true });
for (const f of ['pictures.js', 'map.md']) copyFileSync(join(from, f), join(to, f));
writeFileSync(join(to, 'tokens.css'), tokens);
console.log(`${name}: 그림 ${kb.toFixed(1)}KB(줄인 것), 값과 뜻의 표까지 가져왔다`);
