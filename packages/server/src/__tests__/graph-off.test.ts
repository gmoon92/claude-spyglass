/**
 * 그래프를 쓰지 않는 서버(설치본, storage-graph runtime/enabled.ts)는 그래프를 열지 않고, 기록 정리는 전과 같이 끝난다.
 * 날마다 하는 정리와 직접 하는 정리도 그래프를 여는 길이라 함께 돌린다.
 */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SRC = join(import.meta.dir, '..');
let dir: string;

beforeAll(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-graph-off-'))); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('두 정리가 끝나고, 그래프 파일도 실패 로그도 없다', async () => {
  const home = join(dir, 'home');
  mkdirSync(home);
  writeFileSync(join(dir, 'run.ts'), `
    import { createSession, SpyglassDatabase } from ${JSON.stringify(join(SRC, '../../storage/src/index.ts'))};
    import { getLadybugClientStatus, restartGraphSyncWorker, startGraphSyncWorker, stopGraphSyncWorker } from ${JSON.stringify(join(SRC, '../../storage-graph/src/index.ts'))};
    import { runCleanupNow } from ${JSON.stringify(join(SRC, 'runtime/maintenance.ts'))};
    import { currentCleanupJob, getCleanupPreview, startCleanup, waitForCleanup } from ${JSON.stringify(join(SRC, 'runtime/manual-cleanup.ts'))};
    import { graphRouter } from ${JSON.stringify(join(SRC, 'routes/graph.ts'))};
    const database = new SpyglassDatabase({ dbPath: ${JSON.stringify(join(dir, 'given.db'))}, autoInit: true });
    const db = database.instance;
    const old = (id) => createSession(db, { id, project_name: 'p', started_at: Date.now() - 400 * 86_400_000 });
    createSession(db, { id: 'today', project_name: 'p', started_at: Date.now() - 1000 });
    startGraphSyncWorker();
    await Bun.sleep(600);
    const { running } = restartGraphSyncWorker();
    old('daily');
    const { deletedSessions: daily } = await runCleanupNow(database);
    old('by-hand');
    const { periods } = await getCleanupPreview(db);
    await startCleanup(db, { days: 7, cutoff: periods[0].cutoff });
    await waitForCleanup();
    const { state, deleted_sessions: byHand } = currentCleanupJob();
    const flow = await (await graphRouter(new Request('http://localhost/api/graph/unified-flow?center_kind=skill&center_name=commit'), db)).json();
    stopGraphSyncWorker();
    const left = db.query('SELECT id FROM sessions').all().map((row) => row.id);
    database.close();
    console.log('RESULT ' + JSON.stringify({ daily, byHand, state, left, running, client: getLadybugClientStatus().state, flow: [flow.data.nodes.length, flow.data.unavailable] }));
    process.exit(0);
  `);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SPY?GLASS_/.test(k)));
  const child = Bun.spawn([process.execPath, '--preload', join(import.meta.dir, 'graph-off-preload.ts'), './run.ts'], {
    cwd: dir, env: { ...env, HOME: home, USERPROFILE: home, NODE_ENV: 'test' }, stdout: 'pipe', stderr: 'pipe',
  });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const result = stdout.split('\n').find((line) => line.startsWith('RESULT '));
  expect({ result: result && JSON.parse(result.slice('RESULT '.length)), log: result ? '' : stdout + stderr }).toEqual({
    result: { daily: 1, byHand: 1, state: 'done', left: ['today'], running: false, client: 'off', flow: [0, true] }, log: '',
  });
  expect(stdout + stderr).not.toMatch(/\[graph-|graph .*(fail|skipped)/);
  expect(existsSync(join(home, '.spyglass/graph/spyglass.lbug'))).toBe(false);
}, 60_000);
