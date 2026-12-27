/**
 * syncCwdInBackground — 세션 시작 때 카탈로그 동기화를 응답 뒤로 미룬다.
 *
 *  - 부른 쪽은 기다리지 않고, 끝난 결과는 동기 syncCwd 와 같다.
 *  - 도는 동안 이벤트 루프에 차례를 넘긴다. 같은 cwd 는 한 번만, 다른 cwd 는 하나씩 돈다.
 *  - 도는 사이 다른 동기화가 같은 루트를 저장하면 낡은 스캔을 버린다(지운 문서가 되살아나지 않는다).
 *  - finishPendingSync 는 도는 중인 것을 지금 끝낸다.
 *  - 바뀌지 않은 파일은 다시 열지 않는다.
 *  - 읽지 못한 것은 없어진 것이 아니다 — 파일·폴더가 없다는 오류가 아니면 직전 문서와 매핑을 그대로 둔다.
 *  - 수동 refresh(refreshCwd·refreshGlobal)는 같은 결과를 파일을 동기로 열지 않고 낸다.
 *  - 부팅은 여러 cwd 를 한꺼번에 맡긴다. 서버가 멈추면(stopBackgroundSync) 남은 것은 돌지 않는다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import * as realOs from 'node:os';
import * as realFs from 'node:fs';
import * as realFsp from 'node:fs/promises';
import { join } from 'node:path';

const BASE = realFs.realpathSync(realFs.mkdtempSync(join(realOs.tmpdir(), 'spyglass-bgsync-')));
const real = { ...realFs };
const realReadFile = realFsp.readFile;
const opened: string[] = [];
/** 동기로 연 파일 — 여는 동안 이벤트 루프가 멈춘다. */
const openedSync: string[] = [];
/** 비동기 읽기 직전에 한 번 부른다 — "스캔 도중" 을 만든다. */
let onAsyncRead: (() => void) | null = null;
/** 이 경로에 이 일을 하면 이 오류로 실패한다 — 키는 "read:<경로>"·"list:<경로>"·"stat:<경로>". */
const broken = new Map<string, string>();
const failIfBroken = (op: 'read' | 'list' | 'stat', p: unknown): void => {
  const code = broken.get(`${op}:${String(p)}`);
  if (code) throw Object.assign(new Error(`${code}: ${String(p)}`), { code });
};
const realHomedir = realOs.homedir;
let fakeHome: string | null = join(BASE, 'home');
mock.module('node:os', () => ({ ...realOs, homedir: () => fakeHome ?? realHomedir() }));
mock.module('node:fs', () => ({
  ...real,
  readFileSync: (...a: Parameters<typeof realFs.readFileSync>) => { opened.push(String(a[0])); openedSync.push(String(a[0])); failIfBroken('read', a[0]); return real.readFileSync(...a); },
  readdirSync: ((p: string, o: undefined) => { failIfBroken('list', p); return real.readdirSync(p, o); }) as typeof realFs.readdirSync,
  statSync: ((p: string, o: undefined) => { failIfBroken('stat', p); return real.statSync(p, o); }) as typeof realFs.statSync,
  existsSync: (p: string) => !broken.has(`stat:${p}`) && real.existsSync(p),
}));
mock.module('node:fs/promises', () => ({
  ...realFsp,
  readFile: async (p: string, ...rest: [BufferEncoding]) => { opened.push(p); const f = onAsyncRead; onAsyncRead = null; f?.(); failIfBroken('read', p); return realReadFile(p, ...rest); },
}));

const { syncCwd, syncCwdInBackground, syncCwdsInBackground, finishPendingSync, isSyncPending, stopBackgroundSync, syncGlobalOnce, refreshCwd, refreshGlobal, pruneDeadSourceRoots } = await import('../synchronizer');
import { SpyglassDatabase } from '@spyglass/storage';

const SETUP_MS = 60_000;
let db: SpyglassDatabase;
let repo: string;
let seq = 0;
let dbSeq = 0;

const docPath = (name: string, root = repo) => join(root, '.claude', 'skills', name, 'SKILL.md');
function doc(name: string, description = name, root = repo): void {
  real.mkdirSync(join(root, '.claude', 'skills', name), { recursive: true });
  real.writeFileSync(docPath(name, root), `---\nname: ${name}\ndescription: ${description}\n---\n본문 ${description}\n`);
}
const live = () => (db.instance.query('SELECT name FROM meta_documents WHERE source_root = ? AND deleted_at IS NULL ORDER BY name').all(repo) as Array<{ name: string }>).map((r) => r.name);
const mapped = (cwd = repo) => (db.instance.query(
  'SELECT r.name FROM meta_doc_resolutions r JOIN meta_documents d ON d.id = r.meta_document_id WHERE r.cwd = ? ORDER BY r.name').all(cwd) as Array<{ name: string }>).map((r) => r.name);
