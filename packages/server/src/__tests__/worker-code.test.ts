/**
 * runtime/worker-code — 파일 열기가 가끔 거부돼도 Worker 코드를 묶고, 한 번 묶으면 다시 읽지 않는다.
 */
import { afterAll, describe, expect, it, setDefaultTimeout, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleWorker, runtimeWorkerSpec, workerCodeUrl, type WorkerCodeIo } from '../runtime/worker-code';

setDefaultTimeout(30_000);

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-worker-code-')));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));
const file = (name: string, text: string): string => {
  writeFileSync(join(TMP, name), text);
  return join(TMP, name);
};
const COMPUTE = join(import.meta.dir, '../docs-health/compute-worker.ts');
const denied = (path: string) => Object.assign(new Error(`EPERM: operation not permitted, open '${path}'`), { code: 'EPERM' });

/** 같은 파일·경로를 앞에서 times 번 거부한 뒤 열어 준다. */
function denying(times: number): WorkerCodeIo & { opened: Map<string, number> } {
  const opened = new Map<string, number>();
  const gate = (key: string) => {
    const n = (opened.get(key) ?? 0) + 1;
    opened.set(key, n);
    if (n <= times) throw denied(key);
  };
  return {
    opened,
    read: async (path) => { gate(path); return readFile(path, 'utf8'); },
    resolve: (specifier, fromDir) => { gate(`${fromDir}|${specifier}`); return Bun.resolveSync(specifier, fromDir); },
  };
}

/** 묶은 코드로 띄운 Worker 의 첫 메시지. */
const firstMessage = (url: string) => new Promise<unknown>((resolve, reject) => {
  const w = new Worker(url);
  w.onmessage = (e) => { w.postMessage({ type: 'close' }); resolve(e.data); };
  w.onerror = (e) => reject(new Error(e.message));
});

describe('bundleWorker', () => {
  it('문서 건강 Worker 의 모든 파일과 경로가 두 번씩 거부돼도 묶고, 그 코드로 Worker 가 준비된다', async () => {
    const io = denying(2);
    const code = await bundleWorker(COMPUTE, io);
    expect(io.opened.size).toBeGreaterThan(100);
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    expect(await firstMessage(url)).toEqual({ ready: true });
  });

  it('제 폴더(import.meta.dir)는 원래 폴더로 남고, 문서 건강 Worker 에 파일 위치에 기대는 코드가 남지 않는다', async () => {
    file('dep.ts', 'export const here = import.meta.dir;');
    const entry = file('where.ts', "import { here } from './dep'; self.postMessage(here); self.onmessage = () => process.exit(0);");
    expect(await firstMessage(await workerCodeUrl(entry))).toBe(TMP);
    expect((await bundleWorker(COMPUTE)).match(/import\.meta\.(dir|dirname|url|path|file|filename)\b/g)).toBeNull();
  });

  it.each(['cleanup-worker.ts', 'cas-stats-worker.ts'])('%s 도 파일 위치에 기대는 코드 없이 묶여 뜬다', async (name) => {
    const url = await runtimeWorkerSpec(name);
    expect(url).toStartWith('blob:');
    expect((await (await fetch(url)).text()).match(/import\.meta\.(dir|dirname|url|path|file|filename)\b/g)).toBeNull();
    // 없는 DB 를 주면 불러온 뒤 { ok: false } 로 답한다.
    const w = new Worker(url);
    const reply = await new Promise<unknown>((resolve, reject) => {
      w.onmessage = (e) => resolve(e.data);
      w.onerror = (e) => reject(new Error(e.message));
      w.postMessage({ op: 'preview', cutoffs: [], dbPath: join(TMP, 'no-folder/none.db') });
    });
    w.postMessage({ type: 'close' });
    expect(reply).toEqual({ ok: false, error: expect.stringContaining('unable to open') });
  });

  it('조회 Worker 도 파일 위치에 기대는 코드 없이 묶여 뜬다', async () => {
    const url = await runtimeWorkerSpec('read-worker.ts');
    expect(url).toStartWith('blob:');
    expect((await (await fetch(url)).text()).match(/import\.meta\.(dir|dirname|url|path|file|filename)\b/g)).toBeNull();
    expect(await firstMessage(url)).toEqual({ ready: true });
  });

  it('운영 데이터 보호 장치의 판단과 마이그레이션 폴더가 묶기 전과 같다', async () => {
    const storage = join(import.meta.dir, '../../../storage/src');
    const answer = async (name: string, git: 'folder' | 'file' | 'none'): Promise<{ refusal: string | null; version: number }> => {
      const dir = join(TMP, name, 'packages/x/src');
      mkdirSync(dir, { recursive: true });
      if (git === 'folder') mkdirSync(join(TMP, name, '.git'));
      if (git === 'file') writeFileSync(join(TMP, name, '.git'), 'gitdir: /elsewhere');
      const entry = join(dir, 'entry.ts');
      writeFileSync(entry, `
        import { Database } from 'bun:sqlite';
        import { liveDataRefusal } from '${storage}/runtime/live-data-guard';
        import { runMigrations } from '${storage}/migrator';
        const db = new Database(':memory:');
        runMigrations(db);
        self.postMessage({
          refusal: liveDataRefusal('${TMP}/.spyglass/spyglass.db', import.meta.dir, { env: {}, main: 'x.ts', home: () => '${TMP}' }),
          version: db.query('PRAGMA user_version').get().user_version,
        });
        self.onmessage = () => process.exit(0);`);
      return (await firstMessage(await workerCodeUrl(entry))) as { refusal: string | null; version: number };
    };
    const main = await answer('main', 'folder');
    expect(main.refusal).toBeNull();
    expect(main.version).toBeGreaterThanOrEqual(90);
    expect((await answer('worktree', 'file')).refusal).toContain(join(TMP, 'worktree/packages/x/src'));
    expect((await answer('copy', 'none')).refusal).toContain('Refusing to write');
  });

  it('계속 거부되면 되풀이를 멈추고 까닭과 함께 실패한다', async () => {
    const entry = file('denied.ts', 'export {};');
    let reads = 0;
    const io: WorkerCodeIo = { ...denying(0), read: async (path) => { reads++; throw denied(path); } };
    await expect(bundleWorker(entry, io)).rejects.toThrow(/cannot load worker code: .*EPERM/s);
    expect(reads).toBe(200);
  });
});

describe('workerCodeUrl', () => {
  it('한 번 묶으면 파일이 사라져도 같은 코드를 준다', async () => {
    const entry = file('once.ts', "self.postMessage('hi'); self.onmessage = () => process.exit(0);");
    const url = await workerCodeUrl(entry);
    rmSync(entry);
    expect(await workerCodeUrl(entry)).toBe(url);
    expect(await firstMessage(url)).toBe('hi');
  });

  it('묶지 못하면 그 파일을 그대로 띄우게 하고, 실패는 남기지 않아 읽히면 다음에 묶는다', async () => {
    const entry = join(TMP, 'later.ts');
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await workerCodeUrl(entry)).toBe(Bun.pathToFileURL(entry).href);
      expect(warn.mock.calls[0]?.[0]).toContain('cannot load worker code');
    } finally {
      warn.mockRestore();
    }
    file('later.ts', 'self.postMessage(1);');
    expect(await workerCodeUrl(entry)).toStartWith('blob:');
  });
});
