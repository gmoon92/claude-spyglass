#!/usr/bin/env bun
/**
 * smoke-release.ts — 만든 배포 파일 속 서버를 실제로 켜 본다. 하나라도 실패하면 1 로 끝나 업로드까지 가지 않는다.
 *
 * 사용: bun scripts/smoke-release.ts <version> [dist 폴더]
 * 호출: scripts/build-release-assets.sh 의 마지막 단계
 *
 * 대상: Homebrew 용 서버와 데스크톱 앱 안의 서버, 각각 arm64·x64. 앱 창은 띄우지 않는다.
 *   이 기계가 켤 수 없는 구조는 안에 든 Bun 버전만 본다(Intel 러너의 arm64, Rosetta 없는 Mac 의 x64).
 * 앱에 언어 폴더가 있는지도 본다. 비어 있는 폴더라 묶는 방법에 따라 말없이 빠지고, 빠지면 한국어 맥에서도 창이 영어로 처음 뜬다.
 * 격리: HOME 을 임시 폴더로 바꾸고 빈 포트를 쓴다 — 이 기계의 ~/.spyglass 와 실행 중인 서버를 건드리지 않는다.
 * 켠 폴더에는 설정 파일과 부품을 미리 둔다 — 배포본이 하나라도 읽으면 실패다.
 * 배포본은 관계 그래프를 쓰지 않는다(packages/storage-graph/src/runtime/enabled.ts). 열려고 하면 실패다.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error 타입이 없는 js 다
import { DESKTOP_TEXT } from '../packages/desktop/src/main/desktop-text.js';

type Arch = 'arm64' | 'x64';
interface Target { name: string; arch: Arch; bin: string; env: Record<string, string> }

const START_TIMEOUT_MS = 120_000; // Rosetta 로 처음 켜면 변환하느라 20초를 넘긴다(실측)
const WAIT_MS = 15_000;

const ROOT = resolve(import.meta.dir, '..');
const version = process.argv[2];
const dist = resolve(process.argv[3] ?? join(ROOT, 'dist'));
if (!version) {
  console.error('사용: bun scripts/smoke-release.ts <version> [dist 폴더]');
  process.exit(2);
}
const wantedBun = readFileSync(join(ROOT, '.bun-version'), 'utf8').trim();

/** 환경변수는 tap-template/Formula/spyglass.rb 가 넣는 것과 같다. */
function brewServer(arch: Arch): Target {
  const dir = join(dist, 'release', `spyglass-${version}-darwin-${arch}`);
  const share = join(dir, 'share', 'spyglass');
  return {
    name: `Homebrew 용 서버 ${arch}`,
    arch,
    bin: join(dir, 'bin', 'spyglass'),
    env: {
      SPYGLASS_WEB_ROOT: join(share, 'web'),
      SPYGLASS_MIGRATIONS_ROOT: join(share, 'migrations'),
      SPYGLASS_HOOKS_ROOT: join(share, 'hooks'),
      SPYGLASS_UPDATE_CHANNEL: 'brew',
      NODE_PATH: join(share, 'native', 'node_modules'),
    },
  };
}

const appResources = (arch: Arch): string => join(dist, 'desktop', arch === 'arm64' ? 'mac-arm64' : 'mac', 'Claude Spyglass.app', 'Contents', 'Resources');

/** 앱이 쓰는 말 가운데 언어 폴더가 없는 것. 중국어처럼 지역까지 붙은 폴더(zh_CN.lproj)도 그 말로 친다. */
function missingLanguages(arch: Arch): string[] {
  const folders = readdirSync(appResources(arch)).filter((name) => name.endsWith('.lproj')).map((name) => name.slice(0, -'.lproj'.length).split('_')[0]);
  return Object.keys(DESKTOP_TEXT).filter((lang) => !folders.includes(lang));
}

/** 환경변수는 packages/desktop/src/main/server-process.js 가 넣는 것과 같다. */
function appServer(arch: Arch): Target {
  const resources = appResources(arch);
  return {
    name: `앱 안의 서버 ${arch}`,
    arch,
    bin: join(resources, 'bin', 'spyglass-server'),
    env: {
      SPYGLASS_WEB_ROOT: join(resources, 'app', 'web'),
      SPYGLASS_MIGRATIONS_ROOT: join(resources, 'app', 'storage', 'migrations'),
      SPYGLASS_HOOKS_ROOT: join(resources, 'app', 'hooks'),
      SPYGLASS_UPDATE_CHANNEL: 'packaged',
    },
  };
}