const openedDocs = () => opened.filter((p) => p.startsWith(repo));

beforeAll(() => { real.mkdirSync(join(BASE, 'home')); db = new SpyglassDatabase({ dbPath: join(BASE, 't.db'), autoInit: true }); }, SETUP_MS);
afterAll(() => { db.close(); fakeHome = null; real.rmSync(BASE, { recursive: true, force: true }); mock.restore(); });
beforeEach(() => {
  repo = join(BASE, `repo${seq++}`);
  real.mkdirSync(join(repo, '.git'), { recursive: true });
  for (const n of ['a', 'b', 'c']) doc(n);
  opened.length = 0;
  openedSync.length = 0;
  onAsyncRead = null;
  broken.clear();
});

describe('응답 뒤에서 돈다', () => {
  it('부른 직후에는 아무것도 읽지 않고, 끝나면 문서와 매핑이 모두 있다', async () => {
    const done = syncCwdInBackground(db.instance, repo);
    for (let i = 0; i < 50; i++) await Promise.resolve(); // 응답은 마이크로태스크가 모두 끝난 뒤에 나간다
    expect([openedDocs(), live()]).toEqual([[], []]);
    await done;
    expect(live()).toEqual(['a', 'b', 'c']);
    expect(mapped()).toEqual(['a', 'b', 'c']);
  });

  it('저장된 행이 동기 syncCwd 와 같다 — 설명·frontmatter·내용 해시, 사라진 문서 지우기', async () => {
    const dump = () => db.instance.query(`SELECT d.name, d.description, d.frontmatter_json, d.user_invocable, d.deleted_at IS NULL AS live, v.content_hash
      FROM meta_documents d LEFT JOIN meta_document_versions v ON v.meta_document_id = d.id WHERE d.source_root = ? ORDER BY d.name, v.id`).all(repo);
    doc('gone');
    await syncCwdInBackground(db.instance, repo);
    real.rmSync(join(repo, '.claude', 'skills', 'gone'), { recursive: true });
    syncCwd(db.instance, repo, { force: true });
    const bySync = dump();
    db.instance.query('UPDATE meta_documents SET deleted_at = NULL WHERE source_root = ?').run(repo);
    const other = join(repo, 'sub'); // 같은 저장소의 다른 cwd — 5초 제한에 걸리지 않는다
    real.mkdirSync(other);
    await syncCwdInBackground(db.instance, other);
    expect(dump()).toEqual(bySync);
    expect(live()).toEqual(['a', 'b', 'c']);
  });

  it('도는 동안 다른 일이 끼어든다 — 파일을 읽을 때마다 차례를 넘긴다', async () => {
    for (let i = 0; i < 40; i++) doc(`d${i}`);
    let turns = 0;
    let running = true;
    const tick = () => { turns++; if (running) setImmediate(tick); };
    setImmediate(tick);
    await syncCwdInBackground(db.instance, repo);
    running = false;
    expect(live()).toHaveLength(43);
    expect(turns).toBeGreaterThan(20);
  });
});

describe('8ms 마다 끊는다', () => {
  it('파일을 열 일이 없어도 폴더 훑기와 저장을 나눈다', async () => {
    for (let i = 0; i < 20; i++) doc(`d${i}`);
    syncCwd(db.instance, repo, { force: true });
    const other = join(repo, 'slow');
    real.mkdirSync(other);
    const realNow = performance.now.bind(performance);
    let clock = 0;
    performance.now = () => (clock += 10); // 볼 때마다 10ms 가 지난 것으로 만든다
    let turns = 0;
    let running = true;
    const tick = () => { turns++; if (running) setImmediate(tick); };
    setImmediate(tick);
    try { await syncCwdInBackground(db.instance, other); } finally { running = false; performance.now = realNow; }
    expect(mapped(other)).toHaveLength(23);
    expect(turns).toBeGreaterThan(40); // 훑기 23번 + 저장 23번
  });
});

