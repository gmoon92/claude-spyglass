/**
 * hook-tests-never-hit-live-server — 훅 스크립트(hooks/spyglass-collect.sh)를 실제로 실행하는 테스트는
 * 반드시 보낼 포트를 정해야 한다는 회귀 가드.
 *
 * 왜: 포트를 정하지 않으면 훅은 기본 포트(45277)로, 연결이 거부되면 옛 포트(9999)로 보낸다 — 개발자 Mac 에서
 *   실행 중인 운영 서버가 테스트 요청을 받는다(2026-12-08 collect-hook-raw-gate.test.ts 가 그랬다).
 * 규칙: 훅을 실행하는 테스트 파일은 SPYGLASS_PORT/SPYGLASS_SERVER_PORT(또는 run/server.json 작성)와
 *   SPYGLASS_LEGACY_PORTS 를 함께 지정한다.
 */
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const PACKAGES = resolve(import.meta.dir, '../../..');

function testFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) testFiles(p, out);
    else if (/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe('훅 실행 테스트는 운영 서버로 보내지 않는다', () => {
  test('spyglass-collect.sh 를 실행하는 테스트는 포트와 옛 포트를 정한다', () => {
    const offenders = testFiles(PACKAGES)
      .filter((f) => /spyglass-collect\.sh/.test(readFileSync(f, 'utf8')))
      .filter((f) => /Bun\.spawn|spawnSync/.test(readFileSync(f, 'utf8')))
      .filter((f) => {
        const s = readFileSync(f, 'utf8');
        const port = /SPYGLASS_(SERVER_)?PORT\b|server\.json/.test(s);
        const legacy = /SPYGLASS_(SERVER_)?LEGACY_PORTS/.test(s);
        return !(port && legacy);
      })
      .map((f) => relative(PACKAGES, f));
    expect(offenders).toEqual([]);
  });
});
