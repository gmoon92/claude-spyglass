/**
 * already-running-log.test.ts — 이미 떠 있는 서버를 다시 시작하려 할 때 로그가 실제 주소를 찍는지.
 *
 * 배경: lifecycle.ts startServer 의 "Already running" 로그가 실제 포트 대신 모듈 상수(기본 45277)를 찍어,
 *   테스트 포트로 띄운 서버인데도 운영 포트를 잡은 것처럼 보였다.
 */

import { describe, it, expect, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, stopServer } from '../../index';

process.env.SPYGLASS_SKIP_BOOT_PREREQS = '1';
const DB = join(tmpdir(), `spyglass-already-running-${Date.now()}-${process.pid}.db`);

afterAll(async () => { await stopServer(); });

describe('startServer — 이미 실행 중 로그', () => {
  it('실제로 떠 있는 서버의 host:port 를 찍는다', () => {
    // 포트 0 — OS 가 고른 빈 포트(고정 포트는 동시에 도는 다른 테스트 run 과 부딪힌다).
    const port = startServer({ port: 0, dbPath: DB }).port!;
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...args: unknown[]) => { lines.push(args.join(' ')); };
    try {
      startServer({ port: 0, dbPath: DB });
    } finally {
      console.log = orig;
    }
    const line = lines.find((l) => l.includes('Already running'));
    expect(line).toBeDefined();
    expect(line).toContain(`:${port}`);
    expect(line).not.toContain(':45277');
  });
});