describe('한 번만 돈다', () => {
  it('같은 cwd 를 함께 여러 번 부르면 파일을 한 번씩만 연다. 끝난 직후도 건너뛴다', async () => {
    await Promise.all(Array.from({ length: 5 }, () => syncCwdInBackground(db.instance, repo)));
    expect(openedDocs()).toHaveLength(3);
    doc('late');
    await syncCwdInBackground(db.instance, repo);
    expect(live()).toEqual(['a', 'b', 'c']);
  });

  it('도는 중에 또 부르면 그 동기화가 끝날 때까지 함께 기다린다', async () => {
    void syncCwdInBackground(db.instance, repo);
    await syncCwdInBackground(db.instance, repo);
    expect(live()).toEqual(['a', 'b', 'c']);
  });

  it('스캔 도중 생긴 문서도, 그 뒤에 온 요청이 있으면 한 번 더 돌아 카탈로그에 들어온다', async () => {
    let again: Promise<void> | undefined;
    onAsyncRead = () => { doc('new'); again = syncCwdInBackground(db.instance, repo); };
    await syncCwdInBackground(db.instance, repo);
    await again;
    expect([live(), mapped()]).toEqual([['a', 'b', 'c', 'new'], ['a', 'b', 'c', 'new']]);
  });

  it('한 cwd 의 요청이 쉬지 않고 이어져도 다른 cwd 의 차례가 오고, 먼저 부른 쪽도 기다리기를 끝낸다', async () => {
    const other = join(BASE, `other${seq}`);
    doc('o', 'o', other);
    let asking = true;
    const ask = () => { if (asking) { void syncCwdInBackground(db.instance, repo); setImmediate(ask); } };
    const first = syncCwdInBackground(db.instance, repo);
    ask();
    const both = Promise.all([first, syncCwdInBackground(db.instance, other)]).then(() => 'done');
    const result = await Promise.race([both, Bun.sleep(3_000).then(() => 'starved')]);
    asking = false;
    await both;
    expect([result, mapped(other)]).toEqual(['done', ['o']]);
  });

  it('같은 저장소의 다른 cwd 여럿이 함께 시작해도 문서가 지워지지 않고 각자 매핑을 갖는다', async () => {
    const cwds = ['x', 'y', 'z'].map((n) => { const p = join(repo, n); real.mkdirSync(p); return p; });
    await Promise.all(cwds.map((c) => syncCwdInBackground(db.instance, c)));
    expect(live()).toEqual(['a', 'b', 'c']);
    for (const c of cwds) expect(mapped(c)).toEqual(['a', 'b', 'c']);
    expect(openedDocs()).toHaveLength(3);
  });

  it('바뀌지 않은 파일은 다시 열지 않고, 같은 크기로 바뀐 파일은 다시 읽는다', () => {
    syncCwd(db.instance, repo, { force: true });
    opened.length = 0;
    syncCwd(db.instance, repo, { force: true });
    expect(openedDocs()).toEqual([]);
    doc('b', 'B');
    syncCwd(db.instance, repo, { force: true });
    expect(openedDocs()).toEqual([docPath('b')]);
    expect((db.instance.query("SELECT description FROM meta_documents WHERE source_root = ? AND name = 'b'").get(repo) as { description: string }).description).toBe('B');
  });
});

describe('도는 사이 다른 동기화가 끼어들면', () => {
  it('낡은 스캔을 버린다 — 그사이 지운 문서가 되살아나지 않고, 늦은 쪽 cwd 의 매핑도 최신이다', async () => {
    const other = join(repo, 'other');
    real.mkdirSync(other);
    const done = syncCwdInBackground(db.instance, other);
    onAsyncRead = () => {
      onAsyncRead = () => {
        real.rmSync(join(repo, '.claude', 'skills', 'a'), { recursive: true });
        doc('new');
        syncCwd(db.instance, repo, { force: true });
      };
    };
    await done;
    expect(live()).toEqual(['b', 'c', 'new']);
    expect(mapped(other)).toEqual(['b', 'c', 'new']);
  });

  it('finishPendingSync 는 도는 중인 cwd 를 지금 끝내고, 돌고 있지 않으면 아무것도 하지 않는다', async () => {
    finishPendingSync(db.instance, repo);
    expect(live()).toEqual([]);
    const done = syncCwdInBackground(db.instance, repo);
    finishPendingSync(db.instance, repo);
    expect(live()).toEqual(['a', 'b', 'c']);
    expect(mapped()).toEqual(['a', 'b', 'c']);
    const written = () => (db.instance.query('SELECT total_changes() AS n').get() as { n: number }).n;
    const before = written();
    await done;
    expect(written()).toBe(before); // 뒤에서 돌던 쪽은 이미 끝난 일을 다시 저장하지 않는다
  });

  it('실패해도 다음 동기화가 돈다', async () => {
    const closed = new SpyglassDatabase({ dbPath: ':memory:' });
    closed.close();
    const log = console.error;
    console.error = () => {};
    try { await syncCwdInBackground(closed.instance, repo); } finally { console.error = log; }
    const other = join(repo, 'after');
    real.mkdirSync(other);
    await syncCwdInBackground(db.instance, other);
    expect(live()).toEqual(['a', 'b', 'c']);
  });
});

