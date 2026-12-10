/**
 * client-reopen.test.ts — 그래프를 닫았다가 같은 프로세스에서 다시 열어도, 옛 연결의 찌꺼기가 새 연결을 깨지 않는다.
 *
 * 왜: 5.0.0 [다시 시작](restartGraphSyncWorker)은 Ladybug 를 닫고 같은 경로로 다시 연다. 예전에는 query() 가 받은
 *   네이티브 QueryResult 를 닫지 않아, 연결을 닫은 뒤 GC 가 그 결과를 거둘 때 이미 닫힌(그리고 새 연결이 다시 받은)
 *   파일 디스크립터를 건드렸다 — 새 연결의 쓰기·CHECKPOINT 가 'Error renaming file …lbug.wal'·'Cannot read from file'
 *   로 실패하고, 처리되지 않은 오류가 남았다(최소 재현: 닫기 → 다시 열기 → GC, 6번 중 5번 실패).
 *   server 전체 테스트가 파일 사이에서 이 오류로 exit 1 이 되던 원인이다(5.0.0 관문).
 */
import { describe, it, expect, afterEach } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeLadybugClient, getLadybugClient } from '../client';
import { resetCircuitBreaker } from '../runtime/circuit-breaker';

const saved = process.env.SPYGLASS_HOME;
let home = '';
afterEach(() => {
  closeLadybugClient();
  resetCircuitBreaker();
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  if (home) rmSync(home, { recursive: true, force: true });
});

describe('그래프 닫기 → 다시 열기', () => {
  it('다시 연 연결의 쓰기·CHECKPOINT 가 옛 연결의 결과 객체(GC) 때문에 깨지지 않는다', async () => {
    home = mkdtempSync(join(tmpdir(), 'graph-reopen-'));
    process.env.SPYGLASS_HOME = home;
    const errors: string[] = [];
    for (let i = 0; i < 6; i++) {
      resetCircuitBreaker();
      try {
        const c = await getLadybugClient();
        await c.query(`UNWIND range(1, 5000) AS i CREATE (:Session {id: 'r${i}-' + string(i), project_name: 'p', started_at: i})`);
        await c.query('MATCH (s:Session) WHERE s.started_at < $n RETURN count(s) AS n', { n: 10 }); // prepare+execute 경로
        Bun.gc(true);
        await Bun.sleep(20);
        await c.query(`UNWIND range(1, 500) AS i CREATE (:Session {id: 'g${i}-' + string(i), project_name: 'p', started_at: i})`);
        await c.query('CHECKPOINT');
      } catch (err) {
        errors.push(String(err).slice(0, 160));
      }
      closeLadybugClient();
    }
    expect(errors).toEqual([]);
  }, 60_000);

  it('열기 도중 닫아도 버려진 인스턴스가 Database 를 잡고 남지 않는다 — 다음 연결이 정상', async () => {
    home = mkdtempSync(join(tmpdir(), 'graph-reopen-'));
    process.env.SPYGLASS_HOME = home;
    const errors: string[] = [];
    for (let i = 0; i < 4; i++) {
      resetCircuitBreaker();
      const opening = getLadybugClient().catch(() => null); // 열기 도중
      closeLadybugClient();
      await opening;
      resetCircuitBreaker();
      try {
        const c = await getLadybugClient();
        await c.query(`UNWIND range(1, 3000) AS i CREATE (:Session {id: 'o${i}-' + string(i), project_name: 'p', started_at: i})`);
        Bun.gc(true);
        await Bun.sleep(20);
        await c.query('CHECKPOINT');
      } catch (err) {
        errors.push(String(err).slice(0, 160));
      }
      closeLadybugClient();
    }
    expect(errors).toEqual([]);
  }, 60_000);
});
