/**
 * scripts/structure/check.ts — 저장소의 코드를 읽어 규칙에 대고, 지금 어기는 목록(known.json)과 견준다.
 *
 * 목록은 규칙 → 파일 → 수다. 늘면 실패하고 줄면 통과한다. 줄었을 때 `bun run structure:lower` 를 돌리면 목록도 그만큼 내려간다. 올리는 길은 없다.
 */
import { Glob } from 'bun';
import { join } from 'node:path';
import { RULES, type Found, type Rule, type Source } from './rules';

export type Known = Record<string, Record<string, number>>;
export interface Broken { rule: Rule; path: string; found: Found[]; known: number }

const ROOT = join(import.meta.dir, '../..');
const KNOWN = join(import.meta.dir, 'known.json');
/** 시험과 시험을 돕는 것은 일부러 안쪽을 부른다. */
const NOT_SHIPPED = /\/(?:__tests__|__helpers__|test-support|dist|node_modules)\/|\.test\.[jt]sx?$/;

/** 맥은 막 쓴 파일을 보안 검사가 읽는 동안 잠깐 못 열게 한다(EPERM). 그때만 조금 뒤에 다시 연다. */
async function readText(path: string, left = 8): Promise<string> {
  try {
    return await Bun.file(path).text();
  } catch (error) {
    if (left === 0 || (error as { code?: string }).code !== 'EPERM') throw error;
    await Bun.sleep(250);
    return readText(path, left - 1);
  }
}

export async function readSources(root = ROOT): Promise<Source[]> {
  const paths = [...new Glob('packages/*/src/**/*.{ts,tsx,js,jsx,cjs,css}').scanSync(root)].filter((path) => !NOT_SHIPPED.test(path)).sort();
  return Promise.all(paths.map(async (path) => ({ path, text: await readText(join(root, path)) })));
}

export const readKnown = (): Promise<Known> => Bun.file(KNOWN).json();

export function findBroken(rule: Rule, sources: Source[], known: Known): { more: Broken[]; total: number; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const more: Broken[] = [];
  for (const source of sources) {
    const found = rule.find(source);
    if (found.length === 0) continue;
    counts[source.path] = found.length;
    const was = known[rule.name]?.[source.path] ?? 0;
    if (found.length > was) more.push({ rule, path: source.path, found, known: was });
  }
  return { more, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

/** 알던 수보다 늘어난 파일마다 무엇이 왜 안 되고 어디를 쓰라는 한 줄과, 걸린 자리. */
export const sayBroken = ({ rule, path, found, known }: Broken): string =>
  `[${rule.name}] ${rule.say}\n${found.map(({ line, what }) => `    ${path}:${line}  ${what.slice(0, 100)}`).join('\n')}${known ? `\n    (${known}곳은 알던 것이다. 지금 ${found.length}곳)` : ''}`;

/** 줄어든 만큼만 내린다. 늘어난 것은 그대로 두어 시험이 계속 실패하게 한다. */
export function lowered(known: Known, now: Known): Known {
  return Object.fromEntries(Object.entries(known).map(([rule, files]) => [rule, Object.fromEntries(
    Object.entries(files).map(([path, was]) => [path, Math.min(was, now[rule]?.[path] ?? 0)] as const).filter(([, n]) => n > 0),
  )]));
}

if (import.meta.main) {
  const [mode, root] = process.argv.slice(2);
  const sources = await readSources(root);
  const now: Known = Object.fromEntries(RULES.map((rule) => [rule.name, findBroken(rule, sources, {}).counts]));
  const write = (next: Known): Promise<number> => Bun.write(KNOWN, `${JSON.stringify(next, null, 2)}\n`);
  if (mode === 'lower') await write(lowered(await readKnown(), now));
  else if (mode === 'first' && !(await Bun.file(KNOWN).exists())) await write(now);
  const known = await readKnown();
  for (const rule of RULES) {
    const { total, counts, more } = findBroken(rule, sources, known);
    console.log(`${String(total).padStart(4)}곳 ${String(Object.keys(counts).length).padStart(3)}파일  ${rule.name}${more.length ? `  늘어남 ${more.map((b) => `${b.path} ${b.known}→${b.found.length}`).join(', ')}` : ''}`);
  }
}
