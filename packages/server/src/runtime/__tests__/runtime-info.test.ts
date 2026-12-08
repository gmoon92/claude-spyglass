/**
 * runtime-info — run/server.json 쓰기·읽기·지우기 회귀 가드.
 *
 *  - 셸 소비자가 sed 한 줄로 뽑을 수 있게 한 줄 JSON 이고 port 가 숫자다
 *  - 쓰기 뒤 임시 파일이 남지 않는다(원자적 rename)
 *  - 다른 pid 가 쓴 파일은 지우지 않는다
 *  - 운영 ~/.spyglass 에 닿지 않게 SPYGLASS_HOME 을 임시 폴더로 둔다
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRuntimeInfo, removeRuntimeInfo, runtimeInfoPath, writeRuntimeInfo } from '../runtime-info';

let home: string;
const saved = process.env.SPYGLASS_HOME;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'spyglass-runinfo-'));
  process.env.SPYGLASS_HOME = home;
});
afterEach(() => {
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  rmSync(home, { recursive: true, force: true });
});

describe('runtime-info', () => {
  it('<SPYGLASS_HOME>/run/server.json 에 한 줄 JSON 으로 쓴다', () => {
    const info = writeRuntimeInfo({ port: 45123, host: '127.0.0.1' });
    expect(runtimeInfoPath()).toBe(join(home, 'run', 'server.json'));
    const text = readFileSync(runtimeInfoPath(), 'utf8');
    expect(text.trim().split('\n')).toHaveLength(1);
    expect(text.startsWith('{"port":45123,')).toBe(true);
    expect(info).toMatchObject({ port: 45123, host: '127.0.0.1', pid: process.pid });
    expect(typeof info!.version).toBe('string');
    expect(readRuntimeInfo()).toEqual(info);
    expect(readdirSync(join(home, 'run'))).toEqual(['server.json']);
  });

  it('셸 소비자와 같은 sed 식으로 port 숫자를 뽑을 수 있다', () => {
    writeRuntimeInfo({ port: 45124, host: '0.0.0.0' });
    const r = Bun.spawnSync(['sh', '-c', `sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\\([0-9][0-9]*\\).*/\\1/p' "${runtimeInfoPath()}" | head -1`]);
    expect(r.stdout.toString().trim()).toBe('45124');
  });

  it('자기 pid 의 파일만 지운다', () => {
    writeRuntimeInfo({ port: 1, host: 'h' });
    expect(removeRuntimeInfo()).toBe(true);
    expect(existsSync(runtimeInfoPath())).toBe(false);

    writeRuntimeInfo({ port: 1, host: 'h' });
    writeFileSync(runtimeInfoPath(), JSON.stringify({ port: 2, host: 'h', pid: process.pid + 1, version: 'x', startedAt: 'x' }));
    expect(removeRuntimeInfo()).toBe(false);
    expect(existsSync(runtimeInfoPath())).toBe(true);
  });

  it('파일이 없거나 깨졌으면 null', () => {
    expect(readRuntimeInfo()).toBeNull();
    writeRuntimeInfo({ port: 1, host: 'h' });
    writeFileSync(runtimeInfoPath(), '{oops');
    expect(readRuntimeInfo()).toBeNull();
    expect(removeRuntimeInfo()).toBe(false);
  });
});
