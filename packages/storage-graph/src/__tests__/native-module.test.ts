/**
 * native-module.test.ts — 네이티브 모듈 열기가 잠깐 거부돼도 그래프가 꺼진 채로 남지 않는다.
 *
 * 왜: 기계가 바쁠 때 네이티브 파일 open() 이 EPERM 으로 거부됐다가 잠시 뒤 되는 일이 있었다. 첫 실패로 굳으면
 *   서버를 다시 띄울 때까지 그래프가 꺼진다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { bundledModulePath, loadNativeModule, type NativeModuleLoader } from '../runtime/native-module';

let warn: ReturnType<typeof spyOn>;
beforeEach(() => { warn = spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warn.mockRestore(); });

const denied = (message = 'EPERM: operation not permitted, open'): Error => Object.assign(new Error(message), { code: 'EPERM' });

/** step 마다 실패를 정해 두는 로더. 기다린 시간은 모으기만 한다. */
function fakeLoader(steps: { probe?: Error[]; load?: Error[] }) {
  const waits: number[] = [];
  const calls = { probe: 0, load: 0 };
  const next = (kind: 'probe' | 'load') => { const err = steps[kind]?.[calls[kind]++]; if (err) throw err; };
  const loader: NativeModuleLoader = {
    probe: async () => next('probe'),
    load: () => { next('load'); return { loaded: true }; },
    wait: async (ms) => { waits.push(ms); },
  };
  return { loader, waits, calls };
}

describe('loadNativeModule', () => {
  it('열기가 거부되면 간격을 두고 다시 한다', async () => {
    const dlopenDenied = new Error('dlopen(/x/lbugjs.node, 0x0001): tried: (errno=1)');
    const { loader, waits, calls } = fakeLoader({ probe: [denied(), denied()], load: [dlopenDenied] });
    expect(await loadNativeModule(loader)).toEqual({ loaded: true });
    expect(waits).toEqual([500, 500, 500]);
    expect(calls.load).toBe(2); // 거부된 동안은 이벤트 루프를 막는 load 를 부르지 않는다
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('계속 거부되면 20번에서 그만둔다', async () => {
    const { loader, calls } = fakeLoader({ probe: Array.from({ length: 50 }, () => denied()) });
    await expect(loadNativeModule(loader)).rejects.toThrow('EPERM');
    expect(calls.probe).toBe(20);
  });

  it('설치되지 않은 것 같은 다른 실패는 바로 던진다', async () => {
    const { loader, waits } = fakeLoader({ load: [new Error("Cannot find module '@ladybugdb/core'")] });
    await expect(loadNativeModule(loader)).rejects.toThrow('Cannot find module');
    expect(waits).toEqual([]);
  });

  it('실제 모듈을 연다', async () => {
    const native = await loadNativeModule();
    expect(typeof (native.default ?? native).Database).toBe('function');
  }, 30_000);
});

describe('배포본의 부품 찾기', () => {
  let dir: string;
  beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'graph-bundled-'))); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** 어디 것이 열렸는지 where 로 알 수 있는 부품. @returns 부품이 든 node_modules */
  function putModule(where: string): string {
    const root = join(dir, where, 'node_modules');
    const pkg = join(root, '@ladybugdb/core');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@ladybugdb/core', main: 'index.js' }));
    writeFileSync(join(pkg, 'lbugjs.node'), '');
    writeFileSync(join(pkg, 'index.js'), `module.exports = { where: ${JSON.stringify(where)} };`);
    return root;
  }

  it('절대 경로로 준 폴더에서만 찾고, 없으면 없다고 던진다', () => {
    const bundled = putModule('bundled');
    expect(bundledModulePath(['', 'relative', join(dir, 'none'), bundled].join(delimiter))).toBe(join(bundled, '@ladybugdb/core/index.js'));
    expect(() => bundledModulePath('')).toThrow('Cannot find package');
    expect(() => bundledModulePath('node_modules')).toThrow('Cannot find package');
  });

  it('컴파일한 실행 파일은 함께 넣은 부품만 읽는다', () => {
    const bundled = putModule('bundled');
    putModule('work');
    const entry = join(dir, 'entry.ts');
    writeFileSync(entry, `import { loadNativeModule } from ${JSON.stringify(join(import.meta.dir, '../runtime/native-module.ts'))};
      loadNativeModule().then((m: any) => console.log(m.where), (err) => console.log(err.message));`);
    const bin = join(dir, 'app');
    const built = Bun.spawnSync([process.execPath, 'build', '--compile', entry, '--outfile', bin], { cwd: dir, stderr: 'pipe' });
    expect({ code: built.exitCode, err: built.exitCode === 0 ? '' : built.stderr.toString() }).toEqual({ code: 0, err: '' });
    const run = (NODE_PATH?: string): string =>
      Bun.spawnSync([bin], { cwd: join(dir, 'work'), env: { PATH: process.env.PATH, HOME: dir, ...(NODE_PATH ? { NODE_PATH } : {}) } }).stdout.toString().trim();
    expect(run(bundled)).toBe('bundled');
    expect(run()).toContain('Cannot find package');
  }, 60_000);
});

