/**
 * tools/readme-shots/shoot.ts — README 의 그림을 언어마다 다시 찍는다
 *
 * 사용: bun tools/readme-shots/shoot.ts [en ko ja zh] [--scene today]… [--port 45396] [--out docs/images]
 *   지어낸 30일을 임시 폴더에 만들고, 시험 서버를 켜고, 앱 창(tools/app-preview)으로 찍고, 모두 끄고 지운다.
 *   창은 앞으로 나오지 않는다. 쓰는 앱과 운영 서버(45277)는 건드리지 않는다.
 *   다른 언어의 글이 화면에 있으면 그림을 남기지 않고 실패로 끝난다.
 *
 * 먼저 bun run web:build. 호출 흐름: shoot.ts → copy-code.ts → record/day.ts(기록) → 서버(record/clock.ts 를 얹어) → app-preview → finish.html(줄이기)
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { copyCode } from './copy-code';
import { strangeWords } from './language';
import { early, MENUBAR, WORDS } from './page';
import { CART, LANGS, NOW, SCENES, WORK, type Lang, type Scene } from './scenes';
import { freshWork, removeWork } from './work-folder';

const HERE = import.meta.dir, REPO = resolve(HERE, '../..');
const WIDTH = 1400, MAX_BYTES = 200_000, WINDOW = '1200x762', CORNER = 12;
const LIVE_PORT = 45277;
/** 켜고 채우는 데 주는 시간. 그 뒤의 정해진 때에 찍어야 언어마다 수가 같다. 시계는 앞으로만 간다. */
const READY_MS = 180_000, EACH_MS = 20_000;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { scene: { type: 'string', multiple: true }, port: { type: 'string', default: '45396' }, out: { type: 'string', default: join(REPO, 'docs/images') }, keep: { type: 'boolean' } },
});
const langs = positionals.length > 0 ? positionals as Lang[] : [...LANGS];
const port = Number(values.port);
const wanted = (s: Scene): boolean => !values.scene || values.scene.some((n) => s.name === n || s.name.startsWith(`${n}-`) && n === 'themes');
for (const l of langs) if (!LANGS.includes(l)) throw new Error(`모르는 언어: ${l}`);
if (!SCENES.some(wanted)) throw new Error(`모르는 장면: ${values.scene}`);
if (!(port > 1024) || port === LIVE_PORT) throw new Error(`쓸 수 없는 포트: ${values.port}`);
if (!existsSync(join(REPO, 'packages/web/dist/index.html'))) throw new Error('화면이 없다. 먼저 bun run web:build');

const origin = `http://127.0.0.1:${port}`;
/** 지우는 것은 temp 와 WORK 둘뿐이다. WORK 는 이 도구의 표시가 있을 때만 지운다(work-folder.ts). */
const temp = mkdtempSync('/private/tmp/readme-shots-');
const CODE = join(temp, 'code');
const clock = join(temp, 'clock');
let shift = 0;
/** 시험 서버와 창의 지금을 정한다. */
function setClock(at: number): void { shift = at - Date.now(); writeFileSync(clock, String(shift)); }
let server: ChildProcess | null = null;

// ── 창 ──────────────────────────────────────────────────────────────

const windowName = `readme-shots-${port}`;
function preview(...args: string[]): string {
  const r = spawnSync('node', [join(REPO, 'tools/app-preview/app-preview'), ...args, '--name', windowName], { encoding: 'utf8', maxBuffer: 64e6 });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout).trim());
  return r.stdout.trim();
}
const inPage = (code: string): string => preview('eval', code);

// ── 서버 ────────────────────────────────────────────────────────────

const answers = async (): Promise<boolean> => fetch(`${origin}/health`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false);