function canRun(arch: Arch): boolean {
  if (arch === process.arch) return true;
  return process.platform === 'darwin' && arch === 'x64'
    && Bun.spawnSync(['arch', '-x86_64', '/usr/bin/true'], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0;
}

/** 컴파일한 실행 파일에는 「Bun v1.2.3」 이 그대로 들어 있다. */
function embeddedBun(bin: string): string {
  const found = readFileSync(bin).toString('latin1').match(/Bun v\d+\.\d+\.\d+/g) ?? [];
  return [...new Set(found)].map((v) => v.slice('Bun v'.length)).join(', ') || '없음';
}

function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return port!;
}

/** 읽히면 표시 파일을 남기는 설정 파일과 부품을 폴더에 둔다. @returns 읽힌 것의 이름 */
function plantFiles(dir: string): () => string[] {
  const mark = (name: string): string => join(dir, `read-${name}`);
  const leaveMark = (name: string): string => `require('node:fs').writeFileSync(${JSON.stringify(mark(name))}, '');\n`;
  const pkg = join(dir, 'node_modules', '@ladybugdb', 'core');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@ladybugdb/core', version: '0.0.0', main: 'index.js' }));
  writeFileSync(join(pkg, 'lbugjs.node'), '');
  writeFileSync(join(pkg, 'index.js'), leaveMark('module'));
  writeFileSync(join(dir, 'bunfig.toml'), 'preload = ["./preload.js"]\n');
  writeFileSync(join(dir, 'preload.js'), leaveMark('bunfig.toml'));
  writeFileSync(join(dir, '.env'), `SPYGLASS_DB_PATH=${mark('.env')}\n`); // 읽으면 서버가 이 자리에 DB 를 만든다
  return () => ['bunfig.toml', '.env', 'module'].filter((name) => existsSync(mark(name)));
}

async function waitFor(check: () => Promise<boolean> | boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try { if (await check()) return true; } catch { /* 아직 안 켜졌다 */ }
    await Bun.sleep(100);
  }
  return false;
}

async function collect(stream: ReadableStream<Uint8Array>, add: (text: string) => void): Promise<void> {
  const decoder = new TextDecoder();
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) add(decoder.decode(chunk, { stream: true }));
}

