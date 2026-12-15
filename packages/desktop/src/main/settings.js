/**
 * settings.js — 데스크톱 앱이 쓰는 서버 주소(포트·호스트)를 정한다.
 *
 * 책임:
 *   서버를 띄우기 전에도 포트가 필요하다. 아래 순서로 처음 나온 값을 쓴다.
 *     1) `${SPYGLASS_HOME:-~/.spyglass}/run/server.json` — 이미 떠 있는 서버가 listen 직후 쓴 실행 정보
 *        (서버 runtime/runtime-info.ts). 적힌 pid 가 살아 있을 때만 믿는다(죽은 서버가 남긴 파일 무시).
 *     2) 환경변수 SPYGLASS_SERVER_PORT > SPYGLASS_PORT (Dock 에서 연 앱은 셸 환경변수를 받지 못한다)
 *     3) 사람이 고치는 설정 `${SPYGLASS_HOME:-~/.spyglass}/config/application.yml` 의 spyglass.server.port
 *     4) 기본값 45277
 *   호스트는 환경변수 SPYGLASS_SERVER_HOST > SPYGLASS_HOST > 127.0.0.1.
 *
 * 의존성: node:fs·os·path, yaml. Electron 메인에서 서버와 같은 YAML 문법을 읽는다.
 *
 * 호출 흐름: main.js(app.whenReady) → resolveServerAddress() → server-process.ensureServer({ port, host })
 */

import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';

/** @spyglass/types DEFAULT_SPYGLASS_PORT 와 같은 값(GLASS 키패드). */
export const DEFAULT_PORT = 45277;
export const DEFAULT_HOST = '127.0.0.1';

/** 데이터 루트 — 서버 configHome() 과 같은 규칙(새 이름 > 옛 이름 > ~/.spyglass). */
export function spyglassHome(env = process.env) {
  return env.SPYGLASS_PATHS_HOME || env.SPYGLASS_HOME || path.join(env.HOME || os.homedir(), '.spyglass');
}

export function runtimeInfoPath(env = process.env) {
  return path.join(spyglassHome(env), 'run', 'server.json');
}

export function configFilePath(env = process.env) {
  return path.join(spyglassHome(env), 'config', 'application.yml');
}

/** 양의 정수 포트면 숫자, 아니면 undefined. */
function toPort(v) {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? ''), 10);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : undefined;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** run/server.json 의 port — 파일이 없거나 깨졌거나 pid 가 죽었으면 undefined. */
export function readRuntimePort(file) {
  try {
    const info = JSON.parse(readFileSync(file, 'utf8'));
    return pidAlive(info.pid) ? toPort(info.port) : undefined;
  } catch {
    return undefined;
  }
}

/** 서버와 같이 중첩 키와 점으로 구분한 키를 모두 허용한다. */
export function readYamlPort(file) {
  try {
    const doc = parse(readFileSync(file, 'utf8'), { prettyErrors: false });
    const port = doc?.['spyglass.server.port'] ?? doc?.['spyglass.server']?.port
      ?? doc?.spyglass?.['server.port'] ?? doc?.spyglass?.server?.port;
    return typeof port === 'number' || typeof port === 'string' ? toPort(port) : undefined;
  } catch {
    return undefined;
  }
}

/** @returns {{ port: number, host: string, source: 'run' | 'env' | 'file' | 'default' }} */
export function resolveServerAddress(env = process.env) {
  const host = env.SPYGLASS_SERVER_HOST || env.SPYGLASS_HOST || DEFAULT_HOST;
  const run = readRuntimePort(runtimeInfoPath(env));
  if (run) return { port: run, host, source: 'run' };
  const fromEnv = toPort(env.SPYGLASS_SERVER_PORT) ?? toPort(env.SPYGLASS_PORT);
  if (fromEnv) return { port: fromEnv, host, source: 'env' };
  const fromFile = readYamlPort(configFilePath(env));
  if (fromFile) return { port: fromFile, host, source: 'file' };
  return { port: DEFAULT_PORT, host, source: 'default' };
}