async function startServer(lang: Lang, asks: boolean): Promise<void> {
  const state = mkdtempSync(join(temp, `${lang}-`)), home = join(state, 'home');
  freshWork(WORK);
  const made = spawnSync('bun', [join(CODE, 'tools/readme-shots/record/day.ts'), state, CODE], { encoding: 'utf8', env: { ...process.env, SEED_LANG: lang, SEED_NOW: String(NOW), SEED_WORK: WORK, SEED_ASK: asks ? '1' : '0' } });
  if (made.status !== 0) throw new Error(`기록을 만들지 못했다: ${made.stderr}`);
  // 훅이 이어져 있지 않으면 첫 화면이 「기록이 들어오지 않습니다」가 된다.
  const settings = JSON.parse(readFileSync(join(CODE, 'docs/examples/settings.hooks.full.json'), 'utf8'));
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ ...settings, env: { SPYGLASS_DIR: CODE } }));
  mkdirSync(join(home, '.spyglass'), { recursive: true });
  setClock(NOW);
  const log = openSync(join(state, 'server.log'), 'w');
  server = spawn('bun', ['run', `--preload=${join(CODE, 'tools/readme-shots/record/clock.ts')}`, join(CODE, 'packages/server/src/index.ts'), 'serve'], {
    cwd: CODE, stdio: ['ignore', log, log],
    env: {
      ...process.env, HOME: home, SPYGLASS_HOME: join(home, '.spyglass'), SPYGLASS_PORT: String(port), SPYGLASS_LEGACY_PORTS: '', SPYGLASS_PID_FILE: join(state, 'server.pid'),
      SPYGLASS_DB_PATH: join(state, 'spyglass.db'), SPYGLASS_SKIP_BOOT_PREREQS: '1', SPYGLASS_DIR: CODE, SPYGLASS_RETENTION_DAYS: '3650', SHOTS_CLOCK: clock,
    },
  });
  await until('서버가 켜지지 않았다', 45, () => { if (server?.exitCode !== null) throw new Error(`서버가 꺼졌다\n${readFileSync(join(state, 'server.log'), 'utf8').slice(-2_000)}`); return answers(); }, () => readFileSync(join(state, 'server.log'), 'utf8').slice(-2_000));
  // 하루 합계, 반복되는 문제, 코드 이력은 켠 서버가 채운다. 다 채우고 수가 더 늘지 않을 때 찍는다.
  const asked = ['/api/again', '/api/talks?limit=5', `/api/code/file?${new URLSearchParams({ path: CART })}`];
  let before = '', same = 0, left = '';
  await until('기록을 다 채우지 못해 찍지 않는다', 120, async () => {
    const got = await Promise.all(asked.map((p) => fetch(origin + p).then((r) => r.json(), () => null))) as Array<{ data?: { filling?: boolean; rows?: unknown[]; edits?: unknown[] } } | null>;
    const [again, , code] = got, found = [again?.data?.rows?.length ?? 0, code?.data?.edits?.length ?? 0];
    const filling = ['반복되는 문제', '대화', '코드 이력'].filter((_, i) => got[i]?.data?.filling !== false);
    left = filling.length > 0 ? `채우는 중이거나 답이 없는 것: ${filling.join(', ')}` : `반복되는 문제 ${found[0]}건, 코드 고침 ${found[1]}건에서 멈추거나 바뀌었다`;
    const text = JSON.stringify([again?.data?.rows, found]);
    same = text === before && filling.length === 0 && found.every((n) => n > 0) ? same + 1 : 0;
    before = text;
    return same >= 4;
  }, () => left);
}

async function stopServer(): Promise<void> {
  const mine = server;
  server = null;
  if (!mine || mine.exitCode !== null) return;
  const gone = new Promise((done) => mine.once('exit', done));
  mine.kill();
  const timer = setTimeout(() => mine.kill('SIGKILL'), 8_000);
  await gone;
  clearTimeout(timer);
}

async function until(why: string, seconds: number, ready: () => boolean | Promise<boolean>, more = (): string => ''): Promise<void> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await Bun.sleep(500)) if (await ready()) return;
  throw new Error(`${why}\n${more()}`);
}

// ── 찍기 ────────────────────────────────────────────────────────────

const strange: string[] = [];

