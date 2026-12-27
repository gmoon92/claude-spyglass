/**
 * DB 경로만 임시로 받은 서버의 매일 정리는 실제 홈의 ~/.spyglass 를 건드리지 않는다(storage runtime/live-data-guard).
 * 정리 날짜와 로그 폴더는 DB 경로가 아니라 홈을 따른다. 날짜를 적으면 운영 서버가 그날 정리를 건너뛴다.
 *
 * 「실제 홈」은 임시 폴더다. 홈이 실제 홈이 아니면 그대로 정리하는 것도 같은 방법으로 본다.
 */

import { afterAll, beforeAll, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RUNTIME = join(import.meta.dir, '..');
const OLD_LOG = 'logs/server/2020-01-01.log';
let dir: string;

beforeAll(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-maintenance-guard-'))); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** 서버가 하듯 정리 일정을 시작하고 첫 정리가 끝날 때까지 기다린다. 돌려주는 값은 HOME 의 ~/.spyglass 다. */
async function runMaintenance(name: string, isRealHome: boolean): Promise<string> {
  const cwd = join(dir, name);
  const home = join(cwd, 'home');
  const data = join(home, '.spyglass');
  mkdirSync(join(data, 'logs/server'), { recursive: true });
  writeFileSync(join(data, OLD_LOG), 'old\n');
  const realHome = isRealHome ? home : join(cwd, 'someone-else');
  writeFileSync(join(cwd, 'fake-home.ts'), `Bun.plugin({ name: 'fake-home', setup(b) {
    b.onLoad({ filter: /runtime[\\\\/]real-home\\.ts$/ }, () => ({ loader: 'ts', contents: ${JSON.stringify(`export const realUserHome = () => ${JSON.stringify(realHome)};`)} }));
  } });\n`);
  writeFileSync(join(cwd, 'run.ts'), `
    import { SpyglassDatabase } from ${JSON.stringify(join(RUNTIME, '../../../storage/src/connection.ts'))};
    import { startMaintenanceSchedule, stopMaintenanceSchedule } from ${JSON.stringify(join(RUNTIME, 'maintenance.ts'))};
    import { cleanupLockHolder } from ${JSON.stringify(join(RUNTIME, 'cleanup-lock.ts'))};
    const db = new SpyglassDatabase({ dbPath: ${JSON.stringify(join(cwd, 'given.db'))}, autoInit: true });
    startMaintenanceSchedule(db);
    while (cleanupLockHolder() !== null) await Bun.sleep(10);
    stopMaintenanceSchedule();
    db.close();
    console.log('DONE');
    process.exit(0);
  `);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SPY?GLASS_/.test(k)));
  const child = Bun.spawn([process.execPath, '--preload', './fake-home.ts', './run.ts'], {
    cwd, env: { ...env, HOME: home, USERPROFILE: home, NODE_ENV: 'test' }, stdout: 'pipe', stderr: 'pipe',
  });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(stdout + stderr).toContain('DONE');
  return data;
}

it('실제 홈이면 로그를 지우지도, 정리 날짜를 적지도 않는다', async () => {
  const data = await runMaintenance('live', true);
  expect(existsSync(join(data, OLD_LOG))).toBe(true);
  expect(readdirSync(data)).toEqual(['logs']);
}, 60_000);

it('임시 홈이면 정리하고 날짜를 적는다', async () => {
  const data = await runMaintenance('sandbox', false);
  expect(existsSync(join(data, OLD_LOG))).toBe(false);
  expect(existsSync(join(data, 'state/maintenance-state.json'))).toBe(true);
}, 60_000);
