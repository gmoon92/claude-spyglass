/**
 * 부팅의 카탈로그 동기화 — 알려진 폴더가 많으면 서버를 먼저 열고 뒤에서 나눠 돈다.
 *
 *  - 도는 동안에도 요청에 답하고, 카탈로그 조회는 DB 에 남은 직전 카탈로그를 보인다(비어 보이지 않는다).
 *  - 도는 도중 서버를 멈추면 남은 폴더는 돌지 않는다(닫힌 DB 에 쓰지 않는다). 동기화를 기다리던 기록은 바로 남긴다.
 *  - 카탈로그에 있는 이름만 남기는 `/이름` 채우기와 문서 건강 예열은 동기화가 모두 끝난 뒤에 시작한다.
 */
import { Database } from 'bun:sqlite';
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';

// 홈 아래 폴더만 알려진 폴더로 친다. os.homedir() 은 바뀐 HOME 을 따르지 않아(Bun 1.4) 직접 바꾼다 — 실제 홈을 건드리지 않게.
const realHomedir = os.homedir;
const base = realpathSync(mkdtempSync(join(os.tmpdir(), 'spyglass-boot-catalog-')));
let fakeHome: string | null = base;
const homedir = (): string => fakeHome ?? realHomedir();
mock.module('node:os', () => ({ ...os, default: { ...os, homedir }, homedir }));

process.env.SPYGLASS_SKIP_BOOT_PREREQS = '1';
const { stopBackgroundSync, syncCwd, syncCwdsInBackground } = await import('@spyglass/meta-docs');
const { SpyglassDatabase, closeDatabase, getDatabase, getMetadata, listDocLoads } = await import('@spyglass/storage');
const { recordDocReads } = await import('../../hook/doc-loads');
const { SLASH_BACKFILL_DONE_KEY } = await import('../../hook/slash-command-backfill');
const { registerInFlight } = await import('../in-flight');
const { startServer, stopServer } = await import('../../index');
const { apiRouter } = await import('../../api');

const FOLDERS = 11; // 10개까지는 서버를 열기 전에 끝낸다
const DOCS = 12;
const dbPath = join(base, 't.db');
const repos = Array.from({ length: FOLDERS }, (_, i) => join(base, `r${i}`));
const realSetTimeout = globalThis.setTimeout;
const realSetImmediate = globalThis.setImmediate;

