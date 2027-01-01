/**
 * spyglass open — 맥에 앱이 있으면 앱을, 없으면 브라우저를 연다.
 * PATH 에 가짜 open 만 두고 따로 띄운다 — 진짜 앱과 브라우저를 열지 않고, 포트와 집 폴더도 따로다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../../../..');
const MISSING = 'LSCopyApplicationURLsForBundleIdentifier() failed while trying to determine the application';
const APP = '-b com.spyglass.desktop';

it('install.sh 가 치는 세 줄은 README 의 까는 법과 같다', () => {
  const linesOf = (file: string): string[] => readFileSync(join(ROOT, file), 'utf8').split('\n').map((l) => l.trim().replaceAll('"', ''));
  const script = linesOf('scripts/install.sh');
  const first = script.indexOf('brew tap gmoon92/spyglass');
  const commands = script.slice(first, first + 3);
  expect(commands[2]).toBe('brew install --cask gmoon92/spyglass/spyglass-app');
  for (const file of ['README.md', 'README_ko.md', 'README_ja.md', 'README_zh.md', 'README_zh-TW.md']) {
    const lines = linesOf(file);
    const at = lines.indexOf(commands[0]!);
    expect([file, lines.slice(at, at + 3)]).toEqual([file, commands]);
  }
});

describe.skipIf(process.platform !== 'darwin')('맥', () => {
  let dir: string;
  let server: ReturnType<typeof Bun.serve>;
  /** 멈춘 서버의 port 는 0 이고, 0 을 넘기면 기본 포트로 간다. 그래서 켰을 때의 것을 쓴다. */
  let port: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spyglass-open-'));
    server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') });
    port = String(server.port);
  });
  afterEach(async () => {
    await server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });

  const called = (): string[] => (existsSync(join(dir, 'called')) ? readFileSync(join(dir, 'called'), 'utf8').trim().split('\n') : []);

  /** says, exit: 앱을 열라고 했을 때 가짜 open 이 적는 말과 끝나는 값. 주소를 열라고 하면 늘 된다. */
  async function open(says: string, exit: number): Promise<{ code: number; out: string }> {
    writeFileSync(join(dir, 'open'), `#!/bin/sh\necho "$@" >> "${join(dir, 'called')}"\n[ "$1" = "-b" ] || exit 0\necho "${says}" >&2\nexit ${exit}\n`);
    chmodSync(join(dir, 'open'), 0o755);
    const run = `const { openCommand } = await import(${JSON.stringify(join(import.meta.dir, '../open.ts'))}); await openCommand();`;
    const child = Bun.spawn([process.execPath, '-e', run], {
      cwd: dir,
      env: { PATH: dir, HOME: dir, TMPDIR: dir, SPYGLASS_HOME: dir, SPYGLASS_SERVER_PORT: port },
      stdout: 'pipe', stderr: 'pipe',
    });
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, out: out + err };
  }

  it('앱이 있으면 앱만 연다', async () => {
    expect(await open('', 0)).toEqual({ code: 0, out: '[Open] Opened Claude Spyglass.\n' });
    expect(called()).toEqual([APP]);
  }, 30_000);

  it('앱이 없으면 서버의 화면을 브라우저로 연다', async () => {
    const url = `http://127.0.0.1:${port}`;
    expect(await open(MISSING, 1)).toEqual({ code: 0, out: `[Open] Opened ${url}\n` });
    // 브라우저는 기다리지 않고 연다.
    for (let i = 0; i < 100 && called().length < 2; i++) await Bun.sleep(50);
    expect(called()).toEqual([APP, url]);
  }, 30_000);

  it('앱이 없고 서버도 꺼져 있으면 켜는 명령을 적는다', async () => {
    await server.stop(true);
    const { code, out } = await open(MISSING, 1);
    expect(code).toBe(1);
    expect(out).toContain('spyglass start');
    expect(called()).toEqual([APP]);
  }, 30_000);

  it('앱이 있는데 못 열면 브라우저로 넘어가지 않고 그렇다고 적는다', async () => {
    const { code, out } = await open('The application cannot be opened', 1);
    expect(code).toBe(1);
    expect(out).toContain('Could not open the app');
    expect(called()).toEqual([APP]);
  }, 30_000);
});
