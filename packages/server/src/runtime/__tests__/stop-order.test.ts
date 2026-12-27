/**
 * 서버를 끌 때 그래프를 맨 뒤에 닫는다.
 *
 * 왜: 쓰기가 막힌 디스크에서는 그래프 라이브러리가 닫다가 프로세스를 죽인다. 먼저 닫으면 진행 중이던 응답이 끊기고
 *   SQLite 도 정상으로 닫히지 못했다.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDatabase, getOpenDatabase } from '@spyglass/storage';
import { getLadybugClient, getSyncWorkerStatus, resetSyncCursor } from '@spyglass/storage-graph';

process.env.SPYGLASS_SKIP_BOOT_PREREQS = '1';
const { startServer, stopServer } = await import('../../index');

const savedHome = process.env.SPYGLASS_HOME;
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'stop-order-'));
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor();
});
afterEach(async () => {
  await stopServer();
  closeDatabase();
  resetSyncCursor();
  if (savedHome === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
});

it('응답을 마치고 DB 를 닫은 뒤에 그래프를 닫는다', async () => {
  const server = startServer({ port: 0, dbPath: join(home, 't.db') });
  const port = server.port;
  const client = await getLadybugClient();
  const close = client.close.bind(client);
  const atClose: unknown[] = [];
  client.close = () => {
    atClose.push({ dbOpen: getOpenDatabase() !== null, syncing: getSyncWorkerStatus().running });
    return close();
  };

  await stopServer();

  expect(atClose).toEqual([{ dbOpen: false, syncing: false }]);
  expect(client.isReady()).toBe(false);
  await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
}, 60_000);