function doc(repo: string, name: string): void {
  mkdirSync(join(repo, '.claude', 'skills', name), { recursive: true });
  writeFileSync(join(repo, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
}
let reader: InstanceType<typeof SpyglassDatabase>;
/** 그 이름으로 시작하는 문서가 매핑에 있는 폴더 수 — 매핑은 폴더마다 동기화의 마지막에 바뀐다. */
const folders = (prefix: string) => (reader.instance.query(
  "SELECT COUNT(DISTINCT cwd) AS n FROM meta_doc_resolutions WHERE name LIKE ? || '%'").get(prefix) as { n: number }).n;

beforeAll(() => {
  for (const r of repos) { mkdirSync(join(r, '.git'), { recursive: true }); doc(r, 'old'); }
  reader = new SpyglassDatabase({ dbPath, autoInit: true });
  for (const r of repos) syncCwd(reader.instance, r, { force: true });
  for (const r of repos) for (let i = 0; i < DOCS; i++) doc(r, `new${i}`); // 서버가 꺼진 동안 생긴 문서
  stopBackgroundSync(); // 방금 동기화한 폴더라는 기억을 지운다 — 새 프로세스의 부팅처럼
}, 60_000);
afterAll(async () => {
  globalThis.setTimeout = realSetTimeout;
  globalThis.setImmediate = realSetImmediate;
  await stopServer();
  closeDatabase();
  reader.close();
  fakeHome = null;
  rmSync(base, { recursive: true, force: true });
}, 60_000);

describe('부팅의 카탈로그 동기화', () => {
  it('도는 동안 요청에 답하고 직전 카탈로그를 보이며, 채우기와 예열은 다 끝난 뒤에 시작한다', async () => {
    const startedAt: Record<string, number> = {};
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
      const src = String(fn);
      if (src.includes('backfillSlashCommands')) startedAt.backfill ??= folders('new');
      if (src.includes('warmDocsHealth')) { startedAt.warm ??= folders('new'); return realSetTimeout(() => {}, 0); }
      return realSetTimeout(fn, ms, ...rest);
    }) as typeof setTimeout;

    // 동기화가 조회 Worker 가 뜨는 것보다 먼저 끝나기도 한다. 한 폴더를 마치고 차례를 넘길 때 붙잡아, 답이 올 때까지 도는 도중에 둔다.
    const held: Array<() => void> = [];
    globalThis.setImmediate = ((fn: () => void) => {
      if (folders('new') === 0) return realSetImmediate(fn);
      held.push(fn);
    }) as typeof setImmediate;

    const server = startServer({ port: 0, dbPath });
    expect([folders('old'), folders('new')]).toEqual([FOLDERS, 0]);

    const res = await fetch(`http://127.0.0.1:${server.port}/api/meta-docs?limit=500`, { signal: AbortSignal.timeout(45_000) }).finally(() => {
      globalThis.setImmediate = realSetImmediate;
    });
    const synced = folders('new');
    for (const fn of held) realSetImmediate(fn);
    expect(res.status).toBe(200);
    const { data } = await res.json() as { data: Array<{ name: string }> };
    expect(data.filter((d) => d.name === 'old').length).toBeGreaterThan(0);
    expect(synced).toBeLessThan(FOLDERS); // 아직 도는 중에 답했다

    const limit = Date.now() + 40_000;
    while ((startedAt.backfill === undefined || startedAt.warm === undefined) && Date.now() < limit) await Bun.sleep(10);
    expect(startedAt).toEqual({ backfill: FOLDERS, warm: FOLDERS });
  }, 60_000);

  it('도는 도중 서버를 멈추면 동기화를 기다리던 문서 기록은 끝나기를 기다리지 않고 바로 남긴다', async () => {
    const db = getDatabase().instance;
    const cwd = join(base, 'late');
    mkdirSync(join(cwd, '.git'), { recursive: true });
    doc(cwd, 'late-skill'); // 끝까지 기다렸다면 찾았을 스킬
    const done = syncCwdsInBackground(db, [...Array.from({ length: 20_000 }, (_, i) => join(base, `wait${i}`)), cwd]);
    recordDocReads(db, { hook_event_name: 'PostToolUse', session_id: 's', cwd, tool_name: 'Skill', tool_use_id: 'held', tool_input: { skill: 'late-skill' } as never, tool_response: { success: true } }, Date.now(), 5);
    await stopServer();
    await done;
    using file = new Database(dbPath); // 서버가 제 연결을 닫았다
    expect(listDocLoads(file, 0, Date.now() + 1).filter((r) => r.ref_id === 'held')).toMatchObject([{ status: 'unresolved' }]);
  }, 60_000);

  it('부팅의 동기화가 끝나기 전에 멈추면 `/이름` 채우기를 끝난 것으로 적지 않는다', async () => {
    using file = new Database(dbPath);
    file.run('DELETE FROM metadata WHERE key = ?', [SLASH_BACKFILL_DONE_KEY]);
    const ahead = syncCwdsInBackground(file, Array.from({ length: 20_000 }, (_, i) => join(base, `ahead${i}`)));
    startServer({ port: 0, dbPath });
    registerInFlight(Bun.sleep(1_000)); // DB 를 닫기 전에 채우기가 돌 틈
    await stopServer();
    await ahead;
    expect(getMetadata(file, SLASH_BACKFILL_DONE_KEY)).toBeNull();
    startServer({ port: 0, dbPath });
  }, 60_000);

  it('수동 새로 고침은 문서를 읽는 동안에도 다른 요청에 답한다', async () => {
    const cwd = join(base, 'refresh');
    mkdirSync(join(cwd, '.git'), { recursive: true });
    for (let i = 0; i < 40; i++) doc(cwd, `m${i}`);
    let turns = 0;
    let running = true;
    const tick = () => { turns++; if (running) setImmediate(tick); };
    setImmediate(tick);
    const res = await apiRouter(new Request('http://127.0.0.1/api/meta-docs/refresh', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'project', cwd, force: true }),
    }), getDatabase().instance);
    running = false;
    expect(await res!.json()).toMatchObject({ success: true, data: { project: { scanned: 40, upserted: 40 } } });
    expect(turns).toBeGreaterThan(20);
  }, 60_000);

  it('줄 서서 기다리는 새로 고침 요청이 서버가 멈추는 것을 붙잡지 않는다', async () => {
    const server = startServer({ port: 0, dbPath });
    const ahead = syncCwdsInBackground(getDatabase().instance, Array.from({ length: 20_000 }, (_, i) => join(base, `block${i}`)));
    const refresh = fetch(`http://127.0.0.1:${server.port}/api/meta-docs/refresh`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scope: 'project', cwd: join(base, 'refresh'), force: true }),
    });
    await Bun.sleep(100);
    await stopServer();
    expect((await refresh).status).toBe(500); // 다 기다렸다면 200 이다
    await ahead;
    startServer({ port: 0, dbPath });
  }, 60_000);

  it('도는 도중 서버를 멈추면 닫힌 DB 에 쓰지 않는다', async () => {
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...a: unknown[]) => { errors.push(a); };
    try {
      // 서버가 멈추는 데 걸리는 시간보다 오래 돌 만큼 맡긴다
      const done = syncCwdsInBackground(getDatabase().instance, Array.from({ length: 20_000 }, (_, i) => join(base, `none${i}`)));
      await stopServer();
      await done;
    } finally { console.error = log; }
    expect(errors.length).toBe(0);
  }, 60_000);
});