describe('설치본(컴파일한 실행 파일)', () => {
  it('그래프를 열지 않는다 — 부품을 읽지 않고 로그도 없다', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'graph-shipped-')));
    try {
      // 켠 폴더와 NODE_PATH 에 부품이 있어도 읽으면 안 된다
      const modules = join(dir, 'node_modules');
      const pkg = join(modules, '@ladybugdb/core');
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@ladybugdb/core', main: 'index.js' }));
      writeFileSync(join(pkg, 'lbugjs.node'), '');
      writeFileSync(join(pkg, 'index.js'), "console.log('부품을 읽음');");
      const entry = join(dir, 'entry.ts');
      writeFileSync(entry, `import { deleteOldGraphData, getLadybugClient, getLadybugClientStatus, restartGraphSyncWorker, startGraphSyncWorker, stopGraphSyncWorker } from ${JSON.stringify(join(import.meta.dir, '../index.ts'))};
        startGraphSyncWorker();
        await Bun.sleep(600);
        await deleteOldGraphData(Date.now());
        const opened = await getLadybugClient().then(() => '열림', (err) => err.name);
        const { running } = restartGraphSyncWorker();
        stopGraphSyncWorker();
        console.log(JSON.stringify({ opened, running, status: getLadybugClientStatus() }));`);
      const bin = join(dir, 'app');
      const built = Bun.spawnSync([process.execPath, 'build', '--compile', entry, '--outfile', bin], { cwd: dir, stderr: 'pipe' });
      expect({ code: built.exitCode, err: built.exitCode === 0 ? '' : built.stderr.toString() }).toEqual({ code: 0, err: '' });
      const home = join(dir, 'home');
      const run = Bun.spawnSync([bin], { cwd: dir, env: { PATH: process.env.PATH, HOME: home, SPYGLASS_HOME: home, NODE_PATH: modules }, stderr: 'pipe' });
      expect(run.stderr.toString()).toBe('');
      expect(run.stdout.toString().trim()).toBe(JSON.stringify({ opened: 'LadybugUnavailableError', running: false, status: { state: 'off', error: null } }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('Bun 의 모듈 읽기', () => {
  it('한 번 실패한 require 는 다시 부르면 다시 읽는다 — import 는 실패를 기억한다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'graph-native-'));
    try {
      const failsOnce = (name: string): string => {
        mkdirSync(join(dir, name));
        const file = join(dir, name, 'index.cjs');
        writeFileSync(file, `globalThis.${name} = (globalThis.${name} ?? 0) + 1; if (globalThis.${name} < 2) throw new Error('denied'); module.exports = { ok: true };`);
        return file;
      };
      const required = failsOnce('requiredOnce');
      expect(() => import.meta.require(required)).toThrow('denied');
      expect(import.meta.require(required)).toEqual({ ok: true });

      const imported = failsOnce('importedOnce');
      await expect(import(imported)).rejects.toThrow('denied');
      await expect(import(imported)).rejects.toThrow('denied');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