describe('수동 refresh', () => {
  it('줄에 서 있는 동안 세션이 시작돼도, 이름을 확정하기 전에 새 문서를 볼 수 있다', async () => {
    await refreshCwd(db.instance, repo, { force: true });
    doc('new-one');
    const ahead = refreshGlobal(db.instance, { force: true });
    const queued = refreshCwd(db.instance, repo, { force: true });
    void syncCwdInBackground(db.instance, repo);
    expect(isSyncPending(repo)).toBe(true);
    finishPendingSync(db.instance, repo);
    expect(live()).toContain('new-one');
    await Promise.all([ahead, queued]);
    expect(isSyncPending(repo)).toBe(false);
  });

  const stable = <T extends { durationMs: number }>(r: T): T => ({ ...r, durationMs: 0 });

  it('refreshCwd 는 syncCwd 와 같은 결과를 내되 문서를 동기로 열지 않는다', async () => {
    doc('gone');
    await refreshCwd(db.instance, repo, { force: true });
    real.rmSync(join(repo, '.claude', 'skills', 'gone'), { recursive: true });
    doc('b', 'changed');
    const result = await refreshCwd(db.instance, repo, { force: true });
    expect(openedDocs()).toContain(docPath('b'));
    expect(openedSync).toEqual([]);
    expect([live(), mapped()]).toEqual([['a', 'b', 'c'], ['a', 'b', 'c']]);
    expect(stable(result)).toEqual({ scanned: 3, upserted: 3, softDeleted: 1, resolutions: 3, durationMs: 0 });
    expect(stable(await refreshCwd(db.instance, repo))).toEqual({ scanned: 0, upserted: 0, softDeleted: 0, resolutions: 0, durationMs: 0 }); // 5초 안
  });

  it('refreshGlobal 도 같고, 읽지 못한 문서는 두고 없어진 문서만 지운다', async () => {
    const home = join(BASE, 'home');
    for (const n of ['g1', 'g2', 'g3']) doc(n, n, home);
    expect(stable(await refreshGlobal(db.instance, { force: true }))).toEqual({ scanned: 3, upserted: 3, softDeleted: 0, resolutions: 0, durationMs: 0 });
    doc('g1', 'changed', home);
    broken.set(`read:${docPath('g1', home)}`, 'EPERM');
    real.rmSync(join(home, '.claude', 'skills', 'g2'), { recursive: true });
    expect(await refreshGlobal(db.instance, { force: true })).toMatchObject({ scanned: 1, softDeleted: 1 });
    expect(await refreshGlobal(db.instance)).toMatchObject({ scanned: 0 }); // 60초 안
    expect(openedSync).toEqual([]);
    expect((db.instance.query("SELECT name FROM meta_documents WHERE source = 'userSettings' AND deleted_at IS NULL ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name)).toEqual(['g1', 'g3']);
    db.instance.query("DELETE FROM meta_documents WHERE source = 'userSettings'").run();
    real.rmSync(join(home, '.claude'), { recursive: true });
  });

  it('뒤에서 도는 동기화와 겹치지 않는다 — 앞의 것이 끝난 뒤 돈다', async () => {
    const order: string[] = [];
    const ahead = syncCwdInBackground(db.instance, repo).then(() => { order.push('ahead'); });
    const other = join(repo, 'other');
    real.mkdirSync(other);
    await refreshCwd(db.instance, other, { force: true }).then(() => { order.push('refresh'); });
    await ahead;
    expect(order).toEqual(['ahead', 'refresh']);
    expect(mapped(other)).toEqual(['a', 'b', 'c']);
  });

  it('서버가 멈추면 끝난 것처럼 답하지 않고 실패한다', async () => {
    onAsyncRead = stopBackgroundSync;
    const waiting = refreshCwd(db.instance, join(repo, 'x'), { force: true });
    const results = await Promise.allSettled([refreshCwd(db.instance, repo, { force: true }), waiting]);
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(live()).toEqual([]);
  });
});

describe('여러 cwd 를 맡긴 부팅', () => {
  const others = (n: number) => Array.from({ length: n }, (_, i) => { const p = join(repo, `w${i}`); real.mkdirSync(p); return p; });

  it('모두 끝난 뒤에 이행되고, 아직 차례가 오지 않은 cwd 도 finishPendingSync 로 바로 끝낼 수 있다', async () => {
    const cwds = others(4);
    const done = syncCwdsInBackground(db.instance, cwds);
    finishPendingSync(db.instance, cwds[3]!);
    expect(cwds.map((c) => mapped(c).length)).toEqual([0, 0, 0, 3]);
    await done;
    expect(cwds.map((c) => mapped(c).length)).toEqual([3, 3, 3, 3]);
  });

  /** 뒤에서 도는 도중 서버가 멈춘 것처럼 한다 — 남긴 오류 로그를 돌려준다. */
  async function stopMidway(cwds: string[], arrange: (old: SpyglassDatabase, stop: () => void) => void): Promise<unknown[]> {
    const old = new SpyglassDatabase({ dbPath: join(BASE, `old${dbSeq++}.db`), autoInit: true });
    let stopped = false;
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try {
      arrange(old, () => { if (!stopped) { stopped = true; stopBackgroundSync(); old.close(); } });
      await syncCwdsInBackground(old.instance, cwds);
    } finally { console.error = log; }
    expect(stopped).toBe(true);
    return errors;
  }

  it('읽는 도중 멈추면 닫힌 DB 에 쓰지 않고 조용히 그치며, 새 DB 로 바로 다시 돌 수 있다', async () => {
    const cwds = others(3);
    const waiting = join(BASE, `waiting${dbSeq}`);
    doc('w', 'w', waiting);
    expect(await stopMidway([...cwds, waiting], (_, stop) => { onAsyncRead = stop; })).toEqual([]);
    expect(opened).not.toContain(docPath('w', waiting)); // 차례를 기다리던 폴더는 열지 않는다
    await syncCwdsInBackground(db.instance, cwds);
    expect(cwds.map((c) => mapped(c).length)).toEqual([3, 3, 3]);
  }, SETUP_MS);

  it('저장하는 도중 멈춰도 닫힌 DB 에 쓰지 않는다', async () => {
    expect(await stopMidway(others(2), (old, stop) => {
      const { instance } = old;
      const begin = instance.transaction.bind(instance);
      instance.transaction = ((fn: () => void) => { const run = begin(fn); return () => { run(); stop(); }; }) as typeof instance.transaction;
    })).toEqual([]);
  }, SETUP_MS);
});

describe('읽지 못한 문서는 지우지 않는다', () => {
  const description = (name: string) => (db.instance.query(
    'SELECT description AS d FROM meta_documents WHERE source_root = ? AND name = ?').get(repo, name) as { d: string }).d;
  /** 두 방식(동기, 뒤에서)이 같은 결과를 내는지 함께 본다. */
  const both: Array<[string, () => Promise<void>]> = [
    ['동기', async () => { syncCwd(db.instance, repo, { force: true }); }],
    ['뒤에서', async () => { stopBackgroundSync(); await syncCwdInBackground(db.instance, repo); }],
  ];

  for (const [how, sync] of both) {
    it(`${how}: 문서를 여는 데 실패하면 직전 행과 매핑을 두고, 읽을 수 있게 되면 새 내용으로 바꾼다`, async () => {
      await sync();
      doc('b', 'changed');
      broken.set(`read:${docPath('b')}`, 'EPERM');
      await sync();
      expect([live(), mapped(), description('b')]).toEqual([['a', 'b', 'c'], ['a', 'b', 'c'], 'b']);
      broken.clear();
      await sync();
      expect(description('b')).toBe('changed');
    });

    it(`${how}: 읽으려는 순간 파일이 없어졌으면 지운다`, async () => {
      await sync();
      doc('b', 'changed');
      broken.set(`read:${docPath('b')}`, 'ENOENT');
      await sync();
      expect([live(), mapped()]).toEqual([['a', 'c'], ['a', 'c']]);
    });

    it(`${how}: 폴더 목록이나 상태를 읽지 못하면 그 아래 문서만 두고, 다른 폴더에서 없어진 문서는 지운다`, async () => {
      doc('m1', 'm1', join(repo, 'module'));
      doc('m2', 'm2', join(repo, 'module'));
      await sync();
      expect(live()).toEqual(['a', 'b', 'c', 'm1', 'm2']);
      real.rmSync(join(repo, 'module', '.claude', 'skills', 'm2'), { recursive: true });
      const skills = join(repo, '.claude', 'skills');
      for (const what of [`list:${skills}`, `stat:${skills}`, `stat:${join(skills, 'a')}`, `stat:${docPath('a')}`]) {
        broken.clear();
        broken.set(what, 'EACCES');
        await sync();
        expect([live(), mapped()]).toEqual([['a', 'b', 'c', 'm1'], ['a', 'b', 'c', 'm1']]);
      }
      broken.clear();
      broken.set(`list:${repo}`, 'EPERM'); // 바로 아래 폴더를 찾지 못한다
      await sync();
      expect([live(), mapped()]).toEqual([['a', 'b', 'c', 'm1'], ['a', 'b', 'c', 'm1']]);
    });
  }

  for (const [how, sync] of both) {
    it(`${how}: 루트 문서를 읽지 못한 동안 바로 아래 폴더의 같은 이름 문서로 바뀌지 않는다`, async () => {
      doc('b', '아래 폴더', join(repo, 'mod'));
      await sync();
      const row = (name: string) => db.instance.query(
        'SELECT file_path, description FROM meta_documents WHERE source_root = ? AND name = ? AND deleted_at IS NULL').all(repo, name);
      const before = row('b');
      broken.set(`read:${docPath('b')}`, 'EPERM');
      doc('b', '루트를 고침');
      doc('c', '옮김', join(repo, 'mod')); // 못 읽은 것이 아니라 옮긴 문서는 새 자리로 바뀐다
      real.rmSync(join(repo, '.claude', 'skills', 'c'), { recursive: true });
      await sync();
      expect(before).toEqual([{ file_path: docPath('b'), description: 'b' }]);
      expect(row('b')).toEqual(before);
      expect(row('c')).toEqual([{ file_path: docPath('c', join(repo, 'mod')), description: '옮김' }]);
      expect(mapped()).toEqual(['a', 'b', 'c']);
    });
  }

  it('전역 문서도 같다', () => {
    const home = join(BASE, 'home');
    const globals = () => (db.instance.query("SELECT name FROM meta_documents WHERE source = 'userSettings' AND deleted_at IS NULL ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
    for (const n of ['g1', 'g2', 'g3']) doc(n, n, home);
    syncGlobalOnce(db.instance, { force: true });
    doc('g1', 'changed', home);
    broken.set(`read:${docPath('g1', home)}`, 'EPERM');
    real.rmSync(join(home, '.claude', 'skills', 'g2'), { recursive: true });
    syncGlobalOnce(db.instance, { force: true });
    expect(globals()).toEqual(['g1', 'g3']);
    real.rmSync(join(home, '.claude'), { recursive: true });
  });

  it('`.claude` 폴더의 상태를 읽지 못해도 프로젝트와 전역 문서의 매핑이 남는다', () => {
    const home = join(BASE, 'home');
    doc('g', 'g', home);
    syncGlobalOnce(db.instance, { force: true });
    for (const root of [repo, home]) {
      broken.clear();
      broken.set(`stat:${join(root, '.claude')}`, 'EPERM');
      syncCwd(db.instance, repo, { force: true });
      expect(mapped()).toEqual(['a', 'b', 'c', 'g']);
    }
    db.instance.query("DELETE FROM meta_documents WHERE source = 'userSettings'").run();
    real.rmSync(join(home, '.claude'), { recursive: true });
  });

  it('프로젝트 폴더를 확인하지 못하면 없어진 프로젝트로 보지 않는다', () => {
    syncCwd(db.instance, repo, { force: true });
    broken.set(`stat:${repo}`, 'EPERM');
    pruneDeadSourceRoots(db.instance);
    expect(live()).toEqual(['a', 'b', 'c']);
    broken.set(`stat:${repo}`, 'ENOENT');
    pruneDeadSourceRoots(db.instance);
    expect(live()).toEqual([]);
  });
});
