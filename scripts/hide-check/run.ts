/**
 * run.ts — 지어낸 무작위 값 9,200개를 기록에 넣고, 서버의 모든 주소와 복사하는 글에 얼마나 남는지 센다.
 *
 * 쓰는 법: bun run hide-check (1분쯤 걸린다). 다른 값으로 세려면 RANDOM_SEED=<수> 를 앞에 붙인다.
 * 언제: packages/types 의 hide-*.ts 나 글을 저장하고 자르는 곳을 고친 뒤. 함수만 보는 빠른 시험은 hide-random.test.ts 다.
 * 통째로 남은 값이 있으면 1 로 끝난다. 조각은 가운데에서 잘린 값의 앞부분이라 수만 적는다.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Left, Result } from './seen';

/** every-route.ts 의 기록은 한 번에 일곱 종류까지만 받는다. */
const JOBS = [{ file: 'routes.ts', parts: 8 }, { file: 'copies.ts', parts: 6 }];
const root = join(import.meta.dir, '../..');
const out = mkdtempSync(join(tmpdir(), 'hide-check-'));
let failed = false;

for (const { file, parts } of JOBS) {
  const results = await Promise.all(Array.from({ length: parts }, async (_, part) => {
    const to = join(out, `${file}-${part}.json`);
    const env = { ...process.env, HIDE_CHECK_PART: String(part), HIDE_CHECK_PARTS: String(parts), HIDE_CHECK_OUT: to };
    const run = Bun.spawn(['bun', 'test', `./scripts/hide-check/${file}`], { cwd: root, env, stdout: 'ignore', stderr: 'pipe' });
    const said = await new Response(run.stderr).text();
    if ((await run.exited) === 0) return JSON.parse(readFileSync(to, 'utf8')) as Result;
    console.log(`${file} 의 ${part}번 조각이 끝나지 못했다\n${said.slice(-2_000)}`);
    failed = true;
    return null;
  }));
  show(file, results.filter((one) => one !== null));
}
rmSync(out, { recursive: true, force: true });
process.exit(failed ? 1 : 0);

function show(file: string, results: Result[]): void {
  const where = new Map<string, { asked: number; hid: number; left: Left[] }>();
  for (const [name, one] of results.flatMap((r) => Object.entries(r.where))) {
    const sum = where.get(name) ?? { asked: 0, hid: 0, left: [] };
    where.set(name, { asked: sum.asked + one.asked, hid: sum.hid + one.hid, left: [...sum.left, ...one.left] });
  }
  const left = [...where.values()].flatMap((one) => one.left);
  const whole = left.filter((one) => one.whole).length;
  const silent = [...new Set(results.flatMap((r) => r.silent))];
  if (whole > 0 || silent.length > 0) failed = true;
  const asked = [...where.values()].reduce((n, one) => n + one.asked, 0);
  console.log(`\n== ${file}: ${asked.toLocaleString()}번 물음, 통째로 남은 것 ${whole}, 조각 ${left.length - whole}`);
  if (silent.length > 0) console.log(`답을 주지 않은 주소: ${silent.join(', ')}`);
  // 가린 곳이 0 이면 값이 그 자리를 지나가지 않은 것이라 남은 것이 없어도 적는다
  for (const [name, one] of where) {
    const seen = one.asked > 0 ? `물음 ${one.asked}, 가린 곳 ${one.hid}, ` : '';
    console.log(`  ${name}: ${seen}통째 ${one.left.filter((l) => l.whole).length}, 조각 ${one.left.filter((l) => !l.whole).length}`);
  }
  for (const [kind, list] of Object.entries(Object.groupBy(left, (one) => one.kind))) {
    console.log(`  [${kind}] 통째 ${list!.filter((l) => l.whole).length}, 조각 ${list!.filter((l) => !l.whole).length}, 가장 길게 ${Math.max(...list!.map((l) => l.chars))}자`);
  }
}