async function shoot(lang: Lang, scene: Scene): Promise<{ file: string; crop?: number[] }> {
  const first = join(temp, 'early.js'), look = join(temp, 'window.json'), name = `${lang}-${scene.name}.png`;
  const menubar = scene.name === 'menubar';
  const at = NOW + READY_MS + EACH_MS * SCENES.indexOf(scene);
  if (Date.now() + shift > at) console.log(`${lang} ${scene.name}: 늦어서 시각이 맞지 않는다. 다른 언어와 수가 다를 수 있다`); else setClock(at);
  writeFileSync(first, early(lang, scene, shift));
  writeFileSync(look, JSON.stringify(menubar ? {} : { titleBarStyle: 'hidden', trafficLightPosition: { x: 18, y: 19 } }));
  preview(origin + scene.path, '--before', first, '--window', look, '--size', scene.size ?? WINDOW, scene.light ? '--light' : '--dark');
  await until(`${lang} ${scene.name}: 화면이 서지 않았다`, 20, () => inPage(`!!document.querySelector(${JSON.stringify(scene.until)})`) === 'true', () => preview('errors'));
  // 늦게 오는 칸이 모두 설 때까지.
  let text = '', same = 0;
  await until(`${lang} ${scene.name}: 글이 계속 바뀐다`, 20, () => { const next = inPage(WORDS); same = next === text ? same + 1 : 0; text = next; return same >= 3; });
  const found = strangeWords(lang, text);
  if (found.length > 0) strange.push(`${lang} ${scene.name}: ${found.slice(0, 12).join(', ')}`);
  let crop: number[] | undefined;
  if (menubar) {
    const bar = Number(WINDOW.split('x')[1]) - Number(inPage('innerHeight'));
    crop = JSON.parse(inPage(MENUBAR)) as number[];
    crop[1]! += bar;
  }
  preview('--shot', join(temp, 'shots', name), '--wait', '1500');
  return { file: name, crop };
}

/** 줄이고 붙여 그림 하나로 남긴다. */
function finish(lang: Lang, name: string, shots: Array<{ file: string; crop?: number[] }>): void {
  const menubar = name === 'menubar';
  preview(join(temp, 'shots/finish.html'), '--window', join(temp, 'none.json'), '--size', WINDOW);
  const made = inPage(`finish(${JSON.stringify({
    shots: shots.map((s) => ({ src: s.file, crop: s.crop, round: menubar ? 0 : CORNER })), width: menubar ? 768 : WIDTH, gap: 24, max: MAX_BYTES, windowWidth: 1200,
  })})`);
  if (!/^[A-Za-z0-9+/=]{1000,}$/.test(made)) throw new Error(`${lang} ${name}: 그림을 줄이지 못했다\n${made.slice(0, 400)}`);
  const out = join(resolve(values.out), lang, `${name}.webp`), bytes = Buffer.from(made, 'base64');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  console.log(`${out} (${Math.round(bytes.length / 1000)}KB)`);
}

async function main(): Promise<void> {
  if (await answers() || spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).stdout.length > 0) throw new Error(`포트 ${port} 를 이미 쓰고 있다. 끄지 않는다. --port 로 다른 것을 준다`);
  // 남의 폴더가 있으면 창을 켜기 전에 멈춘다.
  freshWork(WORK);
  mkdirSync(join(temp, 'shots'), { recursive: true });
  copyFileSync(join(HERE, 'finish.html'), join(temp, 'shots/finish.html'));
  await copyCode(REPO, CODE);
  // 창은 처음 켤 때만 오래 걸린다. 시계를 맞추기 전에 켜 둔다.
  setClock(NOW);
  preview(join(temp, 'shots/finish.html'), '--size', WINDOW);
  for (const lang of langs) {
    const taken = new Map<string, Awaited<ReturnType<typeof shoot>>>();
    for (const asks of [false, true]) {
      const scenes = SCENES.filter((s) => wanted(s) && (s.asks ?? false) === asks);
      if (scenes.length === 0) continue;
      await startServer(lang, asks);
      for (const s of scenes) taken.set(s.name, await shoot(lang, s));
      await stopServer();
    }
    if (strange.length > 0) throw new Error(`다른 언어의 글이 섞였다\n${strange.join('\n')}`);
    const themes = [...taken].filter(([n]) => n.startsWith('themes-'));
    for (const [n, shot] of taken) if (!n.startsWith('themes-')) finish(lang, n, [shot]);
    if (themes.length > 0) finish(lang, 'themes', themes.map(([, shot]) => shot));
  }
}

let cleaned = false;
async function clean(): Promise<void> {
  if (cleaned) return;
  cleaned = true;
  try { preview('--stop'); } catch { /* 떠 있지 않다 */ }
  await stopServer();
  removeWork(WORK);
  if (values.keep) console.log(`남겨 둠: ${temp}`); else rmSync(temp, { recursive: true, force: true });
}
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => void clean().then(() => process.exit(130)));
try { await main(); } catch (e) { console.error(`readme-shots: ${(e as Error).message}`); process.exitCode = 1; } finally { await clean(); }