/** @returns 실패한 확인의 이름 */
async function smoke(target: Target): Promise<string[]> {
  const failed: string[] = [];
  const report = (name: string, ok: boolean, detail = ''): void => {
    console.log(`  ${ok ? '통과' : '실패'}  ${name}${detail && ` — ${detail}`}`);
    if (!ok) failed.push(name);
  };

  const home = mkdtempSync(join(tmpdir(), 'spyglass-smoke-'));
  const work = join(home, 'work');
  mkdirSync(work);
  const readFiles = plantFiles(work);
  const port = freePort();
  const base = `http://127.0.0.1:${port}`;
  const get = async (path: string): Promise<any> => (await fetch(base + path, { signal: AbortSignal.timeout(WAIT_MS) })).json();
  let log = '';
  const child = Bun.spawn([target.bin, 'serve'], {
    cwd: work,
    // 부르는 셸의 SPYGLASS_*·CLAUDE_* 가 섞이면 격리가 풀린다 — 필요한 것만 넘긴다
    env: {
      PATH: process.env.PATH ?? '',
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      HOME: home,
      ...target.env,
      SPYGLASS_APP_VERSION: version!,
      SPYGLASS_SERVER_HOST: '127.0.0.1',
      SPYGLASS_SERVER_PORT: String(port),
      SPYGLASS_PORT: String(port),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  void collect(child.stdout, (text) => { log += text; });
  void collect(child.stderr, (text) => { log += text; });
  const events = new AbortController();

  try {
    const up = await waitFor(async () => child.exitCode !== null || (await fetch(`${base}/health`)).status === 200, START_TIMEOUT_MS);
    if (!up || child.exitCode !== null) {
      report('/health', false, child.exitCode === null ? '응답 없음' : `켜지다 꺼짐(코드 ${child.exitCode})`);
      return failed;
    }
    const health = await get('/health');
    report('/health', health.version === version, `버전 ${health.version}`);

    const diag = await get('/api/settings/diag');
    const runningBun = (diag.data ?? diag).server?.bunVersion;
    report('Bun 버전', runningBun === wantedBun, `${runningBun} (.bun-version ${wantedBun})`);

    let received = '';
    const stream = await fetch(`${base}/events`, { signal: events.signal });
    void collect(stream.body!, (text) => { received += text; }).catch(() => { /* 끝낼 때 우리가 끊는다 */ });
    const hook = await fetch(`${base}/collect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hook_event_name: 'PostToolUse', session_id: 'smoke', cwd: home,
        tool_name: 'Read', tool_use_id: 'smoke-1', tool_input: { file_path: join(home, 'a.txt') }, tool_response: { ok: true },
      }),
    });
    report('훅 받기', hook.status === 200, String(hook.status));
    report('SSE', await waitFor(() => received.includes('event: new_request'), WAIT_MS));

    // summary.totalRequests 는 모델 호출 수라 토큰이 없는 이 훅은 들지 않는다 — 저장된 행 수를 본다
    const stored = await waitFor(async () => (await get('/api/dashboard')).data?.requests?.total_requests === 1, WAIT_MS);
    report('훅 저장·대시보드 조회', stored);
    const page = await fetch(`${base}/`);
    report('화면 파일', page.status === 200 && (page.headers.get('content-type') ?? '').includes('text/html'), String(page.status));

    // 그래프가 꺼져 있지 않으면 이 조회가 연다 — 부품을 찾는 자리도 지난다
    const flow = await get('/api/graph/unified-flow?center_kind=skill&center_name=smoke');
    const graph = (await get('/api/graph/status')).data;
    const items: { id: string }[] = (await get('/api/status')).data.items;
    const isOff = graph.client.state === 'off' && !graph.sync.running && flow.data.unavailable === true && !items.some(({ id }) => id === 'graph');
    const graphLog = log.match(/^.*\[graph-.*$/m)?.[0] ?? '';
    report('관계 그래프를 열지 않음', isOff && !graphLog, `${graph.client.state}${graphLog && `, 로그: ${graphLog.slice(0, 200)}`}`);
    report('켠 폴더의 파일을 읽지 않음', readFiles().length === 0, readFiles().join(', '));
  } catch (err) {
    report('확인 도중 오류', false, String(err));
  } finally {
    events.abort();
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      const code = await Promise.race([child.exited, Bun.sleep(30_000).then(() => null)]);
      if (code === null) child.kill('SIGKILL');
      report('정상 종료', code === 0, code === null ? '30초 안에 안 꺼짐' : `코드 ${code}`);
    }
    await child.exited;
    if (failed.length > 0) console.log(`  서버 로그(끝부분):\n${log.slice(-3000).replace(/^/gm, '    ')}`);
    rmSync(home, { recursive: true, force: true });
  }
  return failed;
}

const failures: string[] = [];
for (const arch of ['arm64', 'x64'] as const) {
  const missing = missingLanguages(arch);
  console.log(`[smoke] 앱 ${arch} 의 언어 폴더 — ${missing.length === 0 ? '통과' : `없음: ${missing.join(', ')}`}`);
  if (missing.length > 0) failures.push(`앱 ${arch}: 언어 폴더 없음(${missing.join(', ')})`);
}
for (const target of [brewServer('arm64'), brewServer('x64'), appServer('arm64'), appServer('x64')]) {
  console.log(`[smoke] ${target.name}`);
  if (canRun(target.arch)) {
    failures.push(...(await smoke(target)).map((name) => `${target.name}: ${name}`));
    continue;
  }
  const bun = embeddedBun(target.bin);
  console.log(`  건너뜀 이 기계(${process.arch})에서 켤 수 없다 — 안에 든 Bun 버전만 본다: ${bun}`);
  if (bun !== wantedBun) failures.push(`${target.name}: Bun 버전 ${bun}`);
}
if (failures.length > 0) {
  console.error(`[smoke] 실패 ${failures.length}건 — 이 파일은 올리지 않는다\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('[smoke] 모두 통과');
process.exit(0);
